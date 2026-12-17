import {
  ALERT_WINDOW_DAYS,
  CHURN_GRACE_DAYS,
  PARTNERS_COUNT,
  creditsPerMonth,
  isInternalCustomer,
  monthlyNetValue,
  round2,
} from "@/lib/business";
import { addDaysISO, getDaysRemaining } from "@/lib/date";
import { monthBounds, monthOf, shiftMonth } from "@/lib/month";
import type {
  CashCategory,
  CashEntry,
  CreditBatch,
  CreditUsage,
  Customer,
  ExpenseCategory,
  FinanceAccount,
  LedgerData,
  Panel,
  PanelInvoice,
  Sale,
} from "@/lib/types";

/**
 * Cálculos do financeiro — funções puras, sem I/O.
 *
 * Duas visões, lado a lado:
 *  • CAIXA: o dinheiro que entrou/saiu da conta, na data em que aconteceu;
 *  • RESULTADO (competência): receita e custos distribuídos pelos meses a que
 *    pertencem (um trimestral de R$ 150 vira R$ 50/mês; 3 créditos de um plano
 *    de 3 meses viram 1 crédito/mês).
 */

const cents = (n: number) => Math.round(n * 100);

/** Distribui um valor em N meses a partir do mês da data (resto de centavos no 1º mês). */
export function spreadByMonth(amount: number, startISO: string, months: number): Map<string, number> {
  const out = new Map<string, number>();
  const n = Math.max(1, Math.trunc(months));
  const total = cents(amount);
  const base = Math.trunc(total / n);
  let rest = total - base * n;
  const first = monthOf(startISO);
  for (let i = 0; i < n; i += 1) {
    const extra = rest !== 0 ? Math.sign(rest) : 0;
    rest -= extra;
    out.set(shiftMonth(first, i), (base + extra) / 100);
  }
  return out;
}

/* ============================================================ Créditos === */

export type BatchBalance = CreditBatch & {
  used: number;
  remaining: number;
  totalCost: number;
};

export type InvoiceStatus = "open" | "to_pay" | "overdue" | "paid";

export type InvoiceSummary = PanelInvoice & {
  panelName: string;
  credits: number;
  estimated: number;
  /** Valor que vale: pago → valor pago; senão ajuste manual; senão estimado. */
  amount: number;
  /** Custo efetivo por crédito (amount ÷ créditos). */
  effectiveUnit: number;
  status: InvoiceStatus;
  /** Dias até o pagamento (negativo = atrasado). */
  daysToPay: number;
  customers: number;
};

export type UsageCostClass = "paying" | "free" | "operational";

export type UsageWithCost = CreditUsage & {
  panelName: string;
  unitCostResolved: number;
  totalCost: number;
  costClass: UsageCostClass;
  noStock: boolean;
};

export type PanelSummary = Panel & {
  activeCustomers: number;
  stock: number | null;
  stockValue: number;
  nextUnitCost: number;
  batches: BatchBalance[];
  creditsThisMonth: number;
  costThisMonth: number;
  openInvoice: InvoiceSummary | null;
  lowStock: boolean;
};

export type Ledger = ReturnType<typeof buildLedger>;

/**
 * Indexa e resolve tudo uma vez: saldos de lote, faturas, custo de cada
 * consumo. As telas e relatórios leem daqui.
 */
