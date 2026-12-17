import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseEnv } from "@/utils/supabase/config";

/**
 * Cliente Supabase com a SERVICE ROLE (ignora RLS). Usado só pelo cron do bot,
 * que roda sem um sócio logado. Regras:
 *  - nunca importar em componente de cliente (o "server-only" acima garante);
 *  - nas tabelas do negócio, só LEITURA; escrever só nas tabelas do bot.
 */
export function createBotAdminClient(): SupabaseClient {
  const { url } = getSupabaseEnv();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY não configurada.");
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
