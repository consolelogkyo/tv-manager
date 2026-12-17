import { z } from "zod";
import { MAX_PLAN_VALUE, RENEW_MONTH_OPTIONS } from "@/lib/business";
import { isValidISODate } from "@/lib/date";
import { MAC_REGEX, onlyDigits, parseCurrency } from "@/lib/format";
import { CHARGE_TYPES, type UserRole } from "@/lib/types";
import { isSafeHttpUrl, normalizeUrlInput } from "@/lib/tv-apps";

/**
 * Schemas compartilhados entre formulários (cliente) e Server Actions
 * (servidor). O servidor SEMPRE revalida — a validação do navegador é só UX.
 */

/** UUID opcional vindo de um `<select>` ("" = nenhum). */
export const optionalUuidSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || z.string().uuid().safeParse(v).success, "Seleção inválida");

export const optionalDateSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || isValidISODate(v), "Data inválida");

export const dateSchema = (message = "Data inválida") => z.string().refine(isValidISODate, message);

export const moneyInputSchema = (message = "Valor inválido", max = MAX_PLAN_VALUE) =>
  z
    .string()
    .trim()
    .min(1, "Informe o valor")
    .refine((v) => {
      const n = parseCurrency(v);
      return Number.isFinite(n) && n >= 0 && n <= max;
    }, message);

export const monthsSchema = z.number().int().refine((v) => (RENEW_MONTH_OPTIONS as readonly number[]).includes(v), "Período inválido");
export const screensSchema = z.number().int().min(1, "Mínimo de 1 tela").max(10, "Máximo de 10 telas");
export const creditsSchema = z.number().int().min(0, "Créditos não podem ser negativos").max(120, "Máximo de 120 créditos");
export const chargeTypeSchema = z.enum(CHARGE_TYPES);

/** Consumo de crédito anexado a uma venda (cadastro, renovação, retroativo). */
export const consumeSchema = z.object({
  enabled: z.boolean(),
  panel_id: optionalUuidSchema,
  credits: creditsSchema,
  panel_months: z.number().int().min(1).max(24),
  used_at: optionalDateSchema,
  panel_expires_at: optionalDateSchema,
  batch_id: optionalUuidSchema,
  /** Custo avulso por crédito ("" = automático: FIFO no pré-pago, fatura no pós-pago). */
  unit_cost: z
    .string()
    .trim()
    .refine((v) => v === "" || (Number.isFinite(parseCurrency(v)) && parseCurrency(v) >= 0 && parseCurrency(v) <= 1000), "Custo inválido"),
});
export type ConsumeValues = z.infer<typeof consumeSchema>;

/** Monta o objeto `consume` aceito pelas funções do banco. */
export function toConsumePayload(c: ConsumeValues, fallbackDate: string) {
  if (!c.enabled || c.credits <= 0) return null;
  return {
    panel_id: c.panel_id || null,
    credits: c.credits,
    panel_months: c.panel_months,
    used_at: c.used_at || fallbackDate,
    panel_expires_at: c.panel_expires_at || null,
    batch_id: c.batch_id || null,
    unit_cost: c.unit_cost === "" ? null : parseCurrency(c.unit_cost),
  };
}

/* ---------------------------------------------------------------- Clientes --- */

const baseCustomerShape = {
  name: z.string().trim().min(2, "Informe o nome do cliente").max(120, "Nome muito longo"),
  phone: z
    .string()
    .trim()
    .refine((v) => v === "" || [10, 11].includes(onlyDigits(v).length), { message: "WhatsApp inválido. Use DDD + número" }),
  mac_address: z.string().trim().toUpperCase().regex(MAC_REGEX, "MAC inválido. Formato: 00:1A:2B:3C:4D:5E"),
  app_name: z.string().trim().max(60, "Máximo de 60 caracteres"),
  expires_at: dateSchema("Data de vencimento inválida"),
  notes: z.string().trim().max(1000, "Máximo de 1000 caracteres"),
  plan_value: moneyInputSchema(),
  plan_months: monthsSchema,
  screens: screensSchema,
};

