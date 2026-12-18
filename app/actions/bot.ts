"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { GENERIC_ERROR, logDbError } from "@/lib/action-utils";
import { requireAdminOrRedirect } from "@/lib/auth";
import { getAppUrl, getEvolutionConfig, getTickSecret, getWebhookSecret, isDryRun } from "@/lib/bot/config";
import {
  EvolutionError,
  fetchGroups,
  getConnectionState,
  setGroupsIgnore,
  setWebhook,
  type ConnectionState,
  type WhatsAppGroup,
} from "@/lib/bot/evolution";
import {
  firstName,
  remindersOn,
  templateError,
  upcomingReminders,
  whatsappNumber,
  type BotTemplate,
  type CustomerBotPrefs,
  type SkipReason,
  type TemplateKey,
} from "@/lib/bot/reminders";
import { composeDigest, readBotSettings, runDailyDigest, sendTestMessage, type BotSettings, type RunResult } from "@/lib/bot/run";
import { getTodayISO } from "@/lib/date";
import { parseCurrency } from "@/lib/format";
import type { ActionResult, Customer } from "@/lib/types";

/**
 * Tela /bot — exclusiva dos sócios. Leitura e configurações usam a sessão do
 * sócio (RLS de admin). Envios usam a service role (lib/bot/run.ts), sempre
 * depois de requireAdminOrRedirect().
 */

export type BotRun = {
  id: string;
  trigger: "cron" | "manual";
  run_date: string;
  started_at: string;
  outcome: RunResult["outcome"] | null;
  detail: string | null;
};

export type BotMessage = {
  id: string;
  direction: "in" | "out";
  kind: "digest" | "test" | "command" | "command_reply" | "panel_alert" | "client_notice" | "group_reply" | "client_reply" | "reminder" | "group_note";
  status: "sending" | "sent" | "dry_run" | "failed" | "received" | "queued" | "skipped";
  reference_date: string;
  body: string | null;
  error: string | null;
  sent_by: string | null;
  created_at: string;
};

export type BotPageData = {
  settings: BotSettings;
  configured: boolean;
  serviceRoleConfigured: boolean;
  /** Faltas para ligar os comandos (segredo do webhook, URL do app). Vazio = pronto. */
  commandsMissing: string[];
  dryRun: boolean;
  preview: { text: string | null; allClear: boolean } | null;
  runs: BotRun[];
  messages: BotMessage[];
  /** Falta o segredo do agendador (a VM chama /api/bot/tick). */
  tickMissing: boolean;
  templates: BotTemplate[];
  /** Lembretes dos próximos 7 dias (prévia). */
  upcoming: { date: string; customerId: string; customerName: string; key: TemplateKey; skip: SkipReason | null; text: string | null }[];
  /** Conversas de clientes esperando resposta agora. */
  waitingCount: number;
};

export async function getBotPageData(): Promise<BotPageData> {
  const { supabase } = await requireAdminOrRedirect();
  const settings = await readBotSettings(supabase);

  const today = getTodayISO();
  const [runs, messages, preview, templates, prefs, customers, waiting] = await Promise.all([
    supabase.from("bot_runs").select("id, trigger, run_date, started_at, outcome, detail").order("started_at", { ascending: false }).limit(15),
    supabase
      .from("whatsapp_messages")
      .select("id, direction, kind, status, reference_date, body, error, sent_by, created_at")
      .order("created_at", { ascending: false })
      .limit(30),
    // Prévia com "Tudo em dia" ligado, para sempre mostrar algo.
    composeDigest(supabase, { ...settings, digest_send_all_clear: true }).catch((error: unknown) => {
      console.error("[bot:preview]", error instanceof Error ? error.message : error);
      return null;
    }),
    supabase.from("bot_templates").select("key, enabled, offset_days, body").order("key", { ascending: false }),
    supabase.from("customer_bot_prefs").select("*"),
    supabase.from("customers").select("*").is("canceled_at", null),
    supabase.from("wa_conversations").select("remote_jid", { count: "exact", head: true }).eq("status", "waiting"),
  ]);
  if (runs.error) logDbError("bot:runs", runs.error);
  if (messages.error) logDbError("bot:messages", messages.error);
  if (templates.error) logDbError("bot:templates", templates.error);

  const templateList = (templates.data ?? []) as BotTemplate[];
  const prefsById = new Map(((prefs.data ?? []) as CustomerBotPrefs[]).map((p) => [p.customer_id, p]));
  const upcoming = upcomingReminders((customers.data ?? []) as Customer[], templateList, prefsById, today, 7).map((u) => ({
    date: u.date,
    customerId: u.customer.id,
    customerName: u.customer.name,
    key: u.key,
    skip: u.skip,
    text: u.text,
  }));

  return {
    settings,
    configured: getEvolutionConfig() !== null,
    serviceRoleConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    commandsMissing: [!getWebhookSecret() && "WHATSAPP_WEBHOOK_SECRET", !getAppUrl() && "BOT_APP_URL"].filter(Boolean) as string[],
    dryRun: isDryRun(),
    preview: preview ? { text: preview.text, allClear: preview.allClear } : null,
    runs: (runs.data ?? []) as BotRun[],
    messages: (messages.data ?? []) as BotMessage[],
    tickMissing: !getTickSecret(),
    templates: templateList,
    upcoming,
    waitingCount: waiting.count ?? 0,
  };
}

