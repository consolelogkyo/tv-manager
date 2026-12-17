import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ACCOUNT_COLUMNS,
  BATCH_COLUMNS,
  CASH_COLUMNS,
  CUSTOMER_COLUMNS,
  EXPENSE_COLUMNS,
  INVOICE_COLUMNS,
  PANEL_COLUMNS,
  SALE_COLUMNS,
  USAGE_COLUMNS,
  logDbError,
  normalizeAccount,
  normalizeBatch,
  normalizeCash,
  normalizeCustomer,
  normalizeExpense,
  normalizeInvoice,
  normalizePanel,
  normalizeSale,
  normalizeUsage,
} from "@/lib/action-utils";
import { fetchAllRows } from "@/lib/auth";
import type { LedgerData } from "@/lib/types";

/**
 * Lê todo o livro (painéis, lotes, faturas, consumos, vendas, caixa, despesas,
 * contas e clientes) com o cliente Supabase recebido.
 *
 * Usado pelas telas (sessão do sócio, RLS de admin) e pelo cron do bot
 * (service role). Quem chama é responsável por checar o cargo antes.
 */
export async function loadLedgerData(supabase: SupabaseClient): Promise<LedgerData> {
  const all = (table: string, columns: string, order: string) =>
    fetchAllRows((from, to) => supabase.from(table).select(columns).order(order, { ascending: true }).order("id").range(from, to));

  const [panels, batches, invoices, usages, sales, cash, expenses, accounts, customers] = await Promise.all([
    all("panels", PANEL_COLUMNS, "name"),
    all("panel_credit_batches", BATCH_COLUMNS, "purchased_at"),
    all("panel_invoices", INVOICE_COLUMNS, "cycle_end"),
    all("credit_usages", USAGE_COLUMNS, "used_at"),
    all("sales", SALE_COLUMNS, "paid_at"),
    all("cash_entries", CASH_COLUMNS, "entry_date"),
    all("expenses", EXPENSE_COLUMNS, "expense_date"),
    all("finance_accounts", ACCOUNT_COLUMNS, "sort_order"),
    all("customers", CUSTOMER_COLUMNS.admin, "name"),
  ]);
  const results = { panels, batches, invoices, usages, sales, cash, expenses, accounts, customers };
  for (const [scope, res] of Object.entries(results)) {
    if (res.error) {
      logDbError(`finance:get-${scope}`, res.error);
      throw new Error("Falha ao carregar os dados financeiros.");
    }
  }
  return {
    panels: panels.data.map(normalizePanel),
    batches: batches.data.map(normalizeBatch),
    invoices: invoices.data.map(normalizeInvoice),
    usages: usages.data.map(normalizeUsage),
    sales: sales.data.map(normalizeSale),
    cash: cash.data.map(normalizeCash),
    expenses: expenses.data.map(normalizeExpense),
    accounts: accounts.data.map(normalizeAccount),
    customers: customers.data.map((r) => normalizeCustomer(r, true)),
  };
}
