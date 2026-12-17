"use server";

import { revalidatePath } from "next/cache";
import {
  CUSTOMER_COLUMNS,
  GENERIC_ERROR,
  isForeignKeyViolation,
  logDbError,
  normalizeCustomer,
  rpcErrorMessage,
} from "@/lib/action-utils";
import { getAuthContext } from "@/lib/auth";
import { RENEW_PERIOD_META, isRenewMonths } from "@/lib/business";
import { formatDateBR, getTodayISO } from "@/lib/date";
import { parseCurrency, plural } from "@/lib/format";
import type { ActionResult, Customer, UserRole } from "@/lib/types";
import {
  customerFormSchema,
  customerIdSchema,
  renewInputSchema,
  toConsumePayload,
  toCustomerRow,
  type CustomerFormValues,
  type RenewInput,
} from "@/lib/validations";

const UNAUTHORIZED = "Sessão expirada. Faça login novamente.";
const FORBIDDEN = "Você não tem permissão para esta ação.";

type AuthOk = Extract<Awaited<ReturnType<typeof getAuthContext>>, { user: object }> & { role: UserRole };

/** Toda Server Action é um endpoint público: autentica antes de tudo (RLS é a 2ª barreira). */
async function requireUser(): Promise<{ ok: true; ctx: AuthOk } | { ok: false; error: string }> {
  const ctx = await getAuthContext();
  if (!ctx.user) return { ok: false, error: UNAUTHORIZED };
  if (!ctx.role) return { ok: false, error: FORBIDDEN };
  return { ok: true, ctx: ctx as AuthOk };
}

function revalidateAll() {
  for (const path of ["/", "/clientes", "/financeiro", "/creditos"]) revalidatePath(path);
}

/* ------------------------------------------------------------------ READ --- */

export async function getCustomers(): Promise<Customer[]> {
  const auth = await requireUser();
  if (!auth.ok) return [];
  const { supabase, user, role } = auth.ctx;

  let query = supabase.from("customers").select(CUSTOMER_COLUMNS[role]);
  if (role === "reseller") query = query.eq("owner_id", user.id);
  const { data, error } = await query.order("expires_at", { ascending: true }).order("name", { ascending: true });
  if (error) {
    logDbError("customers:get", error);
    throw new Error("Falha ao carregar clientes.");
  }
  return ((data ?? []) as unknown as Record<string, unknown>[]).map((row) => normalizeCustomer(row, role === "admin"));
}

/* ---------------------------------------------------------------- CREATE --- */

/**
 * Cadastro atômico (função `tvm_create_customer`): cliente + primeiro
 * pagamento + ativação no painel (consumo de crédito) — tudo ou nada.
 */
