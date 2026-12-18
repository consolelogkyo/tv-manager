import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUniqueViolation, logDbError } from "@/lib/action-utils";
import { normalize } from "@/lib/bot/commands";
import { isDryRun } from "@/lib/bot/config";
import { clean, dayMonth, plural } from "@/lib/bot/digest";
import { sendReaction } from "@/lib/bot/evolution";
import { samePhone } from "@/lib/bot/reminders";
import { sendAndLog, type BotSettings } from "@/lib/bot/run";
import { formatPhone } from "@/lib/format";

/**
 * Atendimento pelo grupo: quando um cliente escreve no número de atendimento,
 * o grupo recebe UM aviso por conversa (não um por mensagem). Os sócios
 * respondem citando o aviso e o bot entrega a resposta ao cliente.
 *
 * Privacidade: o banco NÃO guarda o que o cliente escreveu. A conversa guarda
 * só quem, quando e se está esperando; o aviso guarda uma versão sem o texto.
 */

/** Alguém respondeu pelo celular há menos que isso → conversa ativa, sem aviso no grupo. */
export const ACTIVE_CHAT_MS = 15 * 60_000;
/** Sem resposta há mais que isso → lembrete no grupo (uma vez por espera). */
export const REMIND_AFTER_MS = 30 * 60_000;
/** Teto de avisos de cliente no grupo em 10 minutos (proteção contra enxurrada). */
const MAX_NOTICES_10MIN = 10;
const PREVIEW_MAX = 300;

export type DirectMessage = {
  jid: string;
  phone: string | null;
  messageId: string;
  fromMe: boolean;
  pushName: string | null;
  preview: string;
};

export type GroupReply = { groupJid: string; messageId: string; quotedId: string; text: string; participant: string | null };

type Conversation = {
  remote_jid: string;
  customer_id: string | null;
  contact_name: string | null;
  status: "waiting" | "answered";
  unread: number;
  waiting_since: string | null;
  last_out_at: string | null;
  notified_at: string | null;
  reminded_at: string | null;
};

type CustomerLite = { id: string; name: string; phone: string | null; expires_at: string; canceled_at: string | null; panel_id: string | null };

/** Resumo de mensagens que não são texto: "🎤 áudio", "📷 foto: legenda"… */
export function previewOf(message: Record<string, unknown> | null | undefined, messageType: string | undefined): string {
  const m = message ?? {};
  const text = typeof m.conversation === "string" ? m.conversation : "";
  if (text.trim()) return text.trim();
  const caption = (key: string) => {
    const inner = m[key] as { caption?: unknown } | undefined;
    return typeof inner?.caption === "string" && inner.caption.trim() ? `: ${inner.caption.trim()}` : "";
  };
  switch (messageType) {
    case "imageMessage":
      return `📷 foto${caption("imageMessage")}`;
    case "videoMessage":
      return `🎥 vídeo${caption("videoMessage")}`;
    case "audioMessage":
      return "🎤 áudio";
    case "documentMessage":
      return `📄 documento${caption("documentMessage")}`;
    case "stickerMessage":
      return "figurinha";
    case "locationMessage":
      return "📍 localização";
    case "contactMessage":
    case "contactsArrayMessage":
      return "👤 contato";
    case "reactionMessage":
      return "";
    default:
      return "(mensagem)";
  }
}

const quote = (text: string) =>
  text
    .slice(0, PREVIEW_MAX)
    .split("\n")
    .slice(0, 6)
    .map((l) => `> ${l}`)
    .join("\n") + (text.length > PREVIEW_MAX ? "…" : "");

async function loadCustomers(admin: SupabaseClient): Promise<CustomerLite[]> {
  const { data, error } = await admin.from("customers").select("id, name, phone, expires_at, canceled_at, panel_id");
  if (error) logDbError("bot:inbox-customers", error);
  return (data ?? []) as CustomerLite[];
}