export function buildLedger(data: LedgerData, today: string) {
  const panelById = new Map(data.panels.map((p) => [p.id, p]));
  const customerById = new Map(data.customers.map((c) => [c.id, c]));
  const saleById = new Map(data.sales.map((s) => [s.id, s]));
  const bank = data.accounts.find((a) => a.kind === "bank" && a.is_active) ?? data.accounts.find((a) => a.kind === "bank");

  // Saldos de lote (calculados, nunca gravados).
  const usedByBatch = new Map<string, number>();
  for (const u of data.usages) {
    if (u.batch_id) usedByBatch.set(u.batch_id, (usedByBatch.get(u.batch_id) ?? 0) + u.credits);
  }
  const batches: BatchBalance[] = data.batches
    .map((b) => {
      const used = usedByBatch.get(b.id) ?? 0;
      return { ...b, used, remaining: b.quantity_total - used, totalCost: round2(b.unit_cost * b.quantity_total) };
    })
    .sort((a, b) => a.purchased_at.localeCompare(b.purchased_at) || a.created_at.localeCompare(b.created_at));
  const batchById = new Map(batches.map((b) => [b.id, b]));

  // Faturas pós-pago.
  const usagesByInvoice = new Map<string, CreditUsage[]>();
  for (const u of data.usages) {
    if (!u.invoice_id) continue;
    const list = usagesByInvoice.get(u.invoice_id);
    if (list) list.push(u);
    else usagesByInvoice.set(u.invoice_id, [u]);
  }
  const invoices: InvoiceSummary[] = data.invoices
    .map((inv) => {
      const list = usagesByInvoice.get(inv.id) ?? [];
      const credits = list.reduce((s, u) => s + u.credits, 0);
      const fixedCost = list.reduce((s, u) => s + (u.unit_cost !== null ? u.unit_cost * u.credits : 0), 0);
      const priced = list.reduce((s, u) => s + (u.unit_cost === null ? u.credits : 0), 0);
      const estimated = round2(priced * inv.unit_price + fixedCost);
      const amount = round2(inv.paid_amount ?? inv.amount_override ?? estimated);
      const payDay = inv.due_date ?? inv.payment_date;
      let status: InvoiceStatus;
      if (inv.paid_at) status = "paid";
      else if (today <= inv.cycle_end) status = "open";
      else if (today > payDay) status = "overdue";
      else status = "to_pay";
      return {
        ...inv,
        panelName: panelById.get(inv.panel_id)?.name ?? "Painel",
        credits,
        estimated,
        amount,
        effectiveUnit: credits > 0 ? round2((amount - fixedCost) / Math.max(1, priced)) : inv.unit_price,
        status,
        daysToPay: getDaysRemaining(inv.payment_date, today),
        customers: new Set(list.map((u) => u.customer_id ?? u.customer_name ?? u.id)).size,
      };
    })
    .sort((a, b) => b.cycle_end.localeCompare(a.cycle_end));
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));

  // Custo de cada consumo.
  const usages: UsageWithCost[] = data.usages
    .map((u) => {
      const panel = panelById.get(u.panel_id);
      let unit: number;
      if (u.unit_cost !== null) unit = u.unit_cost;
      else if (u.invoice_id) unit = invoiceById.get(u.invoice_id)?.effectiveUnit ?? panel?.credit_cost ?? 0;
      else unit = panel?.credit_cost ?? 0;
      const sale = u.sale_id ? saleById.get(u.sale_id) : undefined;
      const customer = u.customer_id ? customerById.get(u.customer_id) : undefined;
      let costClass: UsageCostClass = "paying";
      if (["migration", "test", "adjustment", "other"].includes(u.kind)) costClass = "operational";
      else if ((sale && sale.charge_type !== "paid") || (customer && isInternalCustomer(customer))) costClass = "free";
      return {
        ...u,
        panelName: panel?.name ?? "Painel",
        unitCostResolved: round2(unit),
        totalCost: round2(unit * u.credits),
        costClass,
        noStock: panel?.billing_model === "prepaid" && !u.batch_id && u.unit_cost !== null && u.credits > 0 && u.kind !== "adjustment"
          && (u.notes ?? "").includes("Sem estoque"),
      };
    })
    .sort((a, b) => b.used_at.localeCompare(a.used_at) || b.created_at.localeCompare(a.created_at));

  // Resumo por painel.
  const currentMonth = monthOf(today);
  const activeCustomers = data.customers.filter((c) => !c.canceled_at && c.expires_at >= addDaysISO(today, -CHURN_GRACE_DAYS));
  const panels: PanelSummary[] = data.panels.map((p) => {
    const pBatches = batches.filter((b) => b.panel_id === p.id);
    const isPrepaid = p.billing_model === "prepaid";
    const stock = isPrepaid ? pBatches.filter((b) => b.is_active).reduce((s, b) => s + Math.max(0, b.remaining), 0) : null;
    const deficit = isPrepaid ? pBatches.reduce((s, b) => s + Math.min(0, b.remaining), 0) : 0;
    const noStockCredits = isPrepaid ? usages.filter((u) => u.panel_id === p.id && u.noStock).reduce((s, u) => s + u.credits, 0) : 0;
    const nextBatch = pBatches.find((b) => b.is_active && b.remaining > 0);
    const monthUsages = usages.filter((u) => u.panel_id === p.id && monthOf(u.used_at) === currentMonth);
    const openInvoice =
      invoices.find((i) => i.panel_id === p.id && i.status === "open") ??
      invoices.find((i) => i.panel_id === p.id && i.status !== "paid") ??
      null;
    const realStock = stock === null ? null : stock + deficit - noStockCredits;
    return {
      ...p,
      activeCustomers: activeCustomers.filter((c) => c.panel_id === p.id).length,
      stock: realStock,
      stockValue: round2(pBatches.filter((b) => b.is_active).reduce((s, b) => s + Math.max(0, b.remaining) * b.unit_cost, 0)),
      nextUnitCost: nextBatch?.unit_cost ?? p.credit_cost,
      batches: pBatches,
      creditsThisMonth: monthUsages.reduce((s, u) => s + u.credits, 0),
      costThisMonth: round2(monthUsages.reduce((s, u) => s + u.totalCost, 0)),
      openInvoice,
      lowStock: isPrepaid && p.is_active && realStock !== null && realStock <= p.low_stock_alert,
    };
  });

  return {
    today,
    data,
    bank,
    panelById,
    customerById,
    saleById,
    batchById,
    invoiceById,
    batches,
    invoices,
    usages,
    panels,
  };
}

