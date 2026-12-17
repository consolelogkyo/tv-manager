"use server";

import { revalidatePath } from "next/cache";
import {
  ACCOUNT_COLUMNS,
  BATCH_COLUMNS,
  CASH_COLUMNS,
  CUSTOMER_COLUMNS,
  EXPENSE_COLUMNS,
  GENERIC_ERROR,
  INVOICE_COLUMNS,
  PANEL_COLUMNS,
  SALE_COLUMNS,
  USAGE_COLUMNS,
  invalidForm,
  isForeignKeyViolation,
  isUniqueViolation,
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
  rpcErrorMessage,
} from "@/lib/action-utils";
import { fetchAllRows, requireAdminOrRedirect } from "@/lib/auth";
import { getTodayISO } from "@/lib/date";
import {
  accountRenameSchema,
  batchFormSchema,
  cashEntryFormSchema,
  expenseFormSchema,
  invoiceFormSchema,
  panelFormSchema,
  partnerMovementSchema,
  saleFormSchema,
  toPanelRow,
  usageFormSchema,
  uuidSchema,
  type BatchFormValues,
  type CashEntryFormValues,
  type ExpenseFormValues,
  type InvoiceFormValues,
  type PanelFormValues,
  type PartnerMovementValues,
  type SaleFormValues,
  type UsageFormValues,
} from "@/lib/finance-validations";
import { formatCurrency, parseCurrency, plural } from "@/lib/format";
import type { ActionResult, LedgerData } from "@/lib/types";
import { toConsumePayload } from "@/lib/validations";

/**
 * Financeiro e créditos — exclusivo dos sócios. Cada action valida sessão e
 * cargo no servidor; RLS (admin) e as funções do banco são a 2ª barreira.
 */

function revalidateAll() {
  for (const path of ["/", "/clientes", "/financeiro", "/creditos"]) revalidatePath(path);
}

const ok = (message: string): ActionResult => ({ ok: true, message });

/* ------------------------------------------------------------------ READ --- */

export async function getLedgerData(): Promise<LedgerData> {
  const { supabase } = await requireAdminOrRedirect();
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

/* ---------------------------------------------------------------- Painéis --- */

export async function savePanel(id: string | null, values: PanelFormValues): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = panelFormSchema.safeParse(values);
  if (!parsed.success) return invalidForm(parsed.error);
  if (id && !uuidSchema.safeParse(id).success) return { ok: false, error: "Painel inválido." };
  const row = toPanelRow(parsed.data);

  const { error } = id ? await supabase.from("panels").update(row).eq("id", id) : await supabase.from("panels").insert(row);
  if (error) {
    logDbError("panels:save", error);
    if (isUniqueViolation(error)) return { ok: false, error: "Já existe um painel com esse nome.", fieldErrors: { name: ["Nome em uso"] } };
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateAll();
  return ok(id ? "Painel atualizado." : `Painel ${row.name} criado.`);
}

export async function deletePanel(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  if (!uuidSchema.safeParse(id).success) return { ok: false, error: "Painel inválido." };
  const { error } = await supabase.from("panels").delete().eq("id", id);
  if (error) {
    logDbError("panels:delete", error);
    return {
      ok: false,
      error: isForeignKeyViolation(error) ? "Este painel tem histórico (créditos/faturas). Desative-o em vez de excluir." : GENERIC_ERROR,
    };
  }
  revalidateAll();
  return ok("Painel excluído.");
}

/* ------------------------------------------------------------------ Lotes --- */

export async function saveBatch(id: string | null, values: BatchFormValues): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = batchFormSchema.safeParse(values);
  if (!parsed.success) return invalidForm(parsed.error);
  const v = parsed.data;
  const { error } = await supabase.rpc("tvm_save_batch", {
    p: {
      id: id || null,
      panel_id: v.panel_id,
      label: v.label,
      unit_cost: parseCurrency(v.unit_cost),
      quantity_total: v.quantity_total,
      purchased_at: v.purchased_at,
      account_id: v.account_id || null,
      is_active: v.is_active,
      notes: v.notes,
    },
  });
  if (error) {
    logDbError("batches:save", error);
    return { ok: false, error: rpcErrorMessage(error) };
  }
  revalidateAll();
  const total = parseCurrency(v.unit_cost) * v.quantity_total;
  return ok(`Lote salvo: ${v.quantity_total} créditos · ${formatCurrency(total)} saiu do caixa.`);
}

export async function deleteBatch(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  if (!uuidSchema.safeParse(id).success) return { ok: false, error: "Lote inválido." };
  const { error } = await supabase.from("panel_credit_batches").delete().eq("id", id);
  if (error) {
    logDbError("batches:delete", error);
    return { ok: false, error: isForeignKeyViolation(error) ? "Este lote já tem créditos consumidos. Arquive em vez de excluir." : GENERIC_ERROR };
  }
  revalidateAll();
  return ok("Lote excluído (e a saída de caixa dele).");
}

/* ---------------------------------------------------------------- Faturas --- */

