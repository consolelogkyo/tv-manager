#!/usr/bin/env node
/**
 * Sobe o Next.js apontando para o Supabase LOCAL (Docker), sem tocar no
 * .env.local (que aponta para produção). Uso: `npm run dev:local`.
 * Pré-requisito: `npx supabase start` rodando.
 */
import { execSync, spawn } from "node:child_process";

let status;
try {
  status = execSync("npx supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
} catch {
  console.error("Supabase local não está rodando. Rode: npx supabase start");
  process.exit(1);
}
const vars = Object.fromEntries(
  status
    .split(/\r?\n/)
    .map((line) => line.match(/^([A-Z_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: vars.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: vars.ANON_KEY,
  NEXT_PUBLIC_APP_TIMEZONE: "America/Sao_Paulo",
  // Bot de WhatsApp: service role do Supabase LOCAL e modo simulação (nunca envia).
  SUPABASE_SERVICE_ROLE_KEY: vars.SERVICE_ROLE_KEY,
  CRON_SECRET: process.env.CRON_SECRET ?? "local-dev-cron-secret-0000",
  BOT_DRY_RUN: "true",
  // Comandos no grupo: segredo do webhook e instância de mentira, para testar
  // POST /api/whatsapp/webhook localmente (com BOT_DRY_RUN nada é enviado).
  WHATSAPP_WEBHOOK_SECRET: process.env.WHATSAPP_WEBHOOK_SECRET ?? "local-dev-webhook-secret-00000000000000",
  EVOLUTION_API_URL: process.env.EVOLUTION_API_URL ?? "http://127.0.0.1:9",
  EVOLUTION_INSTANCE: process.env.EVOLUTION_INSTANCE ?? "tv-manager",
  EVOLUTION_API_KEY: process.env.EVOLUTION_API_KEY ?? "local-dev-fake-instance-key",
  // Agendador (lembretes, aviso de painel, atendimento): POST /api/bot/tick
  BOT_TICK_SECRET: process.env.BOT_TICK_SECRET ?? "local-dev-tick-secret-000000000000000000",
};
console.log(`→ Supabase local: ${vars.API_URL}`);
const child = spawn("npx", ["next", "dev", "--turbopack", "-p", process.env.PORT ?? "3000"], { env, stdio: "inherit", shell: true });
child.on("exit", (code) => process.exit(code ?? 0));