function matchCustomer(customers: CustomerLite[], phone: string | null): CustomerLite | null {
  if (!phone) return null;
  const found = customers.filter((c) => samePhone(c.phone, phone));
  return found.find((c) => !c.canceled_at) ?? found[0] ?? null;
}

async function panelName(admin: SupabaseClient, panelId: string | null): Promise<string | null> {
  if (!panelId) return null;
  const { data } = await admin.from("panels").select("name").eq("id", panelId).maybeSingle();
  return (data as { name?: string } | null)?.name ?? null;
}

function whoLine(customer: CustomerLite | null, contactName: string | null, phone: string | null, panel: string | null): { title: string; subtitle: string } {
  if (customer) {
    const status = customer.canceled_at ? "cancelado" : `vence ${dayMonth(customer.expires_at)}`;
    return { title: clean(customer.name), subtitle: ["cliente", status, panel ? clean(panel) : null].filter(Boolean).join(" · ") };
  }
  return {
    title: contactName ? clean(contactName) : phone ? formatPhone(phone) : "Contato",
    subtitle: ["contato novo (não está no cadastro)", phone ? formatPhone(phone) : null].filter(Boolean).join(" · "),
  };
}

async function noticesLast10Min(admin: SupabaseClient): Promise<number> {
  const { count } = await admin
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .eq("kind", "client_notice")
    .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
  return count ?? 0;
}

/** Manda o aviso de "cliente escreveu" no grupo e marca a conversa como avisada. */
export async function sendNotice(
  admin: SupabaseClient,
  settings: BotSettings,
  conv: { remote_jid: string; customer: CustomerLite | null; contactName: string | null; phone: string | null; unread: number },
  preview: string | null,
  today: string,
): Promise<boolean> {
  if (!settings.digest_group_jid) return false;
  if ((await noticesLast10Min(admin)) >= MAX_NOTICES_10MIN) return false;
  const panel = conv.customer ? await panelName(admin, conv.customer.panel_id) : null;
  const who = whoLine(conv.customer, conv.contactName, conv.phone, panel);
  const header = `💬 *${who.title}* ${conv.unread > 1 ? `mandou ${conv.unread} mensagens` : "escreveu"}`;
  const text = [header, `_${who.subtitle}_`, ...(preview ? ["", quote(preview)] : []), "", "↩️ Para responder, *cite esta mensagem* aqui no grupo."].join("\n");
  const result = await sendAndLog(admin, {
    kind: "client_notice",
    jid: settings.digest_group_jid,
    text,
    // Em produção o histórico guarda o aviso sem o texto do cliente. Na simulação
    // (local/preview, mensagens de teste) guarda inteiro, para conferir o formato.
    body: isDryRun() ? text : `${header} (o texto do cliente não fica salvo)`,
    today,
    runId: null,
    sentBy: null,
    customerId: conv.customer?.id ?? null,
    relatedJid: conv.remote_jid,
  });
  if (result.outcome === "failed" || result.outcome === "skipped") return false;
  await admin.from("wa_conversations").update({ notified_at: new Date().toISOString() }).eq("remote_jid", conv.remote_jid);
  return true;
}

