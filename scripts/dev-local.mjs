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
};
console.log(`→ Supabase local: ${vars.API_URL}`);
const child = spawn("npx", ["next", "dev", "--turbopack", "-p", process.env.PORT ?? "3000"], { env, stdio: "inherit", shell: true });
child.on("exit", (code) => process.exit(code ?? 0));