/* ======================================================== Competência === */

export type ResultSummary = {
  month: string;
  revenue: number;
  revenueNew: number;
  revenueRenewal: number;
  commissions: number;
  credits: number;
  creditsByClass: Record<UsageCostClass, number>;
  creditsByPanel: { panelId: string; name: string; credits: number; cost: number }[];
  creditCount: number;
  expenses: number;
  expensesByCategory: { category: ExpenseCategory; amount: number }[];
  costs: number;
  profit: number;
  margin: number | null;
  perPartner: number;
  /** Dinheiro recebido neste mês que pertence a meses futuros (planos longos). */
  deferredOut: number;
};

/** Resultado (competência) de um mês. */
export function resultForMonth(ledger: Ledger, month: string): ResultSummary {
  let revenue = 0;
  let revenueNew = 0;
  let revenueRenewal = 0;
  let commissions = 0;
  let deferredOut = 0;
  for (const s of ledger.data.sales) {
    if (s.gross_amount > 0) {
      const part = spreadByMonth(s.gross_amount, s.service_start, s.months).get(month) ?? 0;
      revenue += part;
      if (s.kind === "new") revenueNew += part;
      else revenueRenewal += part;
      if (monthOf(s.paid_at) === month) {
        for (const [m, v] of spreadByMonth(s.gross_amount, s.service_start, s.months)) if (m > month) deferredOut += v;
      }
    }
    if (s.commission_amount > 0) commissions += spreadByMonth(s.commission_amount, s.service_start, s.months).get(month) ?? 0;
  }

  let credits = 0;
  let creditCount = 0;
  const byClass: Record<UsageCostClass, number> = { paying: 0, free: 0, operational: 0 };
  const byPanel = new Map<string, { panelId: string; name: string; credits: number; cost: number }>();
  for (const u of ledger.usages) {
    const months = u.kind === "adjustment" ? 1 : u.panel_months;
    const cost = spreadByMonth(u.totalCost, u.used_at, months).get(month) ?? 0;
    const qty = spreadByMonth(u.credits, u.used_at, months).get(month) ?? 0;
    if (cost === 0 && qty === 0) continue;
    credits += cost;
    creditCount += qty;
    byClass[u.costClass] += cost;
    const line = byPanel.get(u.panel_id) ?? { panelId: u.panel_id, name: u.panelName, credits: 0, cost: 0 };
    line.credits += qty;
    line.cost += cost;
    byPanel.set(u.panel_id, line);
  }

  const expByCat = new Map<ExpenseCategory, number>();
  let expenses = 0;
  for (const x of ledger.data.expenses) {
    if (x.reference_month !== month) continue;
    expenses += x.amount;
    expByCat.set(x.category, (expByCat.get(x.category) ?? 0) + x.amount);
  }

  const costs = round2(commissions + credits + expenses);
  const profit = round2(revenue - costs);
  return {
    month,
    revenue: round2(revenue),
    revenueNew: round2(revenueNew),
    revenueRenewal: round2(revenueRenewal),
    commissions: round2(commissions),
    credits: round2(credits),
    creditsByClass: { paying: round2(byClass.paying), free: round2(byClass.free), operational: round2(byClass.operational) },
    creditsByPanel: [...byPanel.values()]
      .map((l) => ({ ...l, credits: Math.round(l.credits * 100) / 100, cost: round2(l.cost) }))
      .sort((a, b) => b.cost - a.cost),
    creditCount: Math.round(creditCount * 100) / 100,
    expenses: round2(expenses),
    expensesByCategory: [...expByCat.entries()].map(([category, amount]) => ({ category, amount: round2(amount) })),
    costs,
    profit,
    margin: revenue > 0 ? (profit / revenue) * 100 : null,
    perPartner: round2(profit / PARTNERS_COUNT),
    deferredOut: round2(deferredOut),
  };
}

