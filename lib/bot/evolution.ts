import "server-only";

import { getEvolutionConfig, type EvolutionConfig } from "@/lib/bot/config";

/**
 * Cliente mínimo da Evolution API v2 (rotas conferidas na v2.3.8):
 *   POST /message/sendText/{instance}         { number, text }
 *   GET  /instance/connectionState/{instance} → { instance: { state } }
 *   GET  /group/fetchAllGroups/{instance}?getParticipants=false
 *   POST /message/sendReaction/{instance}     { key, reaction }
 * Autenticação: cabeçalho `apikey` com o token da instância.
 */

export class EvolutionError extends Error {}

const TIMEOUT_MS = 20_000;

async function call<T>(config: EvolutionConfig, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.url}${path}`, {
      method,
      headers: { apikey: config.apiKey, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new EvolutionError(timedOut ? "A VM do WhatsApp não respondeu a tempo." : "Não foi possível falar com a VM do WhatsApp.");
  }
  if (res.status === 401 || res.status === 403) throw new EvolutionError("A VM recusou a chave da instância (EVOLUTION_API_KEY).");
  if (res.status === 404) throw new EvolutionError("Instância não encontrada na Evolution (EVOLUTION_INSTANCE).");
  if (res.status === 400) throw new EvolutionError("A Evolution recusou o envio (número sem WhatsApp ou dados inválidos).");
  if (!res.ok) throw new EvolutionError(`A Evolution respondeu com erro ${res.status}.`);
  return (await res.json()) as T;
}

function requireConfig(): EvolutionConfig {
  const config = getEvolutionConfig();
  if (!config) throw new EvolutionError("Bot não configurado: faltam as variáveis EVOLUTION_* na Vercel.");
  return config;
}

export type ConnectionState = "open" | "connecting" | "close" | "unknown";

export async function getConnectionState(): Promise<ConnectionState> {
  const config = requireConfig();
  const data = await call<{ instance?: { state?: string } }>(config, "GET", `/instance/connectionState/${encodeURIComponent(config.instance)}`);
  const state = data.instance?.state;
  return state === "open" || state === "connecting" || state === "close" ? state : "unknown";
}

export type WhatsAppGroup = { id: string; subject: string; size: number | null };

export async function fetchGroups(): Promise<WhatsAppGroup[]> {
  const config = requireConfig();
  const data = await call<unknown>(config, "GET", `/group/fetchAllGroups/${encodeURIComponent(config.instance)}?getParticipants=false`);
  if (!Array.isArray(data)) return [];
  return data
    .map((g) => {
      const row = g as Record<string, unknown>;
      return {
        id: typeof row.id === "string" ? row.id : "",
        subject: typeof row.subject === "string" ? row.subject : "(sem nome)",
        size: typeof row.size === "number" ? row.size : null,
      };
    })
    .filter((g) => g.id.endsWith("@g.us"))
    .sort((a, b) => a.subject.localeCompare(b.subject, "pt-BR"));
}

/**
 * Envia um texto para um grupo (`…@g.us`) ou para um número (só dígitos, com DDI).
 * `typingMs`: mostra "digitando…" antes de enviar (mensagens para clientes).
 * Devolve o ID da mensagem no WhatsApp (usado para achar respostas citadas).
 */
export async function sendText(to: string, text: string, opts: { typingMs?: number } = {}): Promise<string | null> {
  const config = requireConfig();
  const data = await call<{ key?: { id?: string } }>(config, "POST", `/message/sendText/${encodeURIComponent(config.instance)}`, {
    number: to,
    text,
    linkPreview: false,
    ...(opts.typingMs ? { delay: Math.min(Math.max(Math.round(opts.typingMs), 0), 8000) } : {}),
  });
  return data.key?.id ?? null;
}

export type MessageKey = { remoteJid: string; fromMe: boolean; id: string; participant?: string };

/** Reage a uma mensagem (ex.: ✅ quando a resposta chegou ao cliente). Falha em silêncio. */
export async function sendReaction(key: MessageKey, reaction: string): Promise<void> {
  const config = requireConfig();
  try {
    await call(config, "POST", `/message/sendReaction/${encodeURIComponent(config.instance)}`, { key, reaction });
  } catch (error) {
    console.warn("[bot:reaction]", error instanceof Error ? error.message : error);
  }
}

/** Cabeçalho que a Evolution manda em cada webhook; o app confere com WHATSAPP_WEBHOOK_SECRET. */
export const WEBHOOK_SECRET_HEADER = "x-tvm-webhook-secret";

/**
 * Liga ou desliga o webhook da instância (só o evento de mensagem recebida).
 *   POST /webhook/set/{instance}  { webhook: { enabled, url, headers, events, byEvents, base64 } }
 */
export async function setWebhook(params: { enabled: boolean; url: string; secret: string }): Promise<void> {
  const config = requireConfig();
  await call(config, "POST", `/webhook/set/${encodeURIComponent(config.instance)}`, {
    webhook: {
      enabled: params.enabled,
      url: params.url,
      headers: { [WEBHOOK_SECRET_HEADER]: params.secret },
      events: params.enabled ? ["MESSAGES_UPSERT"] : [],
      byEvents: false,
      base64: false,
    },
  });
}

/**
 * Configurações da instância. A Evolution exige todos os campos; os outros
 * ficam como no pareamento (não fica online, não marca lidas, não recusa ligações).
 *   POST /settings/set/{instance}
 */
export async function setGroupsIgnore(groupsIgnore: boolean): Promise<void> {
  const config = requireConfig();
  await call(config, "POST", `/settings/set/${encodeURIComponent(config.instance)}`, {
    rejectCall: false,
    msgCall: "",
    groupsIgnore,
    alwaysOnline: false,
    readMessages: false,
    readStatus: false,
    syncFullHistory: false,
  });
}
