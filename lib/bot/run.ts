import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { logDbError, isUniqueViolation } from "@/lib/action-utils";
import { createBotAdminClient } from "@/lib/bot/admin-client";
import { getAppUrl, isDryRun } from "@/lib/bot/config";
import { buildDigest, type Digest } from "@/lib/bot/digest";
import { EvolutionError, sendText } from "@/lib/bot/evolution";
import { getTodayISO } from "@/lib/date";
import { buildLedger, todayAlerts } from "@/lib/ledger";
import { loadLedgerData } from "@/lib/ledger-data";

/**
 * Execução do aviso diário: monta o texto a partir do livro, envia ao grupo e
 * registra tudo (bot_runs + whatsapp_messages). Usa a service role, então
 * quem chama precisa ter autenticado antes (segredo do cron ou sócio logado).
 */

export type BotSettings = {
  digest_enabled: boolean;
  digest_group_jid: string | null;
  digest_group_name: string | null;
  digest_send_all_clear: boolean;
  /** Comandos no grupo (!ajuda, !vencendo…). Coluna da migration 20261219; ausente = desligado. */
  commands_enabled: boolean;
};

export type RunOutcome = "sent" | "dry_run" | "skipped" | "failed";
export type RunResult = { outcome: RunOutcome; message: string };

const DEFAULT_SETTINGS: BotSettings = {
  digest_enabled: false,
  digest_group_jid: null,
  digest_group_name: null,
  digest_send_all_clear: true,
  commands_enabled: false,
};

export async function readBotSettings(supabase: SupabaseClient): Promise<BotSettings> {
  // "*" de propósito: funciona antes e depois da migration dos comandos.
  const { data, error } = await supabase.from("bot_settings").select("*").eq("id", 1).maybeSingle();
  if (error) {
    logDbError("bot:settings", error);
    throw new Error("Falha ao ler as configurações do bot.");
  }
  if (!data) return DEFAULT_SETTINGS;
  const row = data as Partial<BotSettings>;
  return {
    digest_enabled: row.digest_enabled ?? false,
    digest_group_jid: row.digest_group_jid ?? null,
    digest_group_name: row.digest_group_name ?? null,
    digest_send_all_clear: row.digest_send_all_clear ?? true,
    commands_enabled: row.commands_enabled ?? false,
  };
}

/** Monta o aviso de hoje (sem enviar). */
export async function composeDigest(supabase: SupabaseClient, settings: BotSettings, today = getTodayISO()): Promise<Digest> {
  const data = await loadLedgerData(supabase);
  const alerts = todayAlerts(buildLedger(data, today));
  return buildDigest(alerts, { today, sendAllClear: settings.digest_send_all_clear, appUrl: getAppUrl() });
}

async function finishRun(admin: SupabaseClient, runId: string | null, result: RunResult): Promise<RunResult> {
  if (runId) {
    const { error } = await admin
      .from("bot_runs")
      .update({ finished_at: new Date().toISOString(), outcome: result.outcome, detail: result.message.slice(0, 300) })
      .eq("id", runId);
    if (error) logDbError("bot:run-finish", error);
  }
  return result;
}

/**
 * Envia um texto e registra. A linha nasce como 'sending' (trava do dia para
 * o aviso automático) e termina como sent / dry_run / failed.
 */
export async function sendAndLog(
  admin: SupabaseClient,
  params: { kind: "digest" | "test" | "command_reply"; jid: string; text: string; today: string; runId: string | null; sentBy: string | null },
): Promise<RunResult> {
  const { data: row, error: insertError } = await admin
    .from("whatsapp_messages")
    .insert({
      kind: params.kind,
      status: "sending",
      remote_jid: params.jid,
      reference_date: params.today,
      body: params.text,
      run_id: params.runId,
      sent_by: params.sentBy,
    })
    .select("id")
    .single();
  if (insertError) {
    if (isUniqueViolation(insertError)) return { outcome: "skipped", message: "O aviso automático de hoje já foi enviado." };
    logDbError("bot:message-insert", insertError);
    return { outcome: "failed", message: "Falha ao registrar a mensagem no banco." };
  }

  const update = (fields: Record<string, unknown>) => admin.from("whatsapp_messages").update(fields).eq("id", row.id);

  if (isDryRun()) {
    await update({ status: "dry_run", sent_at: new Date().toISOString() });
    return { outcome: "dry_run", message: "Modo simulação: a mensagem foi montada e registrada, mas não enviada." };
  }

  try {
    const waId = await sendText(params.jid, params.text);
    await update({ status: "sent", wa_message_id: waId, sent_at: new Date().toISOString() });
    return { outcome: "sent", message: "Mensagem enviada ao grupo." };
  } catch (error) {
    const message = error instanceof EvolutionError ? error.message : "Erro inesperado ao enviar.";
    if (!(error instanceof EvolutionError)) console.error("[bot:send]", error instanceof Error ? error.message : error);
    await update({ status: "failed", error: message.slice(0, 300) });
    return { outcome: "failed", message };
  }
}

export async function runDailyDigest({ trigger, userId = null }: { trigger: "cron" | "manual"; userId?: string | null }): Promise<RunResult> {
  const admin = createBotAdminClient();
  const today = getTodayISO();

  const { data: run, error: runError } = await admin
    .from("bot_runs")
    .insert({ trigger, run_date: today, created_by: userId })
    .select("id")
    .single();
  if (runError) logDbError("bot:run-insert", runError);
  const runId = (run?.id as string | undefined) ?? null;

  try {
    const settings = await readBotSettings(admin);
    if (trigger === "cron" && !settings.digest_enabled) {
      return finishRun(admin, runId, { outcome: "skipped", message: "Aviso diário desligado na tela /bot." });
    }
    if (!settings.digest_group_jid) {
      return finishRun(admin, runId, { outcome: "skipped", message: "Nenhum grupo escolhido na tela /bot." });
    }

    const digest = await composeDigest(admin, settings, today);
    if (!digest.text) {
      return finishRun(admin, runId, { outcome: "skipped", message: "Tudo em dia (o aviso de \"Tudo em dia\" está desligado)." });
    }

    const result = await sendAndLog(admin, {
      kind: "digest",
      jid: settings.digest_group_jid,
      text: digest.text,
      today,
      runId,
      sentBy: trigger === "manual" ? userId : null,
    });
    return finishRun(admin, runId, result);
  } catch (error) {
    console.error("[bot:run]", error instanceof Error ? error.message : error);
    return finishRun(admin, runId, { outcome: "failed", message: "Erro ao montar o aviso (veja os logs da Vercel)." });
  }
}

export async function sendTestMessage(userId: string): Promise<RunResult> {
  const admin = createBotAdminClient();
  const settings = await readBotSettings(admin);
  if (!settings.digest_group_jid) return { outcome: "skipped", message: "Escolha o grupo antes de enviar o teste." };
  return sendAndLog(admin, {
    kind: "test",
    jid: settings.digest_group_jid,
    text: "✅ Teste do bot do TV Manager. Se esta mensagem chegou, o envio para o grupo está funcionando.",
    today: getTodayISO(),
    runId: null,
    sentBy: userId,
  });
}
