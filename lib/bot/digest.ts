import { parseISO } from "date-fns";
import { isInternalCustomer } from "@/lib/business";
import type { CustomerAlert, TodayAlerts } from "@/lib/ledger";
import { formatCurrency } from "@/lib/format";

/**
 * Texto do aviso diário no grupo dos sócios. Usa exatamente os mesmos alertas
 * da tela "Hoje" (`todayAlerts`), então o WhatsApp mostra o que o app mostra.
 * Função pura: sem banco, sem rede (dá para pré-visualizar e testar).
 */

const WEEKDAY = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "2026-12-19" → "19/12" */
export function dayMonth(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** "2026-12-19" → "sex 19/12" */
export function weekdayDayMonth(iso: string): string {
  return `${WEEKDAY[parseISO(iso).getDay()]} ${dayMonth(iso)}`;
}

/** Dias até a data → "hoje", "amanhã", "sex 19/12", "ontem", "há 3 dias". */
export function when(days: number, iso: string): string {
  if (days === 0) return "hoje";
  if (days === 1) return "amanhã";
  if (days === -1) return "ontem";
  if (days < 0) return `há ${Math.abs(days)} dias`;
  return weekdayDayMonth(iso);
}

/** Tira os caracteres de formatação do WhatsApp (*, _, ~, `) de textos digitados. */
export function clean(text: string): string {
  return text.replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim();
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "• Nome · amanhã · R$ 30,00 · Painel" — linha de cliente usada no aviso e nos comandos. */
export function customerAlertLine({ customer: c, days, panelName }: CustomerAlert): string {
  const parts = [`• ${clean(c.name)}`, when(days, c.expires_at)];
  if (isInternalCustomer(c)) parts.push("família");
  else if (c.plan_value > 0) parts.push(`${formatCurrency(c.plan_value)}${c.plan_months > 1 ? ` (${c.plan_months} meses)` : ""}`);
  if (c.is_reseller) parts.push("revendedor");
  if (panelName) parts.push(clean(panelName));
  if (!c.phone) parts.push("sem WhatsApp ⚠️");
  return parts.join(" · ");
}

export type DigestOptions = {
  today: string;
  sendAllClear: boolean;
  appUrl?: string | null;
};

export type Digest = {
  /** Texto pronto para o WhatsApp, ou null quando não há nada e "Tudo em dia" está desligado. */
  text: string | null;
  allClear: boolean;
  counts: { expiring: number; panelRenewals: number; invoices: number; lowStock: number; overdue: number };
};

export function buildDigest(alerts: TodayAlerts, { today, sendAllClear, appUrl }: DigestOptions): Digest {
  const invoices = alerts.invoices.filter((i) => i.status !== "paid");
  const counts = {
    expiring: alerts.expiring.length,
    panelRenewals: alerts.panelRenewals.length,
    invoices: invoices.length,
    lowStock: alerts.lowStock.length,
    overdue: alerts.overdue.length,
  };
  const allClear = counts.expiring + counts.panelRenewals + counts.invoices + counts.lowStock === 0;
  const urgentInvoice = invoices.some((i) => i.status === "overdue" || (i.status === "to_pay" && i.daysToPay <= 0));

  const lines: string[] = [`☀️ *TV Manager* · ${weekdayDayMonth(today)}`];
  const section = (title: string, items: string[]) => {
    if (items.length === 0) return;
    lines.push("", title, ...items);
  };

  const invoiceLines = invoices.map((i) => {
    const value = formatCurrency(i.amount);
    const cycle = `ciclo até ${dayMonth(i.cycle_end)}`;
    if (i.status === "overdue") return `• 🔴 ${clean(i.panelName)} · ${cycle} · ${value} · *atrasada* (era ${dayMonth(i.due_date ?? i.payment_date)})`;
    if (i.status === "to_pay") {
      const pay = i.daysToPay <= 0 ? "*pagar hoje*" : `pagar em ${weekdayDayMonth(i.payment_date)}`;
      return `• ${clean(i.panelName)} · ${cycle} · ${value} · ${pay}`;
    }
    return `• ${clean(i.panelName)} · ${cycle} (aberto) · ~${value} até agora · pagar em ${dayMonth(i.payment_date)} (${plural(i.daysToPay, "dia", "dias")})`;
  });

  if (allClear) {
    lines.push("", "✅ *Tudo em dia!*", "Ninguém vence nos próximos 3 dias, nada para renovar no painel e nenhuma fatura a pagar.");
  } else {
    // Fatura vencendo/atrasada vai para o topo.
    if (urgentInvoice) section("🧾 *Faturas a pagar*", invoiceLines);

    section(
      `⏰ *Vencem em até 3 dias* (${counts.expiring})`,
      alerts.expiring.map(customerAlertLine),
    );

    section(
      `🔁 *Renovar no painel* (${counts.panelRenewals})`,
      alerts.panelRenewals.map(({ customer: c, days, panelName, paidUntil }) =>
        [`• ${clean(c.name)}`, `painel vence ${when(days, c.panel_expires_at ?? paidUntil)}`, `pago até ${dayMonth(paidUntil)}`, panelName ? clean(panelName) : null]
          .filter(Boolean)
          .join(" · "),
      ),
    );

    if (!urgentInvoice) section("🧾 *Faturas a pagar*", invoiceLines);

    section(
      "📦 *Estoque baixo*",
      alerts.lowStock.map((p) => `• ${clean(p.name)} · ${plural(Math.max(0, p.stock ?? 0), "crédito", "créditos")} (alerta em ${p.low_stock_alert})`),
    );
  }

  if (counts.overdue > 0) {
    lines.push("", `🔴 Vencidos nos últimos 30 dias: ${counts.overdue} → ver na tela Hoje`);
  }
  if (appUrl) lines.push("", `👉 ${appUrl}`);

  if (allClear && !sendAllClear) return { text: null, allClear, counts };
  return { text: lines.join("\n").slice(0, 4000), allClear, counts };
}
