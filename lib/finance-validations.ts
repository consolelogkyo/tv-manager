import { z } from "zod";
import { parseCurrency } from "@/lib/format";
import { MONTH_REGEX } from "@/lib/month";
import { BILLING_MODELS, EXPENSE_CATEGORIES, MANUAL_CASH_CATEGORIES, USAGE_KINDS } from "@/lib/types";
import {
  chargeTypeSchema,
  consumeSchema,
  dateSchema,
  moneyInputSchema,
  monthsSchema,
  optionalDateSchema,
  optionalUuidSchema,
  screensSchema,
} from "@/lib/validations";

/** Schemas do financeiro. Formulários usam strings; as actions revalidam e convertem. */

export const uuidSchema = z.string().uuid("ID inválido");

export const monthSchema = z.string().regex(MONTH_REGEX, "Mês inválido (use AAAA-MM)");

const notesSchema = z.string().trim().max(500, "Máximo de 500 caracteres");
const dayField = z
  .string()
  .trim()
  .refine((v) => v === "" || (/^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 28), "Dia entre 1 e 28");
const toDay = (v: string) => (v === "" ? null : Number(v));

/* --------------------------------------------------------------- Painéis --- */

export const panelFormSchema = z
  .object({
    name: z.string().trim().min(2, "Informe o nome do painel").max(60, "Máximo de 60 caracteres"),
    billing_model: z.enum(BILLING_MODELS),
    credit_cost: moneyInputSchema("Preço entre R$ 0,00 e R$ 1.000,00", 1000),
    screens_per_credit: z.number().int().min(1, "Mínimo 1").max(10, "Máximo 10"),
    cutoff_day: dayField,
    payment_day: dayField,
    due_day: dayField,
    low_stock_alert: z.number().int().min(0).max(1000),
    is_active: z.boolean(),
    notes: notesSchema,
  })
  .superRefine((v, ctx) => {
    if (v.billing_model === "postpaid") {
      if (!v.cutoff_day) ctx.addIssue({ code: "custom", path: ["cutoff_day"], message: "Informe o dia do corte" });
      if (!v.payment_day) ctx.addIssue({ code: "custom", path: ["payment_day"], message: "Informe o dia do pagamento" });
    }
  });
export type PanelFormValues = z.infer<typeof panelFormSchema>;

export function toPanelRow(v: PanelFormValues) {
  const postpaid = v.billing_model === "postpaid";
  return {
    name: v.name.replace(/\s+/g, " "),
    billing_model: v.billing_model,
    credit_cost: parseCurrency(v.credit_cost),
    screens_per_credit: v.screens_per_credit,
    cutoff_day: postpaid ? toDay(v.cutoff_day) : null,
    payment_day: postpaid ? toDay(v.payment_day) : null,
    due_day: postpaid ? toDay(v.due_day) : null,
    low_stock_alert: v.low_stock_alert,
    is_active: v.is_active,
    notes: v.notes || null,
  };
}

/* ------------------------------------------------------------------ Lotes --- */

export const batchFormSchema = z.object({
  panel_id: uuidSchema,
  label: z.string().trim().min(2, "Dê um nome ao lote").max(80, "Máximo de 80 caracteres"),
  unit_cost: moneyInputSchema("Custo entre R$ 0,00 e R$ 1.000,00", 1000),
  quantity_total: z.number().int().min(1, "Mínimo 1 crédito").max(10000, "Máximo 10.000"),
  purchased_at: dateSchema("Data da compra inválida"),
  account_id: optionalUuidSchema,
  is_active: z.boolean(),
  notes: notesSchema,
});
export type BatchFormValues = z.infer<typeof batchFormSchema>;

/* --------------------------------------------------------------- Faturas --- */

