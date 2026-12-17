/**
 * Cargo do usuário logado (coluna `public.admins.role`).
 * - `admin`: sócios — veem todos os clientes e o financeiro.
 * - `reseller`: revendedor — vê apenas os próprios clientes (RLS por `owner_id`).
 */
export type UserRole = "admin" | "reseller";

export const USER_ROLES = ["admin", "reseller"] as const satisfies readonly UserRole[];

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);
}

export type Customer = {
  id: string;
  name: string;
  phone: string | null;
  mac_address: string;
  app_name: string | null;
  /** Valor cobrado por ciclo (ex.: R$ 150 no trimestral). Mensal = plan_value / plan_months. */
  plan_value: number;
  /** Duração do plano que o cliente paga, em meses (1, 2, 3, 6, 12). */
  plan_months: number;
  screens: number;
  /** YYYY-MM-DD — até quando o cliente PAGOU. */
  expires_at: string;
  /** YYYY-MM-DD — até quando o acesso está ativo NO PAINEL (exclusivo admin). */
  panel_expires_at: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  owner_id: string | null;
  is_reseller: boolean;
  payment_date: string | null;
  panel_id: string | null;
  canceled_at: string | null;
  /** Família / uso próprio: consome crédito, não gera receita. */
  is_internal: boolean;
};

export type ActionResult<T = undefined> =
  | { ok: true; message: string; data?: T }
  | { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> };

/* --------------------------------------------------------------- Painéis --- */

export const BILLING_MODELS = ["prepaid", "postpaid"] as const;
export type BillingModel = (typeof BILLING_MODELS)[number];

export type Panel = {
  id: string;
  name: string;
  billing_model: BillingModel;
  /** Preço de referência de 1 crédito (pré: custo sem lote · pós: preço padrão de novos ciclos). */
  credit_cost: number;
  screens_per_credit: number;
  cutoff_day: number | null;
  payment_day: number | null;
  due_day: number | null;
  low_stock_alert: number;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type PanelOption = Pick<Panel, "id" | "name" | "credit_cost" | "is_active" | "billing_model" | "screens_per_credit">;

export type CreditBatch = {
  id: string;
  panel_id: string;
  label: string;
  unit_cost: number;
  quantity_total: number;
  purchased_at: string;
  is_active: boolean;
  notes: string | null;
  created_at: string;
};

export type PanelInvoice = {
  id: string;
  panel_id: string;
  cycle_start: string;
  cycle_end: string;
  payment_date: string;
  due_date: string | null;
  unit_price: number;
  amount_override: number | null;
  paid_amount: number | null;
  paid_at: string | null;
  paid_account_id: string | null;
  notes: string | null;
};

export const USAGE_KINDS = ["activation", "renewal", "panel_renewal", "migration", "test", "adjustment", "other"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

export type CreditUsage = {
  id: string;
  panel_id: string;
  customer_id: string | null;
  customer_name: string | null;
  kind: UsageKind;
  credits: number;
  screens: number;
  panel_months: number;
  used_at: string;
  panel_expires_at: string | null;
  batch_id: string | null;
  invoice_id: string | null;
  /** Custo unitário gravado (pré-pago). `null` no pós-pago = preço da fatura. */
  unit_cost: number | null;
  sale_id: string | null;
  notes: string | null;
  created_at: string;
};

export const CHARGE_TYPES = ["paid", "family", "courtesy"] as const;
export type ChargeType = (typeof CHARGE_TYPES)[number];

export type Sale = {
  id: string;
  customer_id: string | null;
  customer_name: string;
  kind: "new" | "renewal";
  charge_type: ChargeType;
  paid_at: string;
  service_start: string;
  service_end: string;
  months: number;
  screens: number;
  gross_amount: number;
  commission_amount: number;
  is_reseller: boolean;
  account_id: string | null;
  notes: string | null;
  created_at: string;
};

export type FinanceAccount = {
  id: string;
  name: string;
  kind: "bank" | "partner";
  is_active: boolean;
  sort_order: number;
};

export const CASH_CATEGORIES = [
  "sale",
  "credit_purchase",
  "panel_invoice",
  "expense",
  "interest",
  "partner_contribution",
  "partner_reimbursement",
  "partner_withdrawal",
  "adjustment",
  "other",
] as const;
export type CashCategory = (typeof CASH_CATEGORIES)[number];

/** Categorias que podem ser lançadas à mão no caixa (as demais nascem de vendas, lotes, faturas, despesas). */
export const MANUAL_CASH_CATEGORIES = ["interest", "adjustment", "other"] as const;

export type CashEntry = {
  id: string;
  account_id: string;
  entry_date: string;
  amount: number;
  category: CashCategory;
  description: string;
  partner_account_id: string | null;
  sale_id: string | null;
  batch_id: string | null;
  invoice_id: string | null;
  expense_id: string | null;
  transfer_group: string | null;
  created_at: string;
};

export const EXPENSE_CATEGORIES = [
  "whatsapp_chip",
  "app_license",
  "marketing",
  "infrastructure",
  "internal_use",
  "panel_migration",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export type Expense = {
  id: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  reference_month: string;
  expense_date: string;
  customer_id: string | null;
  panel_id: string | null;
  account_id: string | null;
  notes: string | null;
  created_at: string;
};

/** Tudo que o financeiro precisa, carregado de uma vez (volumes pequenos). */
export type LedgerData = {
  panels: Panel[];
  batches: CreditBatch[];
  invoices: PanelInvoice[];
  usages: CreditUsage[];
  sales: Sale[];
  cash: CashEntry[];
  expenses: Expense[];
  accounts: FinanceAccount[];
  customers: Customer[];
};

/* ------------------------------------------------------ Catálogo de Apps --- */

/** 1 = 1ª opção (alta) · 2 = reserva (média) · 3 = fim da fila (baixa) */
export type TvAppPriority = 1 | 2 | 3;

export type TvApp = {
  id: string;
  tv_brand: string;
  app_name: string;
  priority: TvAppPriority;
  is_favorite: boolean;
  license_info: string | null;
  activation_url: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type AppSuggestion = {
  name: string;
  isFavorite: boolean;
  bestPriority: TvAppPriority;
  brands: string[];
};

export type PriorityDirection = "up" | "down";