/** Mensagem direta (cliente → número de atendimento, ou sócio respondendo pelo celular). */
export async function handleDirectMessage(admin: SupabaseClient, settings: BotSettings, msg: DirectMessage, today: string): Promise<string> {
  if (!settings.inbox_enabled || !settings.digest_group_jid) return "ignored";
  const now = new Date();
  const nowIso = now.toISOString();

  if (msg.fromMe) {
    // Alguém respondeu pelo celular (a API não gera este evento): conversa respondida.
    const { error } = await admin
      .from("wa_conversations")
      .upsert({ remote_jid: msg.jid, status: "answered", unread: 0, waiting_since: null, last_out_at: nowIso, updated_at: nowIso }, { onConflict: "remote_jid" });
    if (error) logDbError("bot:inbox-out", error);
    return "answered";
  }
  if (!msg.preview) return "ignored"; // reação, mensagem vazia

  const customers = await loadCustomers(admin);
  const customer = matchCustomer(customers, msg.phone);
  const contactName = msg.pushName?.trim().slice(0, 80) || null;

  // 1) Conversa nova já nasce esperando.
  const fresh = {
    remote_jid: msg.jid,
    customer_id: customer?.id ?? null,
    contact_name: contactName,
    status: "waiting" as const,
    unread: 1,
    waiting_since: nowIso,
    last_in_at: nowIso,
    updated_at: nowIso,
  };
  let transitioned = false;
  let lastOut: string | null = null;
  let unread = 1;
  const { error: insertError } = await admin.from("wa_conversations").insert(fresh);
  if (!insertError) {
    transitioned = true;
  } else if (!isUniqueViolation(insertError)) {
    logDbError("bot:inbox-insert", insertError);
    return "error";
  } else {
    // 2) Já existia: se estava respondida, passa a esperar (só um evento vence a corrida).
    const { data: flipped } = await admin
      .from("wa_conversations")
      .update({
        status: "waiting",
        unread: 1,
        waiting_since: nowIso,
        notified_at: null,
        reminded_at: null,
        last_in_at: nowIso,
        customer_id: customer?.id ?? null,
        contact_name: contactName,
        updated_at: nowIso,
      })
      .eq("remote_jid", msg.jid)
      .eq("status", "answered")
      .select("last_out_at")
      .maybeSingle();
    if (flipped) {
      transitioned = true;
      lastOut = (flipped as { last_out_at: string | null }).last_out_at;
    } else {
      // 3) Já estava esperando: só conta a mensagem (o grupo já foi avisado).
      const { data: current } = await admin.from("wa_conversations").select("unread").eq("remote_jid", msg.jid).maybeSingle();
      unread = ((current as { unread?: number } | null)?.unread ?? 0) + 1;
      await admin.from("wa_conversations").update({ unread, last_in_at: nowIso, updated_at: nowIso }).eq("remote_jid", msg.jid);
    }
  }
  if (!transitioned) return "counted";

  // Conversa ativa (alguém respondeu pelo celular há pouco): não avisa agora.
  // Se ficar sem resposta, o agendador avisa depois de 15 min de silêncio.
  if (lastOut && now.getTime() - new Date(lastOut).getTime() < ACTIVE_CHAT_MS) return "active-chat";

  const sent = await sendNotice(admin, settings, { remote_jid: msg.jid, customer, contactName, phone: msg.phone, unread }, msg.preview, today);
  return sent ? "notified" : "notice-held";
}

