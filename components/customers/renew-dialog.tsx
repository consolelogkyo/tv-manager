"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CalendarCheck, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { renewCustomer } from "@/app/actions/customers";
import type { EnrichedCustomer } from "@/components/customers/types";
import { ConsumeFields, emptyConsume } from "@/components/finance/consume-fields";
import { CheckRow, MoneyInput, Segmented, Summary } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import {
  CHURN_GRACE_DAYS,
  RENEW_MONTH_OPTIONS,
  RENEW_PERIOD_META,
  RENEW_SCREEN_OPTIONS,
  RESELLER_COMMISSION,
  getSuggestedRenewPrice,
  isRenewMonths,
  type RenewMonths,
  type RenewScreens,
} from "@/lib/business";
import { addMonthsISO, formatDateBR, getTodayISO } from "@/lib/date";
import { formatCurrency, numberToCurrencyInput, parseCurrency } from "@/lib/format";
import type { ChargeType, UserRole } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { ConsumeValues } from "@/lib/validations";

type Base = "expiry" | "today";

function suggestedPrice(customer: EnrichedCustomer, months: RenewMonths, screens: number): number {
  if (customer.plan_months === months && customer.screens === screens && customer.plan_value > 0) return customer.plan_value;
  const s = Math.min(3, Math.max(1, screens)) as RenewScreens;
  return getSuggestedRenewPrice(months, s);
}