export const customerFormSchema = z.object({
  ...baseCustomerShape,
  // Exclusivos dos sócios (descartados no servidor para o revendedor):
  payment_date: optionalDateSchema,
  panel_id: optionalUuidSchema,
  panel_expires_at: optionalDateSchema,
  is_internal: z.boolean(),
  /** Cadastro: primeiro pagamento. */
  first_payment: z.object({
    paid_at: optionalDateSchema,
    charge_type: chargeTypeSchema,
    gross_amount: z.string().trim(),
  }),
  /** Cadastro: ativação no painel · Edição: crédito gasto na troca de painel. */
  consume: consumeSchema,
});

export type CustomerFormValues = z.infer<typeof customerFormSchema>;

/** Converte o formulário em colunas do banco, respeitando o cargo. */
export function toCustomerRow(values: CustomerFormValues, role: UserRole) {
  const phone = onlyDigits(values.phone);
  const row = {
    name: values.name.replace(/\s+/g, " "),
    phone: phone || null,
    mac_address: values.mac_address.toUpperCase(),
    app_name: values.app_name || null,
    plan_value: parseCurrency(values.plan_value),
    plan_months: values.plan_months,
    screens: values.screens,
    expires_at: values.expires_at,
    notes: values.notes || null,
  };
  if (role !== "admin") return row;
  return {
    ...row,
    plan_value: values.is_internal ? 0 : row.plan_value,
    payment_date: values.payment_date || null,
    panel_id: values.panel_id || null,
    panel_expires_at: values.panel_expires_at || null,
    is_internal: values.is_internal,
  };
}

export const customerIdSchema = z.string().uuid("ID inválido");

/* -------------------------------------------------------------- Renovação --- */

export const renewInputSchema = z.object({
  customerId: customerIdSchema,
  expected_expires_at: dateSchema(),
  new_expires_at: dateSchema("Novo vencimento inválido"),
  paid_at: dateSchema("Data do pagamento inválida"),
  months: monthsSchema,
  screens: screensSchema,
  charge_type: chargeTypeSchema,
  gross_amount: moneyInputSchema("Valor da renovação inválido"),
  update_plan_value: z.boolean(),
  notes: z.string().trim().max(300),
  consume: consumeSchema,
});
export type RenewInput = z.infer<typeof renewInputSchema>;

export const signInSchema = z.object({
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido").max(254),
  password: z.string().min(1, "Informe sua senha").max(128, "Senha muito longa"),
});

/* ------------------------------------------------------- Catálogo de Apps --- */

/**
 * Schema do catálogo de apps por TV. Mesmo padrão dos clientes: usado no
 * formulário (UX) e SEMPRE revalidado nas Server Actions.
 */
export const tvAppFormSchema = z.object({
  tv_brand: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(z.string().min(2, "Informe a marca/sistema da TV").max(80, "Máximo de 80 caracteres")),
  app_name: z.string().trim().min(1, "Informe o nome do app").max(60, "Máximo de 60 caracteres"),
  priority: z.enum(["1", "2", "3"], { message: "Escolha a prioridade" }),
  is_favorite: z.boolean(),
  license_info: z.string().trim().max(60, "Máximo de 60 caracteres"),
  activation_url: z
    .string()
    .trim()
    .max(500, "URL muito longa")
    .transform(normalizeUrlInput)
    .refine((v) => v === "" || isSafeHttpUrl(v), "Informe uma URL válida (https://...)"),
  notes: z.string().trim().max(1000, "Máximo de 1000 caracteres"),
});

export type TvAppFormValues = z.input<typeof tvAppFormSchema>;
export type TvAppFormOutput = z.output<typeof tvAppFormSchema>;

export function toTvAppRow(values: TvAppFormOutput) {
  return {
    tv_brand: values.tv_brand,
    app_name: values.app_name,
    priority: Number(values.priority),
    is_favorite: values.is_favorite,
    license_info: values.license_info || null,
    activation_url: values.activation_url || null,
    notes: values.notes || null,
  };
}

export const tvAppIdSchema = z.string().uuid("ID inválido");

export const priorityDirectionSchema = z.enum(["up", "down"]);

export const favoriteValueSchema = z.boolean();
