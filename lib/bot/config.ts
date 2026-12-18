import "server-only";

/**
 * Configuração do bot de WhatsApp, lida só no servidor. Nenhuma destas
 * variáveis pode ter prefixo NEXT_PUBLIC_.
 *
 *   EVOLUTION_API_URL   https://<subdomínio>.duckdns.org  (Evolution API na VM)
 *   EVOLUTION_INSTANCE  nome da instância na Evolution
 *   EVOLUTION_API_KEY   token DA INSTÂNCIA (não a chave global da Evolution)
 *   CRON_SECRET         a Vercel envia no Authorization do cron
 *   BOT_DRY_RUN         "true" = monta e registra, mas não envia (Preview / local)
 *   BOT_APP_URL         link do app no rodapé do aviso; base da URL do webhook
 *   WHATSAPP_WEBHOOK_SECRET  segredo que a Evolution manda no webhook (comandos)
 *   BOT_TICK_SECRET     segredo que a VM manda ao chamar /api/bot/tick a cada 2 min
 */
export type EvolutionConfig = { url: string; instance: string; apiKey: string };

export function getEvolutionConfig(): EvolutionConfig | null {
  const url = process.env.EVOLUTION_API_URL?.trim().replace(/\/+$/, "");
  const instance = process.env.EVOLUTION_INSTANCE?.trim();
  const apiKey = process.env.EVOLUTION_API_KEY?.trim();
  if (!url || !instance || !apiKey) return null;
  if (process.env.NODE_ENV === "production" && !url.startsWith("https://")) return null;
  return { url, instance, apiKey };
}

/**
 * Modo simulação: ligado por padrão fora da produção da Vercel, para um
 * preview ou o ambiente local nunca mandarem mensagem de verdade.
 */
export function isDryRun(): boolean {
  const flag = process.env.BOT_DRY_RUN?.trim().toLowerCase();
  if (flag === "true" || flag === "1") return true;
  const vercelEnv = process.env.VERCEL_ENV;
  // Na Vercel: só a produção envia de verdade (Preview é sempre simulação).
  if (vercelEnv) return vercelEnv !== "production";
  // Local: simulação, a menos que BOT_DRY_RUN=false seja definido de propósito.
  return !(flag === "false" || flag === "0");
}

export function getAppUrl(): string | null {
  const url = process.env.BOT_APP_URL?.trim().replace(/\/+$/, "");
  return url && /^https?:\/\//.test(url) ? url : null;
}

/** Segredo do webhook (comandos no grupo). Mínimo de 32 caracteres. */
export function getWebhookSecret(): string | null {
  const secret = process.env.WHATSAPP_WEBHOOK_SECRET?.trim();
  return secret && secret.length >= 32 ? secret : null;
}

/** Segredo do agendador (/api/bot/tick, chamado pela VM). Mínimo de 32 caracteres. */
export function getTickSecret(): string | null {
  const secret = process.env.BOT_TICK_SECRET?.trim();
  return secret && secret.length >= 32 ? secret : null;
}