/** Resposta de um sócio no grupo citando um aviso → vai para o cliente. */
export async function handleGroupReply(admin: SupabaseClient, settings: BotSettings, reply: GroupReply, today: string): Promise<string> {
  if (!settings.inbox_enabled || !settings.digest_group_jid) return "ignored";

  const { data: notice } = await admin
    .from("whatsapp_messages")
    .select("related_jid, customer_id")
    .eq("kind", "client_notice")
    .eq("wa_message_id", reply.quotedId)
    .not("related_jid", "is", null)
    .limit(1)
    .maybeSingle();
  const target = notice as { related_jid: string; customer_id: string | null } | null;
  if (!target) return "ignored"; // citou outra coisa: conversa normal do grupo

  const groupKey = { remoteJid: reply.groupJid, fromMe: false, id: reply.messageId, ...(reply.participant ? { participant: reply.participant } : {}) };

  if (!reply.text) {
    await sendAndLog(admin, {
      kind: "group_note",
      jid: settings.digest_group_jid,
      text: "⚠️ Por enquanto só dá para responder clientes com *texto* pelo grupo. Foto, áudio e arquivo: mande direto pelo celular do atendimento.",
      today,
      runId: null,
      sentBy: null,
    });
    return "not-text";
  }

  // Registro da resposta = trava contra o webhook repetido (índice único em wa_message_id).
  const { error: insertError } = await admin.from("whatsapp_messages").insert({
    direction: "in",
    kind: "group_reply",
    status: "received",
    remote_jid: reply.groupJid,
    wa_message_id: reply.messageId,
    reference_date: today,
    body: reply.text.slice(0, 1000),
    related_jid: target.related_jid,
    customer_id: target.customer_id,
  });
  if (insertError) {
    if (isUniqueViolation(insertError)) return "duplicate";
    logDbError("bot:reply-insert", insertError);
    return "error";
  }

  const result = await sendAndLog(admin, {
    kind: "client_reply",
    jid: target.related_jid,
    text: reply.text,
    today,
    runId: null,
    sentBy: null,
    customerId: target.customer_id,
    relatedJid: target.related_jid,
    typingMs: Math.min(1000 + reply.text.length * 30, 4000),
    okMessage: "Resposta enviada ao cliente.",
  });

  if (result.outcome === "sent" || result.outcome === "dry_run") {
    const nowIso = new Date().toISOString();
    await admin
      .from("wa_conversations")
      .update({ status: "answered", unread: 0, waiting_since: null, last_out_at: nowIso, updated_at: nowIso })
      .eq("remote_jid", target.related_jid);
    if (!isDryRun()) await sendReaction(groupKey, "✅");
    return `reply-${result.outcome}`;
  }
  await sendAndLog(admin, {
    kind: "group_note",
    jid: settings.digest_group_jid,
    text: `❌ A resposta *não chegou* ao cliente: ${result.message}`,
    today,
    runId: null,
    sentBy: null,
  });
  return "reply-failed";
}

const ago = (iso: string | null, now: number) => {
  if (!iso) return "";
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `há ${h}h${min % 60 ? String(min % 60).padStart(2, "0") : ""}` : `há ${plural(Math.floor(h / 24), "dia", "dias")}`;
};

async function waitingConversations(admin: SupabaseClient): Promise<Conversation[]> {
  const { data, error } = await admin.from("wa_conversations").select("*").eq("status", "waiting").order("waiting_since", { ascending: true }).limit(50);
  if (error) logDbError("bot:inbox-waiting", error);
  return (data ?? []) as Conversation[];
}

function nameFor(conv: Conversation, names: Map<string, string>): string {
  const name = conv.customer_id ? names.get(conv.customer_id) : null;
  if (name) return clean(name);
  const digits = conv.remote_jid.split("@")[0] ?? "";
  const phone = conv.remote_jid.endsWith("@s.whatsapp.net") ? formatPhone(digits.startsWith("55") ? digits.slice(2) : digits) : null;
  if (conv.contact_name) return `${clean(conv.contact_name)} (novo${phone ? ` · ${phone}` : ""})`;
  return `${phone ?? "Contato"} (novo)`;
}

async function customerNames(admin: SupabaseClient, convs: Conversation[]): Promise<Map<string, string>> {
  const ids = [...new Set(convs.map((c) => c.customer_id).filter((v): v is string => Boolean(v)))];
  if (ids.length === 0) return new Map();
  const { data } = await admin.from("customers").select("id, name").in("id", ids);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]));
}

/** !pendentes */
export async function pendingText(admin: SupabaseClient, settings: BotSettings): Promise<string> {
  if (!settings.inbox_enabled) return "O aviso de mensagens de clientes está desligado. Ligue na tela Bot do app.";
  const convs = await waitingConversations(admin);
  if (convs.length === 0) return "✅ *Ninguém esperando resposta* no WhatsApp do atendimento.";
  const names = await customerNames(admin, convs);
  const now = Date.now();
  return [
    `⏳ *Esperando resposta* (${convs.length})`,
    "",
    ...convs.map((c) => `• ${nameFor(c, names)} · ${plural(c.unread, "mensagem", "mensagens")} · ${ago(c.waiting_since, now)}`),
    "",
    "Responda citando o aviso de cada um, ou *!resolvido nome* se já resolveu por fora.",
  ].join("\n");
}

