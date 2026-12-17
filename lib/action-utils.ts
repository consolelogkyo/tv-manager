import "server-only";

import type {
  ActionResult,
  CashEntry,
  CreditBatch,
  CreditUsage,
  Customer,
  Expense,
  FinanceAccount,
  Panel,
  PanelInvoice,
  PanelOption,
  Sale,
} from "@/lib/types";
import { CASH_CATEGORIES, CHARGE_TYPES, EXPENSE_CATEGORIES, USAGE_KINDS } from "@/lib/types";
import type { createClient } from "@/utils/supabase/server";

/** Utilitários das Server Actions: normalização de linhas, logs sem dados sensíveis, erros genéricos. */

export type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export const GENERIC_ERROR = "Não foi possível concluir a operação. Tente novamente.";

type DbError = { code?: string; message?: string };

export function logDbError(scope: string, error: DbError) {
  console.error(`[${scope}]`, { code: error.code, message: error.message });
}

export const isForeignKeyViolation = (error: DbError) => error.code === "23503";
export const isUniqueViolation = (error: DbError) => error.code === "23505";

/**
 * Erros levantados de propósito pelas funções do banco (raise exception com
 * mensagem em português) podem ser mostrados; o resto vira mensagem genérica.
 */
export function rpcErrorMessage(error: DbError): string {
  if (error.message === "CONCURRENT_UPDATE") return "Este cliente acabou de ser alterado por outra pessoa. A lista foi atualizada.";
  if (error.code === "42501") return "Você não tem permissão para esta ação.";
  if (error.code === "P0001" && error.message && error.message.length < 160) return error.message;
  if (isForeignKeyViolation(error)) return "Este registro está vinculado a outros lançamentos.";
  return GENERIC_ERROR;
}

export function invalidForm(error: { flatten: () => { fieldErrors: Record<string, string[] | undefined> } }): ActionResult {
  return { ok: false, error: "Verifique os campos destacados.", fieldErrors: error.flatten().fieldErrors };
}

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : num(v));
const str = (v: unknown) => (typeof v === "string" ? v : String(v ?? ""));
const strOrNull = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

type Row = Record<string, unknown>;

/* ----------------------------------------------------------------- linhas --- */

export const PANEL_COLUMNS =
  "id, name, billing_model, credit_cost, screens_per_credit, cutoff_day, payment_day, due_day, low_stock_alert, is_active, notes, created_at, updated_at";

export function normalizePanel(row: Row): Panel {
  return {
    id: str(row.id),
    name: str(row.name),
    billing_model: row.billing_model === "postpaid" ? "postpaid" : "prepaid",
    credit_cost: num(row.credit_cost),
    screens_per_credit: Math.max(1, num(row.screens_per_credit) || 1),
    cutoff_day: numOrNull(row.cutoff_day),
    payment_day: numOrNull(row.payment_day),
    due_day: numOrNull(row.due_day),
    low_stock_alert: num(row.low_stock_alert),
    is_active: row.is_active !== false,
    notes: strOrNull(row.notes),
    created_at: str(row.created_at),
    updated_at: str(row.updated_at),
  };
}

export function toPanelOption(p: Panel): PanelOption {
  return {
    id: p.id,
    name: p.name,
    credit_cost: p.credit_cost,
    is_active: p.is_active,
    billing_model: p.billing_model,
    screens_per_credit: p.screens_per_credit,
  };
}

export const BATCH_COLUMNS = "id, panel_id, label, unit_cost, quantity_total, purchased_at, is_active, notes, created_at";

export function normalizeBatch(row: Row): CreditBatch {
  return {
    id: str(row.id),
    panel_id: str(row.panel_id),
    label: str(row.label),
    unit_cost: num(row.unit_cost),
    quantity_total: Math.trunc(num(row.quantity_total)),
    purchased_at: str(row.purchased_at),
    is_active: row.is_active !== false,
    notes: strOrNull(row.notes),
    created_at: str(row.created_at),
  };
}

export const INVOICE_COLUMNS =
  "id, panel_id, cycle_start, cycle_end, payment_date, due_date, unit_price, amount_override, paid_amount, paid_at, paid_account_id, notes";

export function normalizeInvoice(row: Row): PanelInvoice {
  return {
    id: str(row.id),
    panel_id: str(row.panel_id),
    cycle_start: str(row.cycle_start),
    cycle_end: str(row.cycle_end),
    payment_date: str(row.payment_date),
    due_date: strOrNull(row.due_date),
    unit_price: num(row.unit_price),
    amount_override: numOrNull(row.amount_override),
    paid_amount: numOrNull(row.paid_amount),
    paid_at: strOrNull(row.paid_at),
    paid_account_id: strOrNull(row.paid_account_id),
    notes: strOrNull(row.notes),
  };
}

export const USAGE_COLUMNS =
  "id, panel_id, customer_id, customer_name, kind, credits, screens, panel_months, used_at, panel_expires_at, batch_id, invoice_id, unit_cost, sale_id, notes, created_at";

