import type { BillingModel, CashCategory, ChargeType, ExpenseCategory, UsageKind } from "@/lib/types";

export const BILLING_LABEL: Record<BillingModel, string> = { prepaid: "Pré-pago", postpaid: "Pós-pago" };

export const CHARGE_LABEL: Record<ChargeType, string> = { paid: "Pago", family: "Família", courtesy: "Cortesia" };

export const USAGE_KIND_LABEL: Record<UsageKind, string> = {
  activation: "Ativação",
  renewal: "Renovação",
  panel_renewal: "Renovação no painel",
  migration: "Troca de painel",
  test: "Teste",
  adjustment: "Ajuste de estoque",
  other: "Outro",
};

export const CASH_CATEGORY_LABEL: Record<CashCategory, string> = {
  sale: "Pagamentos de clientes",
  credit_purchase: "Compra de créditos",
  panel_invoice: "Fatura de painel",
  expense: "Despesas",
  interest: "Rendimento",
  partner_contribution: "Aporte de sócio",
  partner_reimbursement: "Devolução a sócio",
  partner_withdrawal: "Retirada de sócio",
  adjustment: "Ajuste",
  other: "Outro",
};

export const MANUAL_CASH_LABEL: Record<"interest" | "adjustment" | "other", string> = {
  interest: "Rendimento / juros",
  adjustment: "Ajuste de saldo",
  other: "Outro",
};

export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  whatsapp_chip: "Chip / WhatsApp",
  app_license: "Licença de app",
  marketing: "Divulgação",
  infrastructure: "Infraestrutura",
  internal_use: "Uso interno",
  panel_migration: "Troca de painel",
  other: "Outros",
};