/* ============================================================== Caixa === */

export type CashMonth = {
  month: string;
  opening: number;
  inflow: number;
  outflow: number;
  closing: number;
  byCategory: { category: CashCategory; amount: number }[];
  entries: CashEntry[];
};

export function accountBalance(entries: CashEntry[], accountId: string, untilISO?: string): number {
  return round2(
    entries.reduce((s, e) => (e.account_id === accountId && (!untilISO || e.entry_date <= untilISO) ? s + e.amount : s), 0),
  );
}

/** Movimento da conta principal no mês. */
export function cashForMonth(ledger: Ledger, month: string): CashMonth {
  const { start, end } = monthBounds(month);
  const bankId = ledger.bank?.id;
  const all = ledger.data.cash.filter((e) => e.account_id === bankId);
  const opening = round2(all.filter((e) => e.entry_date < start).reduce((s, e) => s + e.amount, 0));
  const entries = all
    .filter((e) => e.entry_date >= start && e.entry_date <= end)
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.created_at.localeCompare(a.created_at));
  const byCat = new Map<CashCategory, number>();
  let inflow = 0;
  let outflow = 0;
  for (const e of entries) {
    if (e.amount > 0) inflow += e.amount;
    else outflow += e.amount;
    byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount);
  }
  return {
    month,
    opening,
    inflow: round2(inflow),
    outflow: round2(outflow),
    closing: round2(opening + inflow + outflow),
    byCategory: [...byCat.entries()].map(([category, amount]) => ({ category, amount: round2(amount) })).sort((a, b) => a.amount - b.amount),
    entries,
  };
}

/* ========================================================= Fechamento === */

export type PartnerPosition = {
  account: FinanceAccount;
  /** Quanto o caixa deve a este sócio (aportes ainda não devolvidos). */
  owed: number;
  /** Retiradas de lucro já feitas. */
  withdrawn: number;
};

export type Closing = {
  bankBalance: number;
  invoicesDue: number;
  invoicesList: InvoiceSummary[];
  partnersOwed: number;
  partners: PartnerPosition[];
  reserve: number;
  reserveItems: { customer: Customer; panelName: string; months: number; credits: number; amount: number }[];
  available: number;
  perPartner: number;
  stockValue: number;
  deferredRevenue: number;
};

/** Renovações mensais necessárias entre duas datas (tolerância de 3 dias para meses curtos/longos). */
function monthsBetween(fromISO: string, toISO: string): number {
  const days = getDaysRemaining(toISO, fromISO);
  return days <= 3 ? 0 : Math.ceil((days - 3) / 30.44);
}

/**
 * Quanto do saldo pode ser dividido HOJE: saldo da conta − faturas a pagar −
 * aportes a devolver − reserva para créditos de quem já pagou e ainda vai
 * precisar de renovação no painel.
 */