export async function saveInvoice(values: InvoiceFormValues): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = invoiceFormSchema.safeParse(values);
  if (!parsed.success) return invalidForm(parsed.error);
  const v = parsed.data;
  if (v.paid && (!v.paid_at || v.paid_amount === "")) {
    return { ok: false, error: "Informe a data e o valor pago.", fieldErrors: { paid_amount: ["Obrigatório"] } };
  }
  const { error } = await supabase.rpc("tvm_save_invoice", {
    p: {
      id: v.id,
      unit_price: parseCurrency(v.unit_price),
      amount_override: v.amount_override === "" ? null : parseCurrency(v.amount_override),
      payment_date: v.payment_date,
      due_date: v.due_date || null,
      cycle_start: v.cycle_start,
      paid_amount: v.paid ? parseCurrency(v.paid_amount) : null,
      paid_at: v.paid ? v.paid_at : null,
      paid_account_id: v.paid ? v.paid_account_id || null : null,
      notes: v.notes,
    },
  });
  if (error) {
    logDbError("invoices:save", error);
    return { ok: false, error: rpcErrorMessage(error) };
  }
  revalidateAll();
  return ok(v.paid ? `Fatura paga: ${formatCurrency(parseCurrency(v.paid_amount))} saiu do caixa.` : "Fatura atualizada.");
}

/** Abre o ciclo atual de um painel pós-pago (para ajustar o preço antes de lançar). */
export async function openCurrentInvoice(panelId: string): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  if (!uuidSchema.safeParse(panelId).success) return { ok: false, error: "Painel inválido." };
  const { error } = await supabase.rpc("tvm_open_invoice", { p_panel: panelId, p_date: getTodayISO() });
  if (error) {
    logDbError("invoices:open", error);
    return { ok: false, error: rpcErrorMessage(error) };
  }
  revalidateAll();
  return ok("Ciclo atual aberto.");
}

/* ------------------------------------------------------- Vendas (avulsas) --- */

export async function saveSale(values: SaleFormValues): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = saleFormSchema.safeParse(values);
  if (!parsed.success) return invalidForm(parsed.error);
  const v = parsed.data;
  if (!v.customer_id && !v.customer_name) {
    return { ok: false, error: "Escolha o cliente ou informe o nome.", fieldErrors: { customer_name: ["Obrigatório"] } };
  }
  const { error } = await supabase.rpc("tvm_record_sale", {
    p: {
      replace_id: v.replace_id || null,
      customer_id: v.customer_id || null,
      customer_name: v.customer_name || null,
      kind: v.kind,
      charge_type: v.charge_type,
      paid_at: v.paid_at,
      months: v.months,
      screens: v.screens,
      gross_amount: v.charge_type === "paid" ? parseCurrency(v.gross_amount) : 0,
      commission_amount: v.commission_amount === "" ? null : parseCurrency(v.commission_amount),
      account_id: v.account_id || null,
      service_end: v.service_end || null,
      notes: v.notes,
      consume: v.replace_id ? null : toConsumePayload(v.consume, v.paid_at),
    },
  });
  if (error) {
    logDbError("sales:save", error);
    return { ok: false, error: rpcErrorMessage(error) };
  }
  revalidateAll();
  return ok(v.replace_id ? "Lançamento atualizado." : "Pagamento lançado.");
}

export async function deleteSale(id: string, withUsages: boolean): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  if (!uuidSchema.safeParse(id).success) return { ok: false, error: "Lançamento inválido." };
  if (withUsages) {
    const { error: uErr } = await supabase.from("credit_usages").delete().eq("sale_id", id);
    if (uErr) {
      logDbError("sales:delete-usages", uErr);
      return { ok: false, error: GENERIC_ERROR };
    }
  }
  const { error } = await supabase.from("sales").delete().eq("id", id);
  if (error) {
    logDbError("sales:delete", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateAll();
  return ok(withUsages ? "Pagamento e créditos excluídos." : "Pagamento excluído.");
}

/* ------------------------------------------------------ Consumo de crédito --- */

export async function saveUsage(values: UsageFormValues): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = usageFormSchema.safeParse(values);
  if (!parsed.success) return invalidForm(parsed.error);
  const v = parsed.data;
  if (v.credits < 0 && v.kind !== "adjustment") {
    return { ok: false, error: "Créditos negativos só em ajuste de estoque.", fieldErrors: { credits: ["Inválido"] } };
  }
  const { error } = await supabase.rpc("tvm_record_credit_usage", {
    p: {
      replace_id: v.replace_id || null,
      sale_id: v.sale_id || null,
      panel_id: v.panel_id,
      customer_id: v.customer_id || null,
      customer_name: v.customer_name || null,
      kind: v.kind,
      credits: v.credits,
      screens: v.screens,
      panel_months: v.panel_months,
      used_at: v.used_at,
      panel_expires_at: v.panel_expires_at || null,
      batch_id: v.batch_id || null,
      unit_cost: v.unit_cost === "" ? null : parseCurrency(v.unit_cost),
      move_customer: v.move_customer,
      notes: v.notes,
    },
  });
  if (error) {
    logDbError("usages:save", error);
    return { ok: false, error: rpcErrorMessage(error) };
  }
  revalidateAll();
  const n = Math.abs(v.credits);
  return ok(v.credits < 0 ? `${plural(n, "crédito devolvido", "créditos devolvidos")} ao estoque.` : `${plural(n, "crédito registrado", "créditos registrados")}.`);
}