export function RenewDialog({
  customer,
  open,
  onOpenChange,
  userRole,
}: {
  customer: EnrichedCustomer;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  userRole: UserRole;
}) {
  const isAdmin = userRole === "admin";
  const today = getTodayISO();
  const [pending, startTransition] = useTransition();

  const initialMonths: RenewMonths = isRenewMonths(customer.plan_months) ? customer.plan_months : 1;
  const [months, setMonths] = useState<RenewMonths>(initialMonths);
  const [screens, setScreens] = useState<number>(customer.screens || 1);
  const [chargeType, setChargeType] = useState<ChargeType>(customer.is_internal ? "family" : "paid");
  const [amount, setAmount] = useState(numberToCurrencyInput(suggestedPrice(customer, initialMonths, customer.screens || 1)));
  const [amountTouched, setAmountTouched] = useState(false);
  const [paidAt, setPaidAt] = useState(today);
  const longExpired = customer.days < -CHURN_GRACE_DAYS || Boolean(customer.canceled_at);
  const [base, setBase] = useState<Base>(longExpired ? "today" : "expiry");
  const [updatePlan, setUpdatePlan] = useState(true);
  const [notes, setNotes] = useState("");
  const [consume, setConsume] = useState<ConsumeValues>(emptyConsume(customer.panel_id, initialMonths));

  const baseDate = base === "expiry" ? customer.expires_at : paidAt;
  const newExpires = addMonthsISO(baseDate, months);
  const panelBase = customer.panel_expires_at && customer.panel_expires_at >= paidAt ? customer.panel_expires_at : paidAt;

  // Reabre limpo a cada abertura.
  useEffect(() => {
    if (!open) return;
    setMonths(initialMonths);
    setScreens(customer.screens || 1);
    setChargeType(customer.is_internal ? "family" : "paid");
    setAmount(numberToCurrencyInput(suggestedPrice(customer, initialMonths, customer.screens || 1)));
    setAmountTouched(false);
    setPaidAt(getTodayISO());
    setBase(longExpired ? "today" : "expiry");
    setNotes("");
    setConsume(emptyConsume(customer.panel_id, initialMonths));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, customer.id]);

  // Preço sugerido acompanha período/telas até o usuário mexer no valor.
  useEffect(() => {
    if (!amountTouched) setAmount(numberToCurrencyInput(suggestedPrice(customer, months, screens)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months, screens]);

  // Painel "período todo" acompanha o período escolhido.
  const prevMonths = useRef(months);
  useEffect(() => {
    const prev = prevMonths.current;
    prevMonths.current = months;
    setConsume((c) => ({ ...c, panel_months: c.panel_months === prev || c.panel_months > months ? months : c.panel_months }));
  }, [months]);

  const gross = chargeType === "paid" ? parseCurrency(amount || "0") : 0;
  const commission = customer.is_reseller ? RESELLER_COMMISSION * months : 0;
  const net = Math.max(0, gross - commission);
  const isFree = chargeType !== "paid";

  const summary = useMemo(
    () => [
      `Vencimento: ${formatDateBR(customer.expires_at)} → ${formatDateBR(newExpires)}`,
      isFree ? `${chargeType === "family" ? "Família" : "Cortesia"}: sem receita` : `Entra no caixa: ${formatCurrency(net)}${commission ? ` (já sem ${formatCurrency(commission)} de comissão)` : ""}`,
    ],
    [customer.expires_at, newExpires, isFree, chargeType, net, commission],
  );

  function submit() {
    startTransition(async () => {
      const result = await renewCustomer({
        customerId: customer.id,
        expected_expires_at: customer.expires_at,
        new_expires_at: newExpires,
        paid_at: paidAt,
        months,
        screens,
        charge_type: chargeType,
        gross_amount: isFree ? "0,00" : amount || "0,00",
        update_plan_value: updatePlan && !isFree,
        notes,
        consume: { ...consume, used_at: paidAt },
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !pending && onOpenChange(v)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RefreshCw className="size-4 text-primary-ink" strokeWidth={1.75} />
            Renovar {customer.name}
          </DialogTitle>
          <DialogDescription>
            Vence em {formatDateBR(customer.expires_at)}
            {customer.panel && ` · ${customer.panel.name}`}
            {isAdmin && customer.panel_expires_at && ` · no painel até ${formatDateBR(customer.panel_expires_at)}`}
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-1 space-y-4 overflow-y-auto px-1">
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Período</p>
            <Segmented
              name="Período"
              value={months}
              onChange={setMonths}
              options={RENEW_MONTH_OPTIONS.map((m) => ({ value: m, label: RENEW_PERIOD_META[m].label }))}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Telas</p>
              <Segmented name="Telas" value={screens} onChange={setScreens} options={RENEW_SCREEN_OPTIONS.map((s) => ({ value: s, label: `${s} tela${s > 1 ? "s" : ""}` }))} />
            </div>
            {isAdmin && (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">Cobrança</p>
                <Segmented
                  name="Cobrança"
                  value={chargeType}
                  onChange={setChargeType}
                  options={[
                    { value: "paid", label: "Pago" },
                    { value: "family", label: "Família" },
                    { value: "courtesy", label: "Cortesia" },
                  ]}
                />
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Valor recebido" htmlFor="renew-amount">
              <MoneyInput
                id="renew-amount"
                value={isFree ? "0,00" : amount}
                disabled={isFree}
                onChange={(v) => {
                  setAmount(v);
                  setAmountTouched(true);
                }}
              />
            </FormField>
            <FormField label="Data do pagamento" htmlFor="renew-paid-at">
              <Input id="renew-paid-at" type="date" value={paidAt} max={today} onChange={(e) => setPaidAt(e.target.value || today)} />
            </FormField>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">Novo vencimento conta a partir de</p>
            <Segmented
              name="Base do novo vencimento"
              value={base}
              onChange={setBase}
              options={[
                { value: "expiry", label: `Vencimento anterior (${formatDateBR(customer.expires_at)})`, hint: `→ ${formatDateBR(addMonthsISO(customer.expires_at, months))}` },
                { value: "today", label: "Data do pagamento", hint: `→ ${formatDateBR(addMonthsISO(paidAt, months))}` },
              ]}
            />
          </div>

          {isAdmin && (
            <ConsumeFields
              idPrefix="renew-consume"
              value={consume}
              onChange={setConsume}
              screens={screens}
              serviceMonths={months}
              usedAt={paidAt}
              panelBase={panelBase}
            />
          )}

          {!isFree && (
            <CheckRow id="renew-update-plan" checked={updatePlan} onChange={setUpdatePlan}>
              Salvar {formatCurrency(gross)} · {RENEW_PERIOD_META[months].label.toLowerCase()} como plano atual do cliente
            </CheckRow>
          )}

          {isAdmin && (
            <FormField label="Observação" htmlFor="renew-notes" optional>
              <Input id="renew-notes" value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: pagou metade em dinheiro" />
            </FormField>
          )}

          <Summary tone="accent">
            {summary.map((line) => (
              <p key={line} className="flex items-center gap-2">
                <CalendarCheck className="size-3.5 shrink-0 text-primary-ink" strokeWidth={1.75} />
                {line}
              </p>
            ))}
          </Summary>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={submit} disabled={pending || (isAdmin && consume.enabled && !consume.panel_id)}>
            {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Confirmar renovação
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Botão "Renovar" com o diálogo embutido. */
export function RenewButton({ customer, userRole, className, label = "Renovar" }: { customer: EnrichedCustomer; userRole: UserRole; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant={customer.status === "expired" || customer.status === "expiring" ? "default" : "outline"}
        className={cn(className)}
        onClick={() => setOpen(true)}
      >
        <RefreshCw /> {label}
      </Button>
      {open && <RenewDialog customer={customer} open={open} onOpenChange={setOpen} userRole={userRole} />}
    </>
  );
}
