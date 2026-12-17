"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { ArrowRightLeft, Loader2, Save, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { createCustomer, updateCustomer } from "@/app/actions/customers";
import type { EnrichedCustomer } from "@/components/customers/types";
import { ConsumeFields, emptyConsume } from "@/components/finance/consume-fields";
import { CheckRow, MoneyInput, Segmented, fieldError } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  RENEW_MONTH_OPTIONS,
  RENEW_PERIOD_META,
  RENEW_SCREEN_OPTIONS,
  RESELLER_DEFAULT_PLAN_VALUE,
  getSuggestedRenewPrice,
  isRenewMonths,
  type RenewScreens,
} from "@/lib/business";
import { addMonthsISO, getTodayISO } from "@/lib/date";
import { maskMac, maskPhone, numberToCurrencyInput, formatPhone } from "@/lib/format";
import type { AppSuggestion, ChargeType, PanelOption, UserRole } from "@/lib/types";
import type { CustomerFormValues } from "@/lib/validations";

type Errors = Record<string, string[] | undefined> | undefined;

function defaults(customer: EnrichedCustomer | null | undefined, role: UserRole): CustomerFormValues {
  const today = getTodayISO();
  if (customer) {
    return {
      name: customer.name,
      phone: customer.phone ? formatPhone(customer.phone) : "",
      mac_address: customer.mac_address,
      app_name: customer.app_name ?? "",
      expires_at: customer.expires_at,
      notes: customer.notes ?? "",
      plan_value: numberToCurrencyInput(Math.max(0, customer.plan_value)),
      plan_months: isRenewMonths(customer.plan_months) ? customer.plan_months : 1,
      screens: customer.screens || 1,
      payment_date: customer.payment_date ?? "",
      panel_id: customer.panel_id ?? "",
      panel_expires_at: customer.panel_expires_at ?? "",
      is_internal: customer.is_internal,
      first_payment: { paid_at: today, charge_type: "paid", gross_amount: "" },
      consume: { ...emptyConsume(null, 1), enabled: false },
    };
  }
  const value = role === "reseller" ? RESELLER_DEFAULT_PLAN_VALUE : getSuggestedRenewPrice(1, 1);
  return {
    name: "",
    phone: "",
    mac_address: "",
    app_name: "",
    expires_at: addMonthsISO(today, 1),
    notes: "",
    plan_value: numberToCurrencyInput(value),
    plan_months: 1,
    screens: 1,
    payment_date: "",
    panel_id: "",
    panel_expires_at: "",
    is_internal: false,
    first_payment: { paid_at: today, charge_type: "paid", gross_amount: "" },
    consume: emptyConsume(null, 1),
  };
}

