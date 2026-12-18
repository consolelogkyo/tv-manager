import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUniqueViolation, logDbError } from "@/lib/action-utils";
import { createBotAdminClient } from "@/lib/bot/admin-client";
import {
  cashText,
  customersText,
  customerText,
  expiringText,
  helpText,
  overdueText,
  parseCommand,
  parseDays,
  renewalsText,
  unknownText,
  type ParsedCommand,
} from "@/lib/bot/commands";
import { getAppUrl, getEvolutionConfig, isDryRun } from "@/lib/bot/config";
import { buildDigest, weekdayDayMonth } from "@/lib/bot/digest";
import { readBotSettings, sendAndLog, type BotSettings } from "@/lib/bot/run";
import { getTodayISO } from "@/lib/date";
import { buildLedger, todayAlerts, type Ledger } from "@/lib/ledger";
import { loadLedgerData } from "@/lib/ledger-data";

/**
 * Mensagens que a Evolution entrega pelo webhook (evento messages.upsert).
 *
 * Regras de privacidade:
 *  - o número de atendimento recebe mensagens de clientes e de outros grupos;
 *    tudo que não for um comando "!" no grupo dos sócios é DESCARTADO aqui,
 *    sem gravar e sem registrar o conteúdo em log;
 *  - do grupo dos sócios, só o texto do comando é guardado (histórico na tela /bot).
 */

export type InboundResult = { status: number; note: string };

/** Mensagens mais velhas que isso não são respondidas (ex.: reconexão entrega um lote antigo). */
const MAX_AGE_SECONDS = 10 * 60;
/** Comandos por minuto no grupo. Acima disso, o bot fica quieto. */
const MAX_PER_MINUTE = 8;

type UpsertPayload = {
  event?: unknown;
  instance?: unknown;
  data?: {
    key?: { remoteJid?: unknown; fromMe?: unknown; id?: unknown };
    message?: { conversation?: unknown; extendedTextMessage?: { text?: unknown } } | null;
    messageTimestamp?: unknown;
  };
};

type Candidate = { groupJid: string; messageId: string; text: string };

/** Filtros baratos, sem banco: evento, instância, grupo, texto começando com "!", idade. */
export function pickCandidate(payload: unknown, instance: string, nowSeconds = Date.now() / 1000): Candidate | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as UpsertPayload;
  if (p.event !== "messages.upsert" || p.instance !== instance) return null;
  const key = p.data?.key;
  const groupJid = typeof key?.remoteJid === "string" ? key.remoteJid : "";
  const messageId = typeof key?.id === "string" ? key.id : "";
  if (!/^[0-9]+(-[0-9]+)?@g\.us$/.test(groupJid) || !messageId || messageId.length > 100) return null;

  const raw = p.data?.message?.conversation ?? p.data?.message?.extendedTextMessage?.text;
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text.startsWith("!")) return null;

  const ts = Number(p.data?.messageTimestamp);
  if (Number.isFinite(ts) && ts > 0 && nowSeconds - ts > MAX_AGE_SECONDS) return null;

  return { groupJid, messageId, text };
}

async function recentCommandCount(admin: SupabaseClient): Promise<number> {
  const since = new Date(Date.now() - 60_000).toISOString();
  const { count, error } = await admin
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .eq("direction", "in")
    .gte("created_at", since);
  if (error) logDbError("bot:inbound-rate", error);
  return count ?? 0;
}

const timeFmt = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

async function statusText(admin: SupabaseClient, settings: BotSettings, today: string): Promise<string> {
  const { data } = await admin
    .from("whatsapp_messages")
    .select("status, created_at, reference_date")
    .eq("kind", "digest")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const last = data as { status: string; created_at: string; reference_date: string } | null;
  const lastLine = last
    ? `${weekdayDayMonth(last.reference_date)} às ${timeFmt.format(new Date(last.created_at))} (${last.status === "sent" ? "enviado" : last.status === "failed" ? "falhou" : last.status})`
    : "nenhum ainda";
  return [
    "🤖 *Status do bot*",
    "",
    `Conectado: ✅ (esta resposta saiu pelo número de atendimento)`,
    `Aviso diário (9h): ${settings.digest_enabled ? "ligado ▶️" : "pausado ⏸️"}`,
    `Último aviso: ${lastLine}`,
    `Comandos: ligados`,
    ...(isDryRun() ? ["Modo simulação: ligado"] : []),
    "",
    `Hoje é ${weekdayDayMonth(today)}. Digite *!ajuda* para ver os comandos.`,
  ].join("\n");
}