export async function createCustomer(values: CustomerFormValues): Promise<ActionResult> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, role } = auth.ctx;

  const parsed = customerFormSchema.safeParse(values);
  if (!parsed.success) {
    return { ok: false, error: "Verifique os campos destacados.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const v = parsed.data;
  const row = toCustomerRow(v, role);
  const today = getTodayISO();
  const paidAt = v.first_payment.paid_at || today;
  const isAdmin = role === "admin";
  const chargeType = isAdmin ? (v.is_internal ? "family" : v.first_payment.charge_type) : "paid";
  const gross = chargeType === "paid" ? parseCurrency(v.first_payment.gross_amount || v.plan_value) : 0;

  const consume = isAdmin
    ? toConsumePayload({ ...v.consume, panel_id: v.consume.panel_id || v.panel_id }, paidAt)
    : { credits: v.plan_months, panel_months: v.plan_months, used_at: paidAt, panel_expires_at: v.expires_at };

  const { error } = await supabase.rpc("tvm_create_customer", {
    p: {
      customer: row,
      sale: {
        paid_at: paidAt,
        charge_type: chargeType,
        gross_amount: gross,
        months: v.plan_months,
        screens: v.screens,
        consume,
      },
    },
  });
  if (error) {
    logDbError("customers:create", error);
    return { ok: false, error: rpcErrorMessage(error) };
  }
  revalidateAll();
  return { ok: true, message: `Cliente ${v.name} cadastrado${consume ? " e crédito registrado" : ""}.` };
}

/* ---------------------------------------------------------------- UPDATE --- */

export async function updateCustomer(id: string, values: CustomerFormValues): Promise<ActionResult> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, user, role } = auth.ctx;

  const idParsed = customerIdSchema.safeParse(id);
  if (!idParsed.success) return { ok: false, error: "Cliente inválido." };
  const parsed = customerFormSchema.safeParse(values);
  if (!parsed.success) {
    return { ok: false, error: "Verifique os campos destacados.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const row = toCustomerRow(parsed.data, role);

  let query = supabase.from("customers").update(row).eq("id", idParsed.data);
  if (role === "reseller") query = query.eq("owner_id", user.id);
  const { data, error } = await query.select("id");
  if (error) {
    logDbError("customers:update", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  if (!data || data.length === 0) return { ok: false, error: "Cliente não encontrado." };

  // Troca de painel que gastou crédito → consumo do tipo "migração" no painel novo.
  let extra = "";
  const c = parsed.data.consume;
  if (role === "admin" && c.enabled && c.credits > 0 && "panel_id" in row && row.panel_id) {
    const { error: usageError } = await supabase.rpc("tvm_record_credit_usage", {
      p: {
        panel_id: row.panel_id,
        customer_id: idParsed.data,
        kind: "migration",
        credits: c.credits,
        panel_months: c.panel_months,
        used_at: c.used_at || getTodayISO(),
        panel_expires_at: c.panel_expires_at || null,
        batch_id: c.batch_id || null,
        unit_cost: c.unit_cost === "" ? null : parseCurrency(c.unit_cost),
        notes: "Troca de painel",
      },
    });
    if (usageError) {
      logDbError("customers:migration-usage", usageError);
      extra = " Atenção: o crédito da troca de painel não foi registrado.";
    } else {
      extra = ` Troca de painel: ${plural(c.credits, "crédito registrado", "créditos registrados")}.`;
    }
  }

  revalidateAll();
  return { ok: true, message: `Alterações salvas.${extra}` };
}

/* ----------------------------------------------------------------- RENEW --- */

/**
 * Renovação atômica (`tvm_renew_customer`): novo vencimento + venda + crédito
 * consumido + entrada no caixa. Se dois sócios clicarem juntos, só uma passa.
 */
export async function renewCustomer(input: RenewInput): Promise<ActionResult<{ expires_at: string }>> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, role } = auth.ctx;

  const parsed = renewInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Requisição inválida." };
  const v = parsed.data;
  const isAdmin = role === "admin";

  const consume = isAdmin
    ? toConsumePayload(v.consume, v.paid_at)
    : { credits: v.months, panel_months: v.months, used_at: v.paid_at, panel_expires_at: v.new_expires_at };

  const { error } = await supabase.rpc("tvm_renew_customer", {
    p: {
      customer_id: v.customerId,
      expected_expires_at: v.expected_expires_at,
      new_expires_at: v.new_expires_at,
      paid_at: v.paid_at,
      months: v.months,
      plan_months: v.months,
      screens: v.screens,
      charge_type: isAdmin ? v.charge_type : "paid",
      gross_amount: parseCurrency(v.gross_amount),
      update_plan_value: v.update_plan_value,
      notes: v.notes || null,
      consume,
    },
  });
  if (error) {
    logDbError("customers:renew", error);
    revalidateAll();
    return { ok: false, error: rpcErrorMessage(error) };
  }

  revalidateAll();
  const period = isRenewMonths(v.months) ? RENEW_PERIOD_META[v.months].short : `${v.months} meses`;
  return {
    ok: true,
    message: `Renovado (${period}) até ${formatDateBR(v.new_expires_at)}${consume ? ` · ${plural(consume.credits, "crédito registrado", "créditos registrados")}` : ""}.`,
    data: { expires_at: v.new_expires_at },
  };
}

/* ---------------------------------------------------------- CANCEL/CHURN --- */

export async function cancelCustomer(id: string): Promise<ActionResult> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, user, role } = auth.ctx;

  const idParsed = customerIdSchema.safeParse(id);
  if (!idParsed.success) return { ok: false, error: "Cliente inválido." };

  const today = getTodayISO();
  let query = supabase.from("customers").update({ canceled_at: today }).eq("id", idParsed.data).is("canceled_at", null);
  if (role === "reseller") query = query.eq("owner_id", user.id);
  const { data, error } = await query.select("id, name");
  if (error) {
    logDbError("customers:cancel", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  if (!data || data.length === 0) return { ok: false, error: "Cliente não encontrado ou já cancelado." };

  revalidateAll();
  const name = String((data[0] as Record<string, unknown>).name ?? "Cliente");
  return { ok: true, message: `${name} cancelado em ${formatDateBR(today)}. Use "Renovar" para reativar.` };
}

/* ---------------------------------------------------------------- DELETE --- */

export async function deleteCustomer(id: string): Promise<ActionResult> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, user, role } = auth.ctx;

  const idParsed = customerIdSchema.safeParse(id);
  if (!idParsed.success) return { ok: false, error: "Cliente inválido." };

  let query = supabase.from("customers").delete().eq("id", idParsed.data);
  if (role === "reseller") query = query.eq("owner_id", user.id);
  const { data, error } = await query.select("id");
  if (error) {
    logDbError("customers:delete", error);
    if (isForeignKeyViolation(error)) {
      return { ok: false, error: 'Este cliente já tem histórico financeiro. Use "Cancelar" para preservar o histórico.' };
    }
    return { ok: false, error: GENERIC_ERROR };
  }
  if (!data || data.length === 0) return { ok: false, error: "Cliente não encontrado." };

  revalidateAll();
  return { ok: true, message: "Cliente excluído. O histórico financeiro dele foi mantido." };
}