export function closingSnapshot(ledger: Ledger): Closing {
  const { today, data } = ledger;
  const bankBalance = ledger.bank ? accountBalance(data.cash, ledger.bank.id, today) : 0;

  const invoicesList = ledger.invoices.filter((i) => i.status !== "paid" && i.cycle_start <= today && i.amount > 0);
  const invoicesDue = round2(invoicesList.reduce((s, i) => s + i.amount, 0));

  const partners: PartnerPosition[] = data.accounts
    .filter((a) => a.kind === "partner")
    .map((account) => ({
      account,
      owed: round2(-accountBalance(data.cash, account.id, today)),
      withdrawn: round2(
        -data.cash
          .filter((e) => e.category === "partner_withdrawal" && e.partner_account_id === account.id && e.account_id !== account.id)
          .reduce((s, e) => s + e.amount, 0),
      ),
    }));
  const partnersOwed = round2(partners.reduce((s, p) => s + Math.max(0, p.owed), 0));

  const reserveItems: Closing["reserveItems"] = [];
  for (const c of data.customers) {
    if (c.canceled_at || !c.panel_id || !c.panel_expires_at) continue;
    if (c.expires_at <= c.panel_expires_at || c.expires_at < today) continue;
    const panel = ledger.panelById.get(c.panel_id);
    if (!panel) continue;
    const months = monthsBetween(c.panel_expires_at > today ? c.panel_expires_at : today, c.expires_at);
    if (months <= 0) continue;
    const credits = months * creditsPerMonth(c.screens, panel.screens_per_credit);
    const unit = panel.billing_model === "postpaid" ? panel.credit_cost : 0; // pré-pago: créditos já comprados
    if (unit <= 0) continue;
    reserveItems.push({ customer: c, panelName: panel.name, months, credits, amount: round2(credits * unit) });
  }
  const reserve = round2(reserveItems.reduce((s, r) => s + r.amount, 0));

  const currentMonth = monthOf(today);
  let deferredRevenue = 0;
  for (const s of data.sales) {
    if (s.gross_amount <= 0) continue;
    for (const [m, v] of spreadByMonth(s.gross_amount, s.service_start, s.months)) if (m > currentMonth) deferredRevenue += v;
  }

  const available = round2(bankBalance - invoicesDue - partnersOwed - reserve);
  return {
    bankBalance,
    invoicesDue,
    invoicesList,
    partnersOwed,
    partners,
    reserve,
    reserveItems: reserveItems.sort((a, b) => b.amount - a.amount),
    available,
    perPartner: round2(Math.max(0, available) / PARTNERS_COUNT),
    stockValue: round2(ledger.panels.reduce((s, p) => s + p.stockValue, 0)),
    deferredRevenue: round2(deferredRevenue),
  };
}

/* ============================================================ Séries === */

export type MonthPoint = {
  month: string;
  revenue: number;
  costs: number;
  credits: number;
  profit: number;
  cashIn: number;
  cashOut: number;
  balance: number;
};

/** Últimos N meses (até o mês atual) para os gráficos. */
export function monthlySeries(ledger: Ledger, count = 6): MonthPoint[] {
  const current = monthOf(ledger.today);
  const months = Array.from({ length: count }, (_, i) => shiftMonth(current, i - count + 1));
  return months.map((month) => {
    const r = resultForMonth(ledger, month);
    const c = cashForMonth(ledger, month);
    return {
      month,
      revenue: r.revenue,
      costs: r.costs,
      credits: r.credits,
      profit: r.profit,
      cashIn: c.inflow,
      cashOut: -c.outflow,
      balance: c.closing,
    };
  });
}

/** Primeiro mês com qualquer movimento (para não mostrar meses vazios). */
export function firstDataMonth(ledger: Ledger): string {
  const dates = [
    ...ledger.data.sales.map((s) => s.paid_at),
    ...ledger.data.usages.map((u) => u.used_at),
    ...ledger.data.cash.map((e) => e.entry_date),
  ].sort();
  return dates.length > 0 ? monthOf(dates[0]) : monthOf(ledger.today);
}

/* ============================================================= Alertas === */

export type CustomerAlert = { customer: Customer; days: number; panelName: string | null };