export const invoiceFormSchema = z.object({
  id: uuidSchema,
  unit_price: moneyInputSchema("Preço inválido", 1000),
  amount_override: z.string().trim(),
  payment_date: dateSchema("Data de pagamento inválida"),
  due_date: optionalDateSchema,
  cycle_start: dateSchema("Início do ciclo inválido"),
  paid: z.boolean(),
  paid_amount: z.string().trim(),
  paid_at: optionalDateSchema,
  paid_account_id: optionalUuidSchema,
  notes: notesSchema,
});
export type InvoiceFormValues = z.infer<typeof invoiceFormSchema>;

/* -------------------------------------------------- Lançamentos (vendas) --- */

/** Venda avulsa/retroativa (com ou sem consumo de crédito). */
export const saleFormSchema = z.object({
  replace_id: optionalUuidSchema,
  customer_id: optionalUuidSchema,
  customer_name: z.string().trim().max(120),
  kind: z.enum(["new", "renewal"]),
  charge_type: chargeTypeSchema,
  paid_at: dateSchema("Data do pagamento inválida"),
  months: monthsSchema,
  screens: screensSchema,
  gross_amount: moneyInputSchema(),
  commission_amount: z.string().trim(),
  account_id: optionalUuidSchema,
  service_end: optionalDateSchema,
  notes: notesSchema,
  consume: consumeSchema,
});
export type SaleFormValues = z.infer<typeof saleFormSchema>;

/* --------------------------------------------------- Consumo de crédito --- */

export const usageFormSchema = z.object({
  replace_id: optionalUuidSchema,
  sale_id: optionalUuidSchema,
  panel_id: uuidSchema,
  customer_id: optionalUuidSchema,
  customer_name: z.string().trim().max(120),
  kind: z.enum(USAGE_KINDS),
  credits: z.number().int().min(-1000).max(1000).refine((v) => v !== 0, "Informe a quantidade de créditos"),
  screens: screensSchema,
  panel_months: z.number().int().min(1).max(24),
  used_at: dateSchema("Data inválida"),
  panel_expires_at: optionalDateSchema,
  batch_id: optionalUuidSchema,
  unit_cost: z.string().trim(),
  move_customer: z.boolean(),
  notes: notesSchema,
});
export type UsageFormValues = z.infer<typeof usageFormSchema>;

/* ------------------------------------------------------------- Despesas --- */

export const expenseFormSchema = z.object({
  title: z.string().trim().min(2, "Descreva a despesa").max(120, "Máximo de 120 caracteres"),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: moneyInputSchema("Valor inválido").refine((v) => parseCurrency(v) > 0, "O valor deve ser maior que zero"),
  expense_date: dateSchema("Data inválida"),
  reference_month: monthSchema,
  account_id: optionalUuidSchema,
  panel_id: optionalUuidSchema,
  customer_id: optionalUuidSchema,
  notes: notesSchema,
});
export type ExpenseFormValues = z.infer<typeof expenseFormSchema>;

/* ---------------------------------------------------------------- Caixa --- */

export const cashEntryFormSchema = z.object({
  account_id: uuidSchema,
  entry_date: dateSchema("Data inválida"),
  direction: z.enum(["in", "out"]),
  amount: moneyInputSchema("Valor inválido").refine((v) => parseCurrency(v) > 0, "O valor deve ser maior que zero"),
  category: z.enum(MANUAL_CASH_CATEGORIES),
  description: z.string().trim().min(2, "Descreva o lançamento").max(200),
});
export type CashEntryFormValues = z.infer<typeof cashEntryFormSchema>;

export const partnerMovementSchema = z.object({
  kind: z.enum(["reimbursement", "withdrawal", "contribution"]),
  partner_account_id: uuidSchema,
  amount: moneyInputSchema("Valor inválido").refine((v) => parseCurrency(v) > 0, "O valor deve ser maior que zero"),
  entry_date: dateSchema("Data inválida"),
});
export type PartnerMovementValues = z.infer<typeof partnerMovementSchema>;

export const accountRenameSchema = z.object({
  id: uuidSchema,
  name: z.string().trim().min(1, "Informe o nome").max(60),
});