export async function deleteUsage(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  if (!uuidSchema.safeParse(id).success) return { ok: false, error: "Consumo inválido." };
  const { error } = await supabase.from("credit_usages").delete().eq("id", id);
  if (error) {
    logDbError("usages:delete", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateAll();
  return ok("Consumo excluído — o crédito voltou para o estoque/fatura.");
}

/* ---------------------------------------------------------------- Despesas --- */

export async function saveExpense(id: string | null, values: ExpenseFormValues): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = expenseFormSchema.safeParse(values);
  if (!parsed.success) return invalidForm(parsed.error);
  const v = parsed.data;
  const { error } = await supabase.rpc("tvm_save_expense", {
    p: {
      id: id || null,
      title: v.title,
      category: v.category,
      amount: parseCurrency(v.amount),
      reference_month: v.reference_month,
      expense_date: v.expense_date,
      account_id: v.account_id || null,
      panel_id: v.panel_id || null,
      customer_id: v.customer_id || null,
      notes: v.notes,
    },
  });
  if (error) {
    logDbError("expenses:save", error);
    return { ok: false, error: rpcErrorMessage(error) };
  }
  revalidateAll();
  return ok(`Despesa de ${formatCurrency(parseCurrency(v.amount))} lançada.`);
}

export async function deleteExpense(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  if (!uuidSchema.safeParse(id).success) return { ok: false, error: "Despesa inválida." };
  const { error } = await supabase.from("expenses").delete().eq("id", id);
  if (error) {
    logDbError("expenses:delete", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateAll();
  return ok("Despesa excluída.");
}

/* ------------------------------------------------------------------- Caixa --- */

export async function addCashEntry(values: CashEntryFormValues): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = cashEntryFormSchema.safeParse(values);
  if (!parsed.success) return invalidForm(parsed.error);
  const v = parsed.data;
  const amount = parseCurrency(v.amount) * (v.direction === "in" ? 1 : -1);
  const { error } = await supabase.from("cash_entries").insert({
    account_id: v.account_id,
    entry_date: v.entry_date,
    amount,
    category: v.category,
    description: v.description,
  });
  if (error) {
    logDbError("cash:add", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateAll();
  return ok("Lançamento registrado no caixa.");
}

/** Exclui um lançamento manual do caixa (ou o par de uma movimentação de sócio). */
export async function deleteCashEntry(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  if (!uuidSchema.safeParse(id).success) return { ok: false, error: "Lançamento inválido." };
  const { data, error: readErr } = await supabase
    .from("cash_entries")
    .select("id, sale_id, batch_id, invoice_id, expense_id, transfer_group")
    .eq("id", id)
    .maybeSingle();
  if (readErr || !data) return { ok: false, error: "Lançamento não encontrado." };
  if (data.sale_id || data.batch_id || data.invoice_id || data.expense_id) {
    return { ok: false, error: "Este lançamento nasce de um pagamento, lote, fatura ou despesa. Edite a origem." };
  }
  const query = data.transfer_group
    ? supabase.from("cash_entries").delete().eq("transfer_group", data.transfer_group)
    : supabase.from("cash_entries").delete().eq("id", id);
  const { error } = await query;
  if (error) {
    logDbError("cash:delete", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateAll();
  return ok("Lançamento excluído.");
}

export async function partnerMovement(values: PartnerMovementValues): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = partnerMovementSchema.safeParse(values);
  if (!parsed.success) return invalidForm(parsed.error);
  const v = parsed.data;
  const { error } = await supabase.rpc("tvm_partner_movement", {
    p: { kind: v.kind, partner_account_id: v.partner_account_id, amount: parseCurrency(v.amount), entry_date: v.entry_date },
  });
  if (error) {
    logDbError("cash:partner", error);
    return { ok: false, error: rpcErrorMessage(error) };
  }
  revalidateAll();
  const label = { reimbursement: "Devolução registrada", withdrawal: "Retirada registrada", contribution: "Aporte registrado" }[v.kind];
  return ok(`${label}: ${formatCurrency(parseCurrency(v.amount))}.`);
}

export async function renameAccount(id: string, name: string): Promise<ActionResult> {
  const { supabase } = await requireAdminOrRedirect();
  const parsed = accountRenameSchema.safeParse({ id, name });
  if (!parsed.success) return invalidForm(parsed.error);
  const { error } = await supabase.from("finance_accounts").update({ name: parsed.data.name }).eq("id", parsed.data.id);
  if (error) {
    logDbError("accounts:rename", error);
    return { ok: false, error: isUniqueViolation(error) ? "Já existe uma conta com esse nome." : GENERIC_ERROR };
  }
  revalidateAll();
  return ok("Nome atualizado.");
}
