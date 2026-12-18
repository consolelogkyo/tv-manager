import { isInternalCustomer, isRenewMonths, RENEW_PERIOD_META } from "@/lib/business";
import { addDaysISO, getDaysRemaining } from "@/lib/date";
import { formatCurrency } from "@/lib/format";
import type { Customer } from "@/lib/types";

/**
 * Lembretes automáticos de renovação para os clientes. Funções puras (sem banco
 * nem rede): o cron monta a fila com elas e a tela /bot mostra a prévia.
 */

export type TemplateKey = "reminder_before" | "reminder_after";

export type BotTemplate = { key: TemplateKey; enabled: boolean; offset_days: number; body: string };

export type CustomerBotPrefs = {
  customer_id: string;
  reminders: "default" | "on" | "off";
  display_name: string | null;
  override_due_date: string | null;
  override_amount: number | null;
  override_skip: boolean;
  override_remind_on: string | null;
};

export const TEMPLATE_LABEL: Record<TemplateKey, string> = {
  reminder_before: "Antes de vencer",
  reminder_after: "Depois de vencer",
};

export const PLACEHOLDERS: { key: string; label: string }[] = [
  { key: "{nome}", label: "primeiro nome do cliente (obrigatório)" },
  { key: "{dias}", label: "dias até vencer / desde que venceu" },
  { key: "{vencimento}", label: "data do vencimento (dd/mm)" },
  { key: "{valor}", label: "valor da renovação" },
  { key: "{plano}", label: "plano (ex.: mensal · 1 tela)" },
];

export const TEMPLATE_MAX = 1000;

/** Valida um texto de modelo: precisa ter {nome} e caber no limite. */
export function templateError(body: string): string | null {
  if (!body.includes("{nome}")) return "O texto precisa ter {nome} (o nome do cliente é preenchido pelo sistema).";
  if (body.trim().length < 10) return "Texto curto demais.";
  if (body.length > TEMPLATE_MAX) return `Máximo de ${TEMPLATE_MAX} caracteres.`;
  return null;
}

/**
 * Primeiro nome para as mensagens: "João Silva (tio do Pedro)" → "João",
 * "MARIA" → "Maria". Ignora o que vem depois de "(", "-" ou "/".
 */