export function normalizeUsage(row: Row): CreditUsage {
  return {
    id: str(row.id),
    panel_id: str(row.panel_id),
    customer_id: strOrNull(row.customer_id),
    customer_name: strOrNull(row.customer_name),
    kind: pick(row.kind, USAGE_KINDS, "other"),
    credits: Math.trunc(num(row.credits)),
    screens: Math.max(1, num(row.screens) || 1),
    panel_months: Math.max(1, num(row.panel_months) || 1),
    used_at: str(row.used_at),
    panel_expires_at: strOrNull(row.panel_expires_at),
    batch_id: strOrNull(row.batch_id),
    invoice_id: strOrNull(row.invoice_id),
    unit_cost: numOrNull(row.unit_cost),
    sale_id: strOrNull(row.sale_id),
    notes: strOrNull(row.notes),
    created_at: str(row.created_at),
  };
}

export const SALE_COLUMNS =
  "id, customer_id, customer_name, kind, charge_type, paid_at, service_start, service_end, months, screens, gross_amount, commission_amount, is_reseller, account_id, notes, created_at";

export function normalizeSale(row: Row): Sale {
  return {
    id: str(row.id),
    customer_id: strOrNull(row.customer_id),
    customer_name: str(row.customer_name),
    kind: row.kind === "new" ? "new" : "renewal",
    charge_type: pick(row.charge_type, CHARGE_TYPES, "paid"),
    paid_at: str(row.paid_at),
    service_start: str(row.service_start),
    service_end: str(row.service_end),
    months: Math.max(1, num(row.months) || 1),
    screens: Math.max(1, num(row.screens) || 1),
    gross_amount: num(row.gross_amount),
    commission_amount: num(row.commission_amount),
    is_reseller: row.is_reseller === true,
    account_id: strOrNull(row.account_id),
    notes: strOrNull(row.notes),
    created_at: str(row.created_at),
  };
}

export const CASH_COLUMNS =
  "id, account_id, entry_date, amount, category, description, partner_account_id, sale_id, batch_id, invoice_id, expense_id, transfer_group, created_at";

export function normalizeCash(row: Row): CashEntry {
  return {
    id: str(row.id),
    account_id: str(row.account_id),
    entry_date: str(row.entry_date),
    amount: num(row.amount),
    category: pick(row.category, CASH_CATEGORIES, "other"),
    description: str(row.description),
    partner_account_id: strOrNull(row.partner_account_id),
    sale_id: strOrNull(row.sale_id),
    batch_id: strOrNull(row.batch_id),
    invoice_id: strOrNull(row.invoice_id),
    expense_id: strOrNull(row.expense_id),
    transfer_group: strOrNull(row.transfer_group),
    created_at: str(row.created_at),
  };
}

export const EXPENSE_COLUMNS =
  "id, title, category, amount, reference_month, expense_date, customer_id, panel_id, account_id, notes, created_at";

export function normalizeExpense(row: Row): Expense {
  return {
    id: str(row.id),
    title: str(row.title),
    category: pick(row.category, EXPENSE_CATEGORIES, "other"),
    amount: num(row.amount),
    reference_month: str(row.reference_month),
    expense_date: str(row.expense_date),
    customer_id: strOrNull(row.customer_id),
    panel_id: strOrNull(row.panel_id),
    account_id: strOrNull(row.account_id),
    notes: strOrNull(row.notes),
    created_at: str(row.created_at),
  };
}

export const ACCOUNT_COLUMNS = "id, name, kind, is_active, sort_order";

export function normalizeAccount(row: Row): FinanceAccount {
  return {
    id: str(row.id),
    name: str(row.name),
    kind: row.kind === "partner" ? "partner" : "bank",
    is_active: row.is_active !== false,
    sort_order: num(row.sort_order),
  };
}

/* ---------------------------------------------------------------- clientes --- */

const CUSTOMER_BASE =
  "id, name, phone, mac_address, app_name, plan_value, plan_months, screens, expires_at, notes, created_by, created_at, updated_at, owner_id, is_reseller, canceled_at";

/** Colunas exclusivas dos sócios nem são selecionadas para o revendedor. */
export const CUSTOMER_COLUMNS = {
  admin: `${CUSTOMER_BASE}, payment_date, panel_id, is_internal, panel_expires_at`,
  reseller: CUSTOMER_BASE,
} as const;

export function normalizeCustomer(row: Row, isAdmin: boolean): Customer {
  return {
    id: str(row.id),
    name: str(row.name),
    phone: strOrNull(row.phone),
    mac_address: str(row.mac_address),
    app_name: strOrNull(row.app_name),
    plan_value: num(row.plan_value),
    plan_months: Math.max(1, num(row.plan_months) || 1),
    screens: Math.max(1, num(row.screens) || 1),
    expires_at: str(row.expires_at),
    panel_expires_at: isAdmin ? strOrNull(row.panel_expires_at) : null,
    notes: strOrNull(row.notes),
    created_by: strOrNull(row.created_by),
    created_at: str(row.created_at),
    updated_at: str(row.updated_at),
    owner_id: strOrNull(row.owner_id),
    is_reseller: row.is_reseller === true,
    payment_date: isAdmin ? strOrNull(row.payment_date) : null,
    panel_id: isAdmin ? strOrNull(row.panel_id) : null,
    canceled_at: strOrNull(row.canceled_at),
    is_internal: isAdmin && row.is_internal === true,
  };
}
