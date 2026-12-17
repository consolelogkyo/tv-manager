import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runDailyDigest } from "@/lib/bot/run";

/**
 * Vercel Cron (ver vercel.json): aviso diário no grupo dos sócios.
 * A Vercel envia `Authorization: Bearer <CRON_SECRET>`; sem ele, 401.
 * Fica fora do redirecionamento de login do middleware (ver utils/supabase/middleware.ts).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(header);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const result = await runDailyDigest({ trigger: "cron" });
  console.info("[bot:cron]", result.outcome, result.message);
  // 200 mesmo quando "skipped": não é erro e a Vercel não precisa repetir.
  return NextResponse.json({ ok: result.outcome !== "failed", outcome: result.outcome, message: result.message }, {
    status: result.outcome === "failed" ? 500 : 200,
  });
}