/* ------------------------------------------------- Atendimento e lembretes --- */

const featuresSchema = z.object({
  panel_alert_enabled: z.boolean(),
  inbox_enabled: z.boolean(),
  reminders_enabled: z.boolean(),
  reminders_hour: z.number().int().min(8).max(20),
  reminders_daily_cap: z.number().int().min(1).max(200),
});

export async function saveBotFeatures(values: z.input<typeof featuresSchema>): Promise<ActionResult> {
  const { supabase, user } = await requireAdminOrRedirect();
  const parsed = featuresSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const settings = await readBotSettings(supabase);
  if (parsed.data.inbox_enabled && !settings.commands_enabled) {
    return { ok: false, error: "Ligue os comandos no grupo primeiro: as mensagens de clientes chegam pelo mesmo caminho." };
  }
  if ((parsed.data.inbox_enabled || parsed.data.reminders_enabled || parsed.data.panel_alert_enabled) && !settings.digest_group_jid) {
    return { ok: false, error: "Escolha e salve o grupo dos sócios primeiro." };
  }
  const { error } = await supabase
    .from("bot_settings")
    .update({ ...parsed.data, updated_by: user.id })
    .eq("id", 1);
  if (error) {
    logDbError("bot:features-save", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePath("/bot");
  return { ok: true, message: "Configurações salvas." };
}

const templateSchema = z.object({
  key: z.enum(["reminder_before", "reminder_after"]),
  enabled: z.boolean(),
  offset_days: z.number().int().min(1).max(15),
  body: z.string().max(1000),
});

export async function saveBotTemplate(values: z.input<typeof templateSchema>): Promise<ActionResult> {
  const { supabase, user } = await requireAdminOrRedirect();
  const parsed = templateSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const body = parsed.data.body.replace(/\r\n/g, "\n").trim();
  const problem = templateError(body);
  if (problem) return { ok: false, error: problem };
  const { error } = await supabase
    .from("bot_templates")
    .update({ enabled: parsed.data.enabled, offset_days: parsed.data.offset_days, body, updated_by: user.id })
    .eq("key", parsed.data.key);
  if (error) {
    logDbError("bot:template-save", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePath("/bot");
  return { ok: true, message: "Mensagem salva." };
}

/* ------------------------------------------------ Regras por cliente (ficha) --- */

export type CustomerBotInfo = {
  prefs: CustomerBotPrefs | null;
  /** Regra geral para este cliente (pagante sim; família e revendedor não). */
  defaultOn: boolean;
  firstName: string;
  hasPhone: boolean;
  remindersEnabled: boolean;
  next: { date: string; key: TemplateKey; skip: SkipReason | null; text: string | null }[];
};

export async function getCustomerBotInfo(customerId: string): Promise<ActionResult<CustomerBotInfo>> {
  const { supabase } = await requireAdminOrRedirect();
  if (!z.string().uuid().safeParse(customerId).success) return { ok: false, error: "Cliente inválido." };
  const [customer, prefs, templates, settings] = await Promise.all([
    supabase.from("customers").select("*").eq("id", customerId).maybeSingle(),
    supabase.from("customer_bot_prefs").select("*").eq("customer_id", customerId).maybeSingle(),
    supabase.from("bot_templates").select("key, enabled, offset_days, body"),
    readBotSettings(supabase),
  ]);
  if (customer.error || !customer.data) return { ok: false, error: "Cliente não encontrado." };
  if (prefs.error) {
    // Antes da migration do atendimento a tabela não existe: a seção some.
    logDbError("bot:customer-prefs", prefs.error);
    return { ok: false, error: "Bot ainda não configurado." };
  }
  const c = customer.data as Customer;
  const p = (prefs.data ?? null) as CustomerBotPrefs | null;
  const prefsById = new Map(p ? [[c.id, p]] : []);
  const today = getTodayISO();
  const next = upcomingReminders([c], (templates.data ?? []) as BotTemplate[], prefsById, today, 60)
    .slice(0, 4)
    .map((u) => ({ date: u.date, key: u.key, skip: u.skip, text: u.text }));
  return {
    ok: true,
    message: "",
    data: {
      prefs: p,
      defaultOn: remindersOn(c, undefined),
      firstName: firstName(c.name),
      hasPhone: whatsappNumber(c.phone) !== null,
      remindersEnabled: settings.reminders_enabled,
      next,
    },
  };
}

const prefsSchema = z.object({
  customer_id: z.string().uuid(),
  reminders: z.enum(["default", "on", "off"]),
  display_name: z.string().trim().max(40),
  /** Exceções do vencimento atual. */
  override_skip: z.boolean(),
  override_amount: z.string().trim().max(20),
  override_remind_on: z.string().trim().regex(/^(\d{4}-\d{2}-\d{2})?$/, "Data inválida"),
});

export async function saveCustomerBotPrefs(values: z.input<typeof prefsSchema>): Promise<ActionResult> {
  const { supabase, user } = await requireAdminOrRedirect();
  const parsed = prefsSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const v = parsed.data;
  const { data: customer } = await supabase.from("customers").select("expires_at").eq("id", v.customer_id).maybeSingle();
  if (!customer) return { ok: false, error: "Cliente não encontrado." };

  const amount = v.override_amount ? parseCurrency(v.override_amount) : null;
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return { ok: false, error: "Valor inválido." };
  if (v.override_remind_on && v.override_remind_on < getTodayISO()) return { ok: false, error: "A data do lembrete já passou." };
  const hasOverride = v.override_skip || amount !== null || Boolean(v.override_remind_on);

  const { error } = await supabase.from("customer_bot_prefs").upsert(
    {
      customer_id: v.customer_id,
      reminders: v.reminders,
      display_name: v.display_name || null,
      override_due_date: hasOverride ? (customer as { expires_at: string }).expires_at : null,
      override_skip: v.override_skip,
      override_amount: amount,
      override_remind_on: v.override_remind_on || null,
      updated_by: user.id,
    },
    { onConflict: "customer_id" },
  );
  if (error) {
    logDbError("bot:customer-prefs-save", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePath("/bot");
  return { ok: true, message: "Regras do bot salvas para este cliente." };
}

const settingsSchema = z
  .object({
    digest_enabled: z.boolean(),
    digest_send_all_clear: z.boolean(),
    digest_group_jid: z
      .string()
      .trim()
      .regex(/^[0-9]+(-[0-9]+)?@g\.us$/, "ID de grupo inválido (termina em @g.us)")
      .nullable(),
    digest_group_name: z.string().trim().max(120).nullable(),
  })
  .refine((v) => !v.digest_enabled || v.digest_group_jid, { message: "Escolha o grupo antes de ligar o aviso.", path: ["digest_group_jid"] });

export async function saveBotSettings(values: z.input<typeof settingsSchema>): Promise<ActionResult> {
  const { supabase, user } = await requireAdminOrRedirect();
  const parsed = settingsSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { error } = await supabase
    .from("bot_settings")
    .update({ ...parsed.data, updated_by: user.id })
    .eq("id", 1);
  if (error) {
    logDbError("bot:settings-save", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePath("/bot");
  return { ok: true, message: parsed.data.digest_enabled ? "Aviso diário ligado." : "Configurações salvas." };
}

/**
 * Liga/desliga os comandos no grupo. Ligar: cadastra o webhook na Evolution e
 * para de ignorar grupos. Desligar: o contrário, para a Evolution não mandar
 * mais nada ao app. Em modo simulação, só grava no banco.
 */
export async function saveBotCommands(enabled: boolean): Promise<ActionResult> {
  const { supabase, user } = await requireAdminOrRedirect();
  const settings = await readBotSettings(supabase);
  if (enabled && !settings.digest_group_jid) return { ok: false, error: "Escolha e salve o grupo dos sócios antes de ligar os comandos." };

  const dryRun = isDryRun();
  if (!dryRun) {
    const secret = getWebhookSecret();
    const appUrl = getAppUrl();
    if (!secret || !appUrl) return { ok: false, error: "Falta WHATSAPP_WEBHOOK_SECRET ou BOT_APP_URL nas variáveis da Vercel." };
    const url = `${appUrl}/api/whatsapp/webhook`;
    try {
      if (enabled) {
        await setWebhook({ enabled: true, url, secret });
        await setGroupsIgnore(false);
      } else {
        await setGroupsIgnore(true);
        await setWebhook({ enabled: false, url, secret });
      }
    } catch (error) {
      return { ok: false, error: error instanceof EvolutionError ? error.message : GENERIC_ERROR };
    }
  }

  // Mensagens de clientes usam o mesmo webhook: desligar os comandos desliga as duas coisas.
  const { error } = await supabase
    .from("bot_settings")
    .update({ commands_enabled: enabled, ...(enabled ? {} : { inbox_enabled: false }), updated_by: user.id })
    .eq("id", 1);
  if (error) {
    logDbError("bot:commands-save", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePath("/bot");
  const suffix = dryRun ? " (modo simulação: a Evolution não foi alterada)" : "";
  const off = settings.inbox_enabled ? "Comandos e avisos de mensagens de clientes desligados." : "Comandos desligados.";
  return { ok: true, message: (enabled ? "Comandos ligados. Digite !ajuda no grupo." : off) + suffix };
}

export async function checkBotConnection(): Promise<ActionResult<{ state: ConnectionState }>> {
  await requireAdminOrRedirect();
  try {
    const state = await getConnectionState();
    return { ok: true, message: "", data: { state } };
  } catch (error) {
    return { ok: false, error: error instanceof EvolutionError ? error.message : GENERIC_ERROR };
  }
}

export async function listBotGroups(): Promise<ActionResult<{ groups: WhatsAppGroup[] }>> {
  await requireAdminOrRedirect();
  try {
    const groups = await fetchGroups();
    return { ok: true, message: "", data: { groups } };
  } catch (error) {
    return { ok: false, error: error instanceof EvolutionError ? error.message : GENERIC_ERROR };
  }
}

/** Trava simples contra cliques repetidos: um envio manual por minuto. */
async function manualCooldown(supabase: Awaited<ReturnType<typeof requireAdminOrRedirect>>["supabase"]): Promise<boolean> {
  const since = new Date(Date.now() - 60_000).toISOString();
  const { count, error } = await supabase
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .not("sent_by", "is", null)
    .gte("created_at", since);
  if (error) logDbError("bot:cooldown", error);
  return (count ?? 0) > 0;
}

function toActionResult(result: RunResult): ActionResult {
  revalidatePath("/bot");
  if (result.outcome === "failed") return { ok: false, error: result.message };
  return { ok: true, message: result.message };
}

export async function sendDigestNow(): Promise<ActionResult> {
  const { supabase, user } = await requireAdminOrRedirect();
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return { ok: false, error: "Falta a SUPABASE_SERVICE_ROLE_KEY nas variáveis da Vercel." };
  if (await manualCooldown(supabase)) return { ok: false, error: "Aguarde 1 minuto entre envios manuais." };
  return toActionResult(await runDailyDigest({ trigger: "manual", userId: user.id }));
}

export async function sendBotTest(): Promise<ActionResult> {
  const { supabase, user } = await requireAdminOrRedirect();
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return { ok: false, error: "Falta a SUPABASE_SERVICE_ROLE_KEY nas variáveis da Vercel." };
  if (await manualCooldown(supabase)) return { ok: false, error: "Aguarde 1 minuto entre envios manuais." };
  return toActionResult(await sendTestMessage(user.id));
}