async function setDigestEnabled(admin: SupabaseClient, enabled: boolean): Promise<boolean> {
  const { error } = await admin.from("bot_settings").update({ digest_enabled: enabled, updated_by: null }).eq("id", 1);
  if (error) logDbError("bot:inbound-toggle", error);
  return !error;
}

/** Monta a resposta de um comando. O livro só é carregado quando o comando precisa dele. */
async function buildReply(admin: SupabaseClient, command: ParsedCommand, settings: BotSettings, today: string): Promise<string> {
  let ledger: Ledger | null = null;
  const getLedger = async () => (ledger ??= buildLedger(await loadLedgerData(admin), today));

  switch (command.name) {
    case "unknown":
      return unknownText(command.word);
    case "ajuda":
      return helpText();
    case "status":
      return statusText(admin, settings, today);
    case "pausar":
      if (!settings.digest_enabled) return "⏸️ O aviso diário já estava pausado. Para ligar: *!retomar*";
      return (await setDigestEnabled(admin, false))
        ? "⏸️ *Aviso diário pausado.* Amanhã não sai o aviso das 9h. Para ligar de novo: *!retomar*"
        : "❌ Não consegui pausar agora. Tente de novo ou use a tela Bot do app.";
    case "retomar":
      if (settings.digest_enabled) return "▶️ O aviso diário já está ligado (todo dia às 9h).";
      return (await setDigestEnabled(admin, true))
        ? "▶️ *Aviso diário ligado de novo.* O próximo sai às 9h."
        : "❌ Não consegui ligar agora. Tente de novo ou use a tela Bot do app.";
    case "hoje": {
      const digest = buildDigest(todayAlerts(await getLedger()), { today, sendAllClear: true, appUrl: getAppUrl() });
      return digest.text ?? "✅ Tudo em dia.";
    }
    case "vencendo":
      return expiringText(await getLedger(), parseDays(command.arg, 7, 90));
    case "vencidos":
      return overdueText(await getLedger(), parseDays(command.arg, 30, 365));
    case "renovacoes":
      return renewalsText(await getLedger());
    case "cliente":
      return customerText(await getLedger(), command.arg);
    case "clientes":
      return customersText(await getLedger(), command.arg);
    case "caixa":
      return cashText(await getLedger());
  }
}

export async function handleInboundMessage(payload: unknown): Promise<InboundResult> {
  const config = getEvolutionConfig();
  if (!config) return { status: 200, note: "not-configured" };

  const candidate = pickCandidate(payload, config.instance);
  if (!candidate) return { status: 200, note: "ignored" };

  const admin = createBotAdminClient();
  let settings: BotSettings;
  try {
    settings = await readBotSettings(admin);
  } catch {
    return { status: 500, note: "settings-error" };
  }
  if (!settings.commands_enabled || candidate.groupJid !== settings.digest_group_jid) return { status: 200, note: "ignored" };

  const command = parseCommand(candidate.text);
  if (!command) return { status: 200, note: "ignored" };

  const today = getTodayISO();

  // Registro do comando = trava contra o webhook repetido (índice único em wa_message_id).
  const { error: insertError } = await admin.from("whatsapp_messages").insert({
    direction: "in",
    kind: "command",
    status: "received",
    remote_jid: candidate.groupJid,
    wa_message_id: candidate.messageId,
    reference_date: today,
    body: candidate.text.slice(0, 200),
  });
  if (insertError) {
    if (isUniqueViolation(insertError)) return { status: 200, note: "duplicate" };
    logDbError("bot:inbound-insert", insertError);
    return { status: 500, note: "insert-error" };
  }

  if ((await recentCommandCount(admin)) > MAX_PER_MINUTE) return { status: 200, note: "rate-limited" };

  let reply: string;
  try {
    reply = await buildReply(admin, command, settings, today);
  } catch (error) {
    console.error("[bot:inbound]", error instanceof Error ? error.message : error);
    reply = "❌ Deu um erro ao montar a resposta. Tente de novo em instantes ou veja no app.";
  }

  const result = await sendAndLog(admin, {
    kind: "command_reply",
    jid: candidate.groupJid,
    text: reply,
    today,
    runId: null,
    sentBy: null,
  });
  // 200 mesmo se o envio falhar: o comando já foi registrado e repetir não ajuda.
  return { status: 200, note: `reply-${result.outcome}` };
}