export function CustomerFormDialog({
  open,
  onOpenChange,
  customer,
  userRole,
  panels = [],
  appSuggestions = [],
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  customer?: EnrichedCustomer | null;
  userRole: UserRole;
  panels?: PanelOption[];
  appSuggestions?: AppSuggestion[];
}) {
  const isEdit = Boolean(customer);
  const isAdmin = userRole === "admin";
  const [pending, startTransition] = useTransition();
  const [v, setV] = useState<CustomerFormValues>(() => defaults(customer, userRole));
  const [errors, setErrors] = useState<Errors>();
  const [expiresTouched, setExpiresTouched] = useState(false);
  const set = <K extends keyof CustomerFormValues>(key: K, value: CustomerFormValues[K]) => setV((prev) => ({ ...prev, [key]: value }));

  useEffect(() => {
    if (!open) return;
    setV(defaults(customer, userRole));
    setErrors(undefined);
    setExpiresTouched(false);
  }, [open, customer, userRole]);

  const paidAt = v.first_payment.paid_at || getTodayISO();
  // Cadastro: vencimento acompanha período e data do pagamento até ser editado.
  useEffect(() => {
    if (isEdit || expiresTouched) return;
    setV((prev) => ({ ...prev, expires_at: addMonthsISO(paidAt, prev.plan_months) }));
  }, [isEdit, expiresTouched, paidAt, v.plan_months]);

  // Cadastro: painel escolhido = painel da ativação.
  useEffect(() => {
    if (isEdit) return;
    setV((prev) => ({ ...prev, consume: { ...prev.consume, panel_id: prev.panel_id, enabled: Boolean(prev.panel_id) } }));
  }, [isEdit, v.panel_id]);

  const originalPanel = customer?.panel_id ?? "";
  const panelChanged = isAdmin && isEdit && Boolean(originalPanel) && v.panel_id !== "" && v.panel_id !== originalPanel;
  // Edição com troca de painel: sugere registrar o crédito gasto no painel novo.
  useEffect(() => {
    if (!isEdit) return;
    setV((prev) => ({
      ...prev,
      consume: panelChanged ? { ...emptyConsume(prev.panel_id, 1), enabled: true } : { ...prev.consume, enabled: false },
    }));
  }, [isEdit, panelChanged, v.panel_id]);

  const panelOptions = useMemo(() => panels.filter((p) => p.is_active || p.id === originalPanel), [panels, originalPanel]);
  const appList = useMemo(() => appSuggestions.slice(0, 8), [appSuggestions]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const payload: CustomerFormValues = {
        ...v,
        consume: { ...v.consume, used_at: isEdit ? getTodayISO() : paidAt },
      };
      const result = customer ? await updateCustomer(customer.id, payload) : await createCustomer(payload);
      if (!result.ok) {
        setErrors(result.fieldErrors);
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      onOpenChange(false);
    });
  }

  const chargeType = v.is_internal ? "family" : v.first_payment.charge_type;
  const setCharge = (c: ChargeType) => setV((prev) => ({ ...prev, first_payment: { ...prev.first_payment, charge_type: c } }));

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isEdit ? <Save className="size-4 text-muted-foreground" strokeWidth={1.75} /> : <UserPlus className="size-4 text-primary-ink" strokeWidth={1.75} />}
            {isEdit ? `Editar ${customer?.name}` : "Novo cliente"}
          </DialogTitle>
          <DialogDescription>
            {isEdit ? "Dados do cadastro. Para registrar pagamento, use Renovar." : "Cadastro + primeiro pagamento + ativação no painel, tudo de uma vez."}
          </DialogDescription>
        </DialogHeader>

        <form id="customer-form" onSubmit={submit} noValidate className="-mx-1 space-y-5 overflow-y-auto px-1">
          <section className="grid gap-4 sm:grid-cols-2">
            <FormField label="Nome" htmlFor="c-name" error={fieldError(errors, "name")} className="sm:col-span-2">
              <Input id="c-name" value={v.name} maxLength={120} autoComplete="off" placeholder="Ex.: João da Silva" onChange={(e) => set("name", e.target.value)} />
            </FormField>
            <FormField label="WhatsApp" htmlFor="c-phone" optional error={fieldError(errors, "phone")}>
              <Input id="c-phone" type="tel" inputMode="numeric" value={v.phone} placeholder="(11) 98765-4321" onChange={(e) => set("phone", maskPhone(e.target.value))} />
            </FormField>
            <FormField label="MAC" htmlFor="c-mac" error={fieldError(errors, "mac_address")}>
              <Input id="c-mac" value={v.mac_address} maxLength={17} spellCheck={false} className="font-mono uppercase" placeholder="00:1A:2B:3C:4D:5E" onChange={(e) => set("mac_address", maskMac(e.target.value))} />
            </FormField>
            <FormField label="Aplicativo" htmlFor="c-app" optional className="sm:col-span-2">
              <Input id="c-app" value={v.app_name} maxLength={60} placeholder="Ex.: IPTV Smarters" onChange={(e) => set("app_name", e.target.value)} />
              {appList.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {appList.map((a) => (
                    <button key={a.name} type="button" onClick={() => set("app_name", a.name)} className="cursor-pointer rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground">
                      {a.name}
                    </button>
                  ))}
                </div>
              )}
            </FormField>
          </section>

          <section className="space-y-4 rounded-xl border border-border p-3.5">
            <p className="text-sm font-medium">Plano</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Segmented
                  name="Período do plano"
                  value={v.plan_months}
                  onChange={(m) => set("plan_months", m)}
                  options={RENEW_MONTH_OPTIONS.map((m) => ({ value: m, label: RENEW_PERIOD_META[m].label }))}
                />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium">Telas</p>
                <Segmented name="Telas" value={v.screens} onChange={(s) => set("screens", s)} options={RENEW_SCREEN_OPTIONS.map((s) => ({ value: s, label: `${s}` }))} />
              </div>
              <FormField label={`Valor do plano (${RENEW_PERIOD_META[isRenewMonths(v.plan_months) ? v.plan_months : 1].label.toLowerCase()})`} htmlFor="c-value" error={fieldError(errors, "plan_value")}>
                <MoneyInput id="c-value" value={v.is_internal ? "0,00" : v.plan_value} disabled={v.is_internal} onChange={(x) => set("plan_value", x)} />
                {!isEdit && !v.is_internal && (
                  <button
                    type="button"
                    className="mt-1 cursor-pointer text-xs text-primary-ink hover:underline"
                    onClick={() => set("plan_value", numberToCurrencyInput(getSuggestedRenewPrice(isRenewMonths(v.plan_months) ? v.plan_months : 1, Math.min(3, v.screens) as RenewScreens)))}
                  >
                    Usar preço sugerido
                  </button>
                )}
              </FormField>
              <FormField label="Vencimento (pago até)" htmlFor="c-exp" error={fieldError(errors, "expires_at")}>
                <Input
                  id="c-exp"
                  type="date"
                  value={v.expires_at}
                  onChange={(e) => {
                    set("expires_at", e.target.value);
                    setExpiresTouched(true);
                  }}
                />
              </FormField>
              {isAdmin && (
                <FormField label="Painel" htmlFor="c-panel" optional>
                  <NativeSelect id="c-panel" value={v.panel_id} onChange={(e) => set("panel_id", e.target.value)}>
                    <option value="">Sem painel</option>
                    {panelOptions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {!p.is_active ? " (inativo)" : ""}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
              )}
              {isAdmin && isEdit && (
                <FormField label="Válido no painel até" htmlFor="c-pexp" optional info="panelExpiry">
                  <Input id="c-pexp" type="date" value={v.panel_expires_at} onChange={(e) => set("panel_expires_at", e.target.value)} />
                </FormField>
              )}
            </div>
            {isAdmin && (
              <CheckRow id="c-internal" checked={v.is_internal} onChange={(x) => set("is_internal", x)}>
                Família / uso próprio <span className="text-xs text-muted-foreground">(não cobra, mas gasta crédito)</span>
              </CheckRow>
            )}
          </section>

          {!isEdit && (
            <section className="space-y-4 rounded-xl border border-border p-3.5">
              <p className="text-sm font-medium">Primeiro pagamento</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {isAdmin && !v.is_internal && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Segmented
                      name="Cobrança"
                      value={chargeType}
                      onChange={setCharge}
                      options={[
                        { value: "paid", label: "Pago" },
                        { value: "courtesy", label: "Cortesia / teste grátis" },
                      ]}
                    />
                  </div>
                )}
                <FormField label="Data do pagamento / ativação" htmlFor="c-paid-at">
                  <Input
                    id="c-paid-at"
                    type="date"
                    value={v.first_payment.paid_at}
                    max={getTodayISO()}
                    onChange={(e) => setV((p) => ({ ...p, first_payment: { ...p.first_payment, paid_at: e.target.value } }))}
                  />
                </FormField>
                {chargeType === "paid" && (
                  <FormField label="Valor recebido" htmlFor="c-gross" optional hint="Vazio = valor do plano">
                    <MoneyInput
                      id="c-gross"
                      value={v.first_payment.gross_amount}
                      placeholder={v.plan_value}
                      onChange={(x) => setV((p) => ({ ...p, first_payment: { ...p.first_payment, gross_amount: x } }))}
                    />
                  </FormField>
                )}
              </div>
              {isAdmin && v.panel_id && (
                <ConsumeFields
                  idPrefix="c-consume"
                  title="Ativação no painel"
                  value={v.consume}
                  onChange={(c) => set("consume", c)}
                  screens={v.screens}
                  serviceMonths={v.plan_months}
                  usedAt={paidAt}
                  panelBase={paidAt}
                />
              )}
            </section>
          )}

          {isEdit && panelChanged && (
            <section className="space-y-3">
              <p className="flex items-center gap-2 text-sm text-warning">
                <ArrowRightLeft className="size-4" strokeWidth={1.75} /> Troca de painel: registre o crédito gasto no painel novo.
              </p>
              <ConsumeFields
                idPrefix="c-migration"
                title="Crédito da troca de painel"
                value={v.consume}
                onChange={(c) => set("consume", c)}
                screens={v.screens}
                serviceMonths={1}
                usedAt={getTodayISO()}
                panelBase={getTodayISO()}
              />
            </section>
          )}

          <FormField label="Observações" htmlFor="c-notes" optional>
            <Textarea id="c-notes" rows={2} maxLength={1000} value={v.notes} onChange={(e) => set("notes", e.target.value)} />
          </FormField>
        </form>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button type="submit" form="customer-form" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : isEdit ? <Save /> : <UserPlus />}
            {isEdit ? "Salvar" : "Cadastrar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
