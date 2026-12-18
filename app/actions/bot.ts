"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { GENERIC_ERROR, logDbError } from "@/lib/action-utils";
import { requireAdminOrRedirect } from "@/lib/auth";
import { getAppUrl, getEvolutionConfig, getWebhookSecret, isDryRun } from "@/lib/bot/config";
import {
  EvolutionError,
  fetchGroups,
  getConnectionState,
  setGroupsIgnore,
  setWebhook,
  type ConnectionState,
  type WhatsAppGroup,
} from "@/lib/bot/evolution";
import { composeDigest, readBotSettings, runDailyDigest, sendTestMessage, type BotSettings, type RunResult } from "@/lib/bot/run";
import type { ActionResult } from "@/lib/types";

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
  kind: "digest" | "test" | "command" | "command_reply";
  status: "sending" | "sent" | "dry_run" | "failed" | "received";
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
};

export async function getBotPageData(): Promise<BotPageData> {
  const { supabase } = await requireAdminOrRedirect();
  const settings = await readBotSettings(supabase);

  const [runs, messages, preview] = await Promise.all([
    supabase.from("bot_runs").select("id, trigger, run_date, started_at, outcome, detail").order("started_at", { ascending: false }).limit(15),
    supabase
      .from("whatsapp_messages")
      .select("id, direction, kind, status, reference_date, body, error, sent_by, created_at")
      .order("created_at", { ascending: false })
      .limit(20),
    // Prévia com "Tudo em dia" ligado, para sempre mostrar algo.
    composeDigest(supabase, { ...settings, digest_send_all_clear: true }).catch((error: unknown) => {
      console.error("[bot:preview]", error instanceof Error ? error.message : error);
      return null;
    }),
  ]);
  if (runs.error) logDbError("bot:runs", runs.error);
  if (messages.error) logDbError("bot:messages", messages.error);

  return {
    settings,
    configured: getEvolutionConfig() !== null,
    serviceRoleConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    commandsMissing: [!getWebhookSecret() && "WHATSAPP_WEBHOOK_SECRET", !getAppUrl() && "BOT_APP_URL"].filter(Boolean) as string[],
    dryRun: isDryRun(),
    preview: preview ? { text: preview.text, allClear: preview.allClear } : null,
    runs: (runs.data ?? []) as BotRun[],
    messages: (messages.data ?? []) as BotMessage[],
  };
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

  const { error } = await supabase.from("bot_settings").update({ commands_enabled: enabled, updated_by: user.id }).eq("id", 1);
  if (error) {
    logDbError("bot:commands-save", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePath("/bot");
  const suffix = dryRun ? " (modo simulação: a Evolution não foi alterada)" : "";
  return { ok: true, message: (enabled ? "Comandos ligados. Digite !ajuda no grupo." : "Comandos desligados.") + suffix };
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