/** !resolvido nome */
export async function resolveText(admin: SupabaseClient, settings: BotSettings, arg: string): Promise<string> {
  if (!settings.inbox_enabled) return "O aviso de mensagens de clientes está desligado. Ligue na tela Bot do app.";
  const q = normalize(arg);
  if (q.length < 2) return "Digite o nome depois do comando. Exemplo: *!resolvido joao* (veja a lista com *!pendentes*).";
  const convs = await waitingConversations(admin);
  const names = await customerNames(admin, convs);
  const tokens = q.split(/\s+/);
  const digits = q.replace(/\D/g, "");
  const found = convs.filter((c) => {
    const name = normalize(nameFor(c, names));
    return tokens.every((t) => name.includes(t)) || (digits.length >= 4 && c.remote_jid.includes(digits));
  });
  if (found.length === 0) return `🔎 Ninguém esperando resposta com "${clean(arg).slice(0, 40)}". Veja a lista com *!pendentes*.`;
  if (found.length > 1) return [`🔎 Mais de um na espera:`, ...found.map((c) => `• ${nameFor(c, names)}`), "", "Digite o nome mais completo."].join("\n");
  const nowIso = new Date().toISOString();
  await admin.from("wa_conversations").update({ status: "answered", unread: 0, waiting_since: null, updated_at: nowIso }).eq("remote_jid", found[0].remote_jid);
  return `✅ *${nameFor(found[0], names)}* saiu da lista de espera.`;
}

/**
 * Agendador (a cada 2 min): avisos que ficaram para depois (conversa ativa que
 * esfriou) e lembrete único para quem espera há mais de 30 min (8h às 22h).
 */
export async function inboxTick(admin: SupabaseClient, settings: BotSettings, today: string, hour: number): Promise<string[]> {
  if (!settings.inbox_enabled || !settings.digest_group_jid) return [];
  const notes: string[] = [];
  const convs = await waitingConversations(admin);
  if (convs.length === 0) return notes;
  const now = Date.now();

  // Avisos adiados: esperando, ainda sem aviso, e ninguém respondeu nos últimos 15 min.
  const deferred = convs
    .filter((c) => !c.notified_at && (!c.last_out_at || now - new Date(c.last_out_at).getTime() >= ACTIVE_CHAT_MS))
    .slice(0, 5);
  if (deferred.length > 0) {
    const customers = await loadCustomers(admin);
    for (const c of deferred) {
      const customer = c.customer_id ? (customers.find((x) => x.id === c.customer_id) ?? null) : null;
      const phone = c.remote_jid.endsWith("@s.whatsapp.net") ? (c.remote_jid.split("@")[0] ?? null) : null;
      const ok = await sendNotice(admin, settings, { remote_jid: c.remote_jid, customer, contactName: c.contact_name, phone, unread: c.unread }, null, today);
      if (ok) notes.push("deferred-notice");
    }
  }

  // Lembrete único: avisado, sem resposta há 30+ min.
  if (hour >= 8 && hour < 22) {
    const late = convs.filter((c) => c.notified_at && !c.reminded_at && c.waiting_since && now - new Date(c.waiting_since).getTime() >= REMIND_AFTER_MS);
    if (late.length > 0) {
      const names = await customerNames(admin, late);
      const text = [
        `⏰ *Ainda esperando resposta* (${late.length})`,
        "",
        ...late.map((c) => `• ${nameFor(c, names)} · ${plural(c.unread, "mensagem", "mensagens")} · ${ago(c.waiting_since, now)}`),
        "",
        "Responda citando o aviso de cada um, ou *!resolvido nome*.",
      ].join("\n");
      const result = await sendAndLog(admin, { kind: "group_note", jid: settings.digest_group_jid, text, today, runId: null, sentBy: null });
      if (result.outcome !== "failed") {
        await admin
          .from("wa_conversations")
          .update({ reminded_at: new Date().toISOString() })
          .in(
            "remote_jid",
            late.map((c) => c.remote_jid),
          );
        notes.push(`inbox-reminder:${late.length}`);
      }
    }
  }
  return notes;
}
