import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUniqueViolation, logDbError } from "@/lib/action-utils";
import { createBotAdminClient } from "@/lib/bot/admin-client";
import { clean, dayMonth } from "@/lib/bot/digest";
import { inboxTick } from "@/lib/bot/inbox";
import { panelAlertText } from "@/lib/bot/panel";
import { planReminders, remindersOn, TEMPLATE_LABEL, type BotTemplate, type CustomerBotPrefs, type TemplateKey } from "@/lib/bot/reminders";
import { deliverRow, readBotSettings, sendAndLog, type BotSettings } from "@/lib/bot/run";
import { getTodayISO } from "@/lib/date";
import { buildLedger } from "@/lib/ledger";
import { loadLedgerData } from "@/lib/ledger-data";
import type { Customer } from "@/lib/types";

/**
 * Agendador do bot. A Vercel (plano grátis) só roda cron uma vez por dia, então
 * a VM chama /api/bot/tick a cada 2 minutos. Cada chamada é barata: lê as
 * configurações e só carrega o livro quando há algo do dia para montar.
 *
 *  - Lembretes para clientes: montados uma vez por dia (a partir da hora
 *    escolhida) e enviados aos poucos, 1 a cada ~1–2 min, das 8h às 21h.
 *  - Aviso extra "renovar no painel hoje": uma vez por dia, a partir das 15h.
 *  - Atendimento: avisos adiados e o lembrete de quem espera há 30+ min.
 */

const PANEL_ALERT_HOUR = 15;
const SEND_FROM_HOUR = 8;
const SEND_UNTIL_HOUR = 21;
/** Mensagens para clientes por chamada (a cada 2 min). */
const SENDS_PER_TICK = 1;

const hourFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "America/Sao_Paulo" });
export function localHour(now = new Date()): number {
  return Number(hourFmt.format(now));
}

/** Espaçamento aleatório entre lembretes: 60–150 s. */
function spacingMs(): number {
  return 60_000 + Math.floor(Math.random() * 90_000);
}

export async function loadTemplates(admin: SupabaseClient): Promise<BotTemplate[]> {
  const { data, error } = await admin.from("bot_templates").select("key, enabled, offset_days, body");
  if (error) logDbError("bot:templates", error);
  return (data ?? []) as BotTemplate[];
}

export async function loadPrefs(admin: SupabaseClient): Promise<Map<string, CustomerBotPrefs>> {
  const { data, error } = await admin.from("customer_bot_prefs").select("*");
  if (error) logDbError("bot:prefs", error);
  return new Map(((data ?? []) as CustomerBotPrefs[]).map((p) => [p.customer_id, p]));
}

/** "Marca" uma tarefa do dia; só uma chamada vence (evita duplicar se duas rodarem juntas). */
async function claimDay(admin: SupabaseClient, column: "reminders_planned_on" | "panel_alert_on", today: string): Promise<boolean> {
  const { data, error } = await admin
    .from("bot_settings")
    .update({ [column]: today })
    .eq("id", 1)
    .or(`${column}.is.null,${column}.neq.${today}`)
    .select("id");
  if (error) logDbError(`bot:claim-${column}`, error);
  return Array.isArray(data) && data.length > 0;
}

async function planDailyReminders(admin: SupabaseClient, settings: BotSettings, today: string): Promise<string[]> {
  if (!(await claimDay(admin, "reminders_planned_on", today))) return [];
  const [ledgerData, templates, prefs] = await Promise.all([loadLedgerData(admin), loadTemplates(admin), loadPrefs(admin)]);
  const { planned, skipped } = planReminders(ledgerData.customers, templates, prefs, today);

  const queued: { name: string; key: TemplateKey; due: string }[] = [];
  const overCap: string[] = [];
  let at = Date.now() + 30_000;
  for (const r of planned) {
    if (queued.length >= settings.reminders_daily_cap) {
      overCap.push(r.customer.name);
      continue;
    }
    const { error } = await admin.from("whatsapp_messages").insert({
      kind: "reminder",
      status: "queued",
      remote_jid: r.number,
      reference_date: r.dueDate,
      body: r.text,
      customer_id: r.customer.id,
      template_key: r.key,
      scheduled_for: new Date(at).toISOString(),
    });
    if (error) {
      if (!isUniqueViolation(error)) logDbError("bot:reminder-queue", error);
      continue; // já planejado para este vencimento
    }
    queued.push({ name: r.customer.name, key: r.key, due: r.dueDate });
    at += spacingMs();
  }

  const noPhone = skipped.filter((s) => s.reason === "no_phone");
  if (settings.digest_group_jid && (queued.length > 0 || noPhone.length > 0 || overCap.length > 0)) {
    const minutes = Math.max(1, Math.round((at - Date.now()) / 60_000));
    const lines = [
      `📤 *Lembretes de renovação de hoje* (${queued.length})`,
      ...(queued.length > 0 ? ["", ...queued.map((q) => `• ${clean(q.name)} · ${TEMPLATE_LABEL[q.key].toLowerCase()} (vence ${dayMonth(q.due)})`)] : []),
      ...(queued.length > 0 ? ["", `Saem aos poucos nos próximos ~${minutes} min.`] : []),
      ...(noPhone.length > 0 ? ["", `⚠️ Sem WhatsApp no cadastro: ${noPhone.map((s) => clean(s.customer.name)).join(", ")}`] : []),
      ...(overCap.length > 0 ? ["", `⏸️ Acima do limite diário (${settings.reminders_daily_cap}), ficaram de fora: ${overCap.map(clean).join(", ")}`] : []),
      "",
      "Para não mandar para alguém: ficha do cliente no app → Bot de WhatsApp.",
    ];
    await sendAndLog(admin, { kind: "group_note", jid: settings.digest_group_jid, text: lines.join("\n"), today, runId: null, sentBy: null });
  }
  return [`reminders-planned:${queued.length}`];
}

