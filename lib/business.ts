import type { Customer, UserRole } from "@/lib/types";

/** Regras de negócio fixas — fonte única para telas, cálculos e validações. */

/** Comissão do revendedor por mês de serviço (R$). Mesma regra usada no banco. */
export const RESELLER_COMMISSION = 10;

/** Valor padrão sugerido quando o revendedor cadastra um cliente (R$). */
export const RESELLER_DEFAULT_PLAN_VALUE = 35;

export const MAX_PLAN_VALUE = 100_000;

/** Número de sócios que dividem o lucro. */
export const PARTNERS_COUNT = 2;

/** Dias de tolerância após o vencimento antes de o cliente contar como perdido. */
export const CHURN_GRACE_DAYS = 7;

/** Janela de alerta para "renovar no painel" e faturas a pagar. */
export const ALERT_WINDOW_DAYS = 3;

export const round2 = (n: number) => Math.round(n * 100) / 100;

/* ------------------------------------------------ Planos de Renovação --- */

export const RENEW_MONTH_OPTIONS = [1, 2, 3, 6, 12] as const;
export type RenewMonths = (typeof RENEW_MONTH_OPTIONS)[number];

export const RENEW_SCREEN_OPTIONS = [1, 2, 3] as const;
export type RenewScreens = (typeof RENEW_SCREEN_OPTIONS)[number];

export const RENEW_PERIOD_META: Record<RenewMonths, { label: string; short: string }> = {
  1: { label: "Mensal", short: "1 mês" },
  2: { label: "Bimestral", short: "2 meses" },
  3: { label: "Trimestral", short: "3 meses" },
  6: { label: "Semestral", short: "6 meses" },
  12: { label: "Anual", short: "12 meses" },
};

export function isRenewMonths(value: number): value is RenewMonths {
  return (RENEW_MONTH_OPTIONS as readonly number[]).includes(value);
}

/** Tabela de preços sugeridos (R$) por período e telas — sempre editável. */
export const DEFAULT_RENEW_PRICES: Record<RenewMonths, Record<RenewScreens, number>> = {
  1: { 1: 30, 2: 50, 3: 60 },
  2: { 1: 60, 2: 100, 3: 120 },
  3: { 1: 80, 2: 140, 3: 150 },
  6: { 1: 160, 2: 280, 3: 300 },
  12: { 1: 320, 2: 560, 3: 600 },
};

export function getSuggestedRenewPrice(months: RenewMonths, screens: RenewScreens): number {
  return DEFAULT_RENEW_PRICES[months][screens];
}

/** Créditos necessários por mês para N telas num painel (ex.: Next = 3 telas por crédito). */
export function creditsPerMonth(screens: number, screensPerCredit: number): number {
  return Math.max(1, Math.ceil(Math.max(1, screens) / Math.max(1, screensPerCredit)));
}

/* --------------------------------------------------------- Clientes --- */

/** Família / uso próprio (inclui o legado de valor negativo). */
export function isInternalCustomer(customer: Pick<Customer, "plan_value" | "is_internal">): boolean {
  return customer.is_internal || customer.plan_value < 0;
}

/** Valor mensal líquido para a casa (MRR): plano ÷ meses − comissão mensal do revendedor. */
export function monthlyNetValue(customer: Pick<Customer, "plan_value" | "plan_months" | "is_internal" | "is_reseller">): number {
  if (isInternalCustomer(customer)) return 0;
  const monthly = customer.plan_value / Math.max(1, customer.plan_months);
  return round2(Math.max(0, monthly - (customer.is_reseller ? RESELLER_COMMISSION : 0)));
}

/** O que o usuário logado "ganha" por cliente ativo: revendedor → comissão; sócio → mensal líquido. */
export function monthlyContribution(
  customer: Pick<Customer, "plan_value" | "plan_months" | "is_internal" | "is_reseller">,
  role: UserRole,
): number {
  return role === "reseller" ? RESELLER_COMMISSION : monthlyNetValue(customer);
}
