import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getWebhookSecret } from "@/lib/bot/config";
import { WEBHOOK_SECRET_HEADER } from "@/lib/bot/evolution";
import { handleInboundMessage } from "@/lib/bot/inbound";

/**
 * Webhook da Evolution API (evento messages.upsert): comandos "!" no grupo dos sócios.
 * A Evolution manda o cabeçalho x-tvm-webhook-secret configurado pela tela /bot;
 * sem ele, 401 (a Evolution não repete 401).
 * Fica fora do redirecionamento de login do middleware (ver utils/supabase/middleware.ts).
 * Nunca registrar o corpo em log: pode conter mensagens de clientes.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BODY_BYTES = 256 * 1024;

function authorized(request: NextRequest): boolean {
  const secret = getWebhookSecret();
  if (!secret) return false;
  const expected = Buffer.from(secret);
  const received = Buffer.from(request.headers.get(WEBHOOK_SECRET_HEADER) ?? "");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false }, { status: 401 });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return NextResponse.json({ ok: true, note: "too-large" });

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const result = await handleInboundMessage(payload);
  if (result.note !== "ignored") console.info("[bot:webhook]", result.note);
  return NextResponse.json({ ok: result.status < 400, note: result.note }, { status: result.status });
}