type QueuedRow = { id: string; remote_jid: string; body: string; customer_id: string | null; reference_date: string; scheduled_for: string };

/** Envia os lembretes que já passaram da hora marcada, conferindo de novo antes. */
async function processQueue(admin: SupabaseClient, hour: number): Promise<string[]> {
  const { data, error } = await admin
    .from("whatsapp_messages")
    .select("id, remote_jid, body, customer_id, reference_date, scheduled_for")
    .eq("status", "queued")
    .lte("scheduled_for", new Date().toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(10);
  if (error) {
    logDbError("bot:queue", error);
    return [];
  }
  const rows = (data ?? []) as QueuedRow[];
  if (rows.length === 0) return [];

  const notes: string[] = [];
  const skip = (id: string, why: string) => admin.from("whatsapp_messages").update({ status: "skipped", error: why }).eq("id", id).eq("status", "queued");

  // Fila de outro dia (a VM ficou fora do ar): o texto "vence em N dias" já não vale.
  const stale = rows.filter((r) => new Date(r.scheduled_for).getTime() < Date.now() - 12 * 3600_000);
  for (const r of stale) await skip(r.id, "Não saiu no dia certo (agendador fora do ar).");
  if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) return stale.length ? ["queue-stale"] : [];

  const fresh = rows.filter((r) => !stale.includes(r)).slice(0, SENDS_PER_TICK);
  if (fresh.length === 0) return notes;
  const prefs = await loadPrefs(admin);
  for (const r of fresh) {
    // Trava: só uma chamada envia esta linha.
    const { data: claimed } = await admin.from("whatsapp_messages").update({ status: "sending" }).eq("id", r.id).eq("status", "queued").select("id");
    if (!claimed || claimed.length === 0) continue;

    const { data: c } = r.customer_id ? await admin.from("customers").select("*").eq("id", r.customer_id).maybeSingle() : { data: null };
    const customer = c as Customer | null;
    const p = customer ? prefs.get(customer.id) : undefined;
    const release = (why: string) => admin.from("whatsapp_messages").update({ status: "skipped", error: why }).eq("id", r.id);
    if (!customer || customer.canceled_at) {
      await release("Cliente cancelado ou removido.");
      continue;
    }
    if (customer.expires_at !== r.reference_date) {
      await release("Cliente renovou antes do envio.");
      continue;
    }
    if (!remindersOn(customer, p) || (p?.override_skip && p.override_due_date === customer.expires_at)) {
      await release("Lembrete desligado para este cliente.");
      continue;
    }
    const result = await deliverRow(admin, r.id, r.remote_jid, r.body, {
      typingMs: 1500 + Math.floor(Math.random() * 2500),
      okMessage: "Lembrete enviado.",
    });
    notes.push(`reminder-${result.outcome}`);
  }
  return notes;
}

async function panelAlert(admin: SupabaseClient, settings: BotSettings, today: string): Promise<string[]> {
  if (!settings.digest_group_jid) return [];
  if (!(await claimDay(admin, "panel_alert_on", today))) return [];
  const ledger = buildLedger(await loadLedgerData(admin), today);
  const text = panelAlertText(ledger);
  if (!text) return ["panel-alert:none"];
  const result = await sendAndLog(admin, { kind: "panel_alert", jid: settings.digest_group_jid, text, today, runId: null, sentBy: null });
  return [`panel-alert:${result.outcome}`];
}

export type TickResult = { ok: boolean; notes: string[] };

export async function runTick(now = new Date(), hourOverride?: number): Promise<TickResult> {
  const admin = createBotAdminClient();
  const today = getTodayISO();
  const hour = hourOverride ?? localHour(now);
  const notes: string[] = [];
  try {
    const settings = await readBotSettings(admin);
    await admin.from("bot_settings").update({ last_tick_at: now.toISOString() }).eq("id", 1);

    if (settings.reminders_enabled && hour >= settings.reminders_hour && hour < SEND_UNTIL_HOUR && settings.reminders_planned_on !== today) {
      notes.push(...(await planDailyReminders(admin, settings, today)));
    }
    notes.push(...(await processQueue(admin, hour)));

    if (settings.panel_alert_enabled && hour >= PANEL_ALERT_HOUR && hour < SEND_UNTIL_HOUR && settings.panel_alert_on !== today) {
      notes.push(...(await panelAlert(admin, settings, today)));
    }
    notes.push(...(await inboxTick(admin, settings, today, hour)));
    return { ok: true, notes };
  } catch (error) {
    console.error("[bot:tick]", error instanceof Error ? error.message : error);
    return { ok: false, notes: [...notes, "error"] };
  }
}