export type TodayAlerts = {
  expiring: CustomerAlert[];
  overdue: CustomerAlert[];
  panelRenewals: (CustomerAlert & { paidUntil: string })[];
  noPanel: Customer[];
  invoices: InvoiceSummary[];
  lowStock: PanelSummary[];
  noStockCredits: number;
  partnersOwed: number;
};

export function todayAlerts(ledger: Ledger): TodayAlerts {
  const { today, data } = ledger;
  const live = data.customers.filter((c) => !c.canceled_at);
  const panelName = (c: Customer) => (c.panel_id ? (ledger.panelById.get(c.panel_id)?.name ?? null) : null);

  const expiring: CustomerAlert[] = [];
  const overdue: CustomerAlert[] = [];
  const panelRenewals: TodayAlerts["panelRenewals"] = [];
  for (const c of live) {
    const days = getDaysRemaining(c.expires_at, today);
    if (days >= 0 && days <= ALERT_WINDOW_DAYS) expiring.push({ customer: c, days, panelName: panelName(c) });
    else if (days < 0 && days >= -30) overdue.push({ customer: c, days, panelName: panelName(c) });

    if (c.panel_id && c.panel_expires_at && c.panel_expires_at < c.expires_at) {
      const pDays = getDaysRemaining(c.panel_expires_at, today);
      if (pDays <= ALERT_WINDOW_DAYS) {
        panelRenewals.push({ customer: c, days: pDays, panelName: panelName(c), paidUntil: c.expires_at });
      }
    }
  }
  expiring.sort((a, b) => a.days - b.days);
  overdue.sort((a, b) => b.days - a.days);
  panelRenewals.sort((a, b) => a.days - b.days);

  const invoices = ledger.invoices
    .filter((i) => i.status !== "paid" && (i.status !== "open" || i.daysToPay <= 10))
    .sort((a, b) => a.payment_date.localeCompare(b.payment_date));

  const closing = closingSnapshot(ledger);
  return {
    expiring,
    overdue,
    panelRenewals,
    noPanel: live.filter((c) => !c.panel_id && c.expires_at >= today),
    invoices,
    lowStock: ledger.panels.filter((p) => p.lowStock && p.activeCustomers > 0),
    noStockCredits: ledger.usages.filter((u) => u.noStock).reduce((s, u) => s + u.credits, 0),
    partnersOwed: closing.partnersOwed,
  };
}

/* ============================================================ Carteira === */

export type PortfolioStats = {
  active: number;
  paying: number;
  free: number;
  mrr: number;
  byPanel: { panelId: string | null; name: string; count: number }[];
};

export function portfolioStats(customers: Customer[], panels: Panel[], today: string): PortfolioStats {
  const active = customers.filter((c) => !c.canceled_at && c.expires_at >= today);
  const panelName = new Map(panels.map((p) => [p.id, p.name]));
  const byPanel = new Map<string | null, number>();
  for (const c of active) byPanel.set(c.panel_id, (byPanel.get(c.panel_id) ?? 0) + 1);
  return {
    active: active.length,
    paying: active.filter((c) => !isInternalCustomer(c)).length,
    free: active.filter((c) => isInternalCustomer(c)).length,
    mrr: round2(active.reduce((s, c) => s + monthlyNetValue(c), 0)),
    byPanel: [...byPanel.entries()]
      .map(([panelId, count]) => ({ panelId, name: panelId ? (panelName.get(panelId) ?? "Painel") : "Sem painel", count }))
      .sort((a, b) => b.count - a.count),
  };
}

/** Histórico de um cliente: vendas + consumos, do mais recente ao mais antigo. */
export function customerTimeline(ledger: Ledger, customerId: string) {
  const sales: Sale[] = ledger.data.sales.filter((s) => s.customer_id === customerId);
  const usages = ledger.usages.filter((u) => u.customer_id === customerId);
  type Item = { date: string; type: "sale"; sale: Sale } | { date: string; type: "usage"; usage: UsageWithCost };
  const items: Item[] = [
    ...sales.map((sale) => ({ date: sale.paid_at, type: "sale" as const, sale })),
    ...usages.map((usage) => ({ date: usage.used_at, type: "usage" as const, usage })),
  ];
  return items.sort((a, b) => b.date.localeCompare(a.date));
}
