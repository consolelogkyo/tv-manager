import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getTickSecret } from "@/lib/bot/config";
import { runTick } from "@/lib/bot/scheduler";

/**
 * Agendador do bot: a VM chama a cada 2 minutos (crontab, ver infra/whatsapp/README.md)
 * com o cabeçalho `x-tvm-tick-secret`. Sem o segredo certo, 401.
 * Fica fora do redirecionamento de login do middleware (ver utils/supabase/middleware.ts).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TICK_SECRET_HEADER = "x-tvm-tick-secret";

function authorized(request: NextRequest): boolean {
  const secret = getTickSecret();
  if (!secret) return false;
  const expected = Buffer.from(secret);
  const received = Buffer.from(request.headers.get(TICK_SECRET_HEADER) ?? "");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

async function handle(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false }, { status: 401 });
  // Só no ambiente local (next dev): simular a hora para testar janelas de horário.
  const testHour = process.env.NODE_ENV === "development" ? Number(request.headers.get("x-tvm-test-hour") ?? "") : Number.NaN;
  const result = await runTick(new Date(), Number.isInteger(testHour) && testHour >= 0 && testHour < 24 ? testHour : undefined);
  if (result.notes.length > 0) console.info("[bot:tick]", result.notes.join(" "));
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}

export const GET = handle;
export const POST = handle;