export function firstName(fullName: string): string {
  const head = fullName.split(/[(\-/|,]/)[0]?.trim() ?? "";
  const word = (head.split(/\s+/)[0] ?? "").replace(/[^\p{L}'’]/gu, "");
  if (!word) return "";
  const lower = word.toLocaleLowerCase("pt-BR");
  return lower.charAt(0).toLocaleUpperCase("pt-BR") + lower.slice(1);
}

/** Telefone salvo → número para o WhatsApp com DDI 55, ou null. */
export function whatsappNumber(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  const full = digits.length > 11 && digits.startsWith("55") ? digits : `55${digits}`;
  return full.length >= 12 && full.length <= 13 ? full : null;
}

/**
 * Dois números são do mesmo telefone? Compara DDD + últimos 8 dígitos, porque o
 * WhatsApp às vezes registra celulares antigos sem o 9 da frente.
 */
export function samePhone(a: string | null, b: string | null): boolean {
  const norm = (p: string | null) => {
    const d = (p ?? "").replace(/\D/g, "");
    const local = d.length > 11 && d.startsWith("55") ? d.slice(2) : d;
    return local.length >= 10 ? `${local.slice(0, 2)}|${local.slice(-8)}` : null;
  };
  const x = norm(a);
  return x !== null && x === norm(b);
}

const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function planLabel(c: Pick<Customer, "plan_months" | "screens">): string {
  const period = isRenewMonths(c.plan_months) ? RENEW_PERIOD_META[c.plan_months].label.toLowerCase() : `${c.plan_months} meses`;
  return `${period} · ${c.screens} ${c.screens === 1 ? "tela" : "telas"}`;
}

export type TemplateVars = { nome: string; dias: number; vencimento: string; valor: number; plano: string };

export function renderTemplate(body: string, vars: TemplateVars): string {
  return body
    .replaceAll("{nome}", vars.nome)
    .replaceAll("{dias}", String(vars.dias))
    .replaceAll("{vencimento}", vars.vencimento)
    .replaceAll("{valor}", formatCurrency(vars.valor))
    .replaceAll("{plano}", vars.plano)
    .trim();
}

/** Recebe lembrete? 'default': pagantes sim; família/cortesia e clientes de revendedor não. */
export function remindersOn(c: Customer, prefs: CustomerBotPrefs | undefined): boolean {
  if (prefs?.reminders === "on") return true;
  if (prefs?.reminders === "off") return false;
  return !isInternalCustomer(c) && !c.is_reseller;
}

export type PlannedReminder = {
  customer: Customer;
  key: TemplateKey;
  dueDate: string;
  number: string;
  text: string;
};

export type SkipReason = "off" | "no_phone" | "skip_override";

/**
 * Quem recebe lembrete hoje, e com qual texto. Regras:
 *  - "Antes": vence daqui a offset_days dias; "Depois": venceu há offset_days dias.
 *  - Exceções da ficha valem só para o vencimento atual (override_due_date):
 *    não cobrar, valor diferente, ou mandar só numa data escolhida.
 */
export function planReminders(
  customers: Customer[],
  templates: BotTemplate[],
  prefsById: Map<string, CustomerBotPrefs>,
  today: string,
): { planned: PlannedReminder[]; skipped: { customer: Customer; key: TemplateKey; reason: SkipReason }[] } {
  const planned: PlannedReminder[] = [];
  const skipped: { customer: Customer; key: TemplateKey; reason: SkipReason }[] = [];
  const byKey = new Map(templates.filter((t) => t.enabled).map((t) => [t.key, t]));

  for (const c of customers) {
    if (c.canceled_at) continue;
    const prefs = prefsById.get(c.id);
    const override = prefs && prefs.override_due_date === c.expires_at ? prefs : null;
    const days = getDaysRemaining(c.expires_at, today);

    let key: TemplateKey | null = null;
    if (override?.override_remind_on) {
      // Data escolhida substitui o calendário normal deste vencimento.
      if (override.override_remind_on === today) key = today <= c.expires_at ? "reminder_before" : "reminder_after";
    } else {
      const before = byKey.get("reminder_before");
      const after = byKey.get("reminder_after");
      if (before && days === before.offset_days) key = "reminder_before";
      else if (after && days === -after.offset_days) key = "reminder_after";
    }
    if (!key) continue;
    const template = byKey.get(key);
    if (!template) continue;

    if (!remindersOn(c, prefs)) {
      skipped.push({ customer: c, key, reason: "off" });
      continue;
    }
    if (override?.override_skip) {
      skipped.push({ customer: c, key, reason: "skip_override" });
      continue;
    }
    const number = whatsappNumber(c.phone);
    if (!number) {
      skipped.push({ customer: c, key, reason: "no_phone" });
      continue;
    }
    const amount = override?.override_amount ?? c.plan_value;
    const text = renderTemplate(template.body, {
      nome: prefs?.display_name?.trim() || firstName(c.name) || "tudo bem",
      dias: Math.abs(days),
      vencimento: dayMonth(c.expires_at),
      valor: amount,
      plano: planLabel(c),
    });
    planned.push({ customer: c, key, dueDate: c.expires_at, number, text });
  }
  planned.sort((a, b) => a.customer.name.localeCompare(b.customer.name, "pt-BR"));
  return { planned, skipped };
}

/** Exemplo para a prévia dos modelos na tela /bot. */
export function sampleVars(today: string, key: TemplateKey = "reminder_before", offsetDays = 3): TemplateVars {
  const due = addDaysISO(today, key === "reminder_before" ? offsetDays : -offsetDays);
  return { nome: "João", dias: offsetDays, vencimento: dayMonth(due), valor: 30, plano: "mensal · 1 tela" };
}

export type UpcomingReminder = {
  date: string;
  customer: Customer;
  key: TemplateKey;
  /** null = vai sair; senão, o motivo de não sair. */
  skip: SkipReason | null;
  text: string | null;
};

/** Lembretes dos próximos dias (prévia na tela /bot e na ficha do cliente). */
export function upcomingReminders(
  customers: Customer[],
  templates: BotTemplate[],
  prefsById: Map<string, CustomerBotPrefs>,
  from: string,
  days: number,
): UpcomingReminder[] {
  const out: UpcomingReminder[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDaysISO(from, i);
    const { planned, skipped } = planReminders(customers, templates, prefsById, date);
    for (const p of planned) out.push({ date, customer: p.customer, key: p.key, skip: null, text: p.text });
    for (const s of skipped) out.push({ date, customer: s.customer, key: s.key, skip: s.reason, text: null });
  }
  return out;
}

export const SKIP_LABEL: Record<SkipReason, string> = {
  off: "lembrete desligado",
  no_phone: "sem WhatsApp no cadastro",
  skip_override: "não cobrar neste vencimento",
};
