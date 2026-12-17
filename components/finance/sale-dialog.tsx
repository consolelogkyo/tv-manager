"use client";

import { useEffect, useState, useTransition } from "react";
import { HandCoins, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { saveSale } from "@/app/actions/finance";
import { ConsumeFields, emptyConsume } from "@/components/finance/consume-fields";
import { useLedger } from "@/components/finance/ledger-context";
import { MoneyInput, Segmented, Summary, fieldError } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { RENEW_MONTH_OPTIONS, RENEW_PERIOD_META, RENEW_SCREEN_OPTIONS, RESELLER_COMMISSION, isRenewMonths } from "@/lib/business";
import { addMonthsISO, formatDateBR, getTodayISO } from "@/lib/date";
import { formatCurrency, numberToCurrencyInput, parseCurrency } from "@/lib/format";
import type { Sale } from "@/lib/types";
import type { SaleFormValues } from "@/lib/finance-validations";

type Errors = Record<string, string[] | undefined> | undefined;

/**
 * Lançar (ou corrigir) um pagamento — inclusive retroativo — com o crédito
 * que ele consumiu. É o que acerta os meses passados.
 */
export function SaleDialog({
  open,
  onOpenChange,
  customerId,
  sale,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  customerId?: string | null;
  sale?: Sale | null;
}) {
  const ledger = useLedger();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Errors>();

  const build = (): SaleFormValues => {
    const c = ledger.customerById.get(sale?.customer_id ?? customerId ?? "");
    const months = sale?.months ?? (c && isRenewMonths(c.plan_months) ? c.plan_months : 1);
    return {
      replace_id: sale?.id ?? "",
      customer_id: sale?.customer_id ?? customerId ?? "",
      customer_name: sale?.customer_name ?? "",
      kind: sale?.kind ?? "renewal",
      charge_type: sale?.charge_type ?? (c?.is_internal ? "family" : "paid"),
      paid_at: sale?.paid_at ?? getTodayISO(),
      months,
      screens: sale?.screens ?? c?.screens ?? 1,
      gross_amount: numberToCurrencyInput(sale?.gross_amount ?? (c ? Math.max(0, c.plan_value) : 0)),
      commission_amount: sale ? numberToCurrencyInput(sale.commission_amount) : "",
      account_id: sale?.account_id ?? "",
      service_end: sale?.service_end ?? "",
      notes: sale?.notes ?? "",
      consume: sale ? { ...emptyConsume(null, months), enabled: false } : emptyConsume(c?.panel_id ?? null, months),
    };
  };
  const [v, setV] = useState<SaleFormValues>(build);
  const set = <K extends keyof SaleFormValues>(k: K, value: SaleFormValues[K]) => setV((p) => ({ ...p, [k]: value }));

  useEffect(() => {
    if (open) {
      setV(build());
      setErrors(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sale?.id, customerId]);

  const customer = ledger.customerById.get(v.customer_id);
  const isFree = v.charge_type !== "paid";
  const gross = isFree ? 0 : parseCurrency(v.gross_amount || "0");
  const defaultCommission = customer?.is_reseller ? RESELLER_COMMISSION * v.months : 0;
  const commission = v.commission_amount === "" ? defaultCommission : parseCurrency(v.commission_amount);
  const serviceEnd = v.service_end || addMonthsISO(v.paid_at, v.months);
  const customers = [...ledger.data.customers].sort((a, b) => a.name.localeCompare(b.name));

  function submit() {
    startTransition(async () => {
      const result = await saveSale({ ...v, consume: { ...v.consume, used_at: v.paid_at } });
      if (!result.ok) {
        setErrors(result.fieldErrors);
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HandCoins className="size-4 text-primary-ink" strokeWidth={1.75} />
            {sale ? "Corrigir pagamento" : "Lançar pagamento"}
          </DialogTitle>
          <DialogDescription>
            Use para pagamentos antigos ou esquecidos. Não muda o vencimento do cliente; para renovar, use “Renovar”.
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-1 space-y-4 overflow-y-auto px-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Cliente" htmlFor="s-customer" error={fieldError(errors, "customer_name")}>
              <NativeSelect id="s-customer" value={v.customer_id} onChange={(e) => set("customer_id", e.target.value)}>
                <option value="">Sem cadastro (digitar nome)</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.canceled_at ? " (cancelado)" : ""}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            {!v.customer_id ? (
              <FormField label="Nome" htmlFor="s-name">
                <Input id="s-name" value={v.customer_name} onChange={(e) => set("customer_name", e.target.value)} placeholder="Ex.: cliente do revendedor" />
              </FormField>
            ) : (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">Tipo</p>
                <Segmented
                  name="Tipo"
                  value={v.kind}
                  onChange={(k) => set("kind", k)}
                  options={[
                    { value: "new", label: "Novo cliente" },
                    { value: "renewal", label: "Renovação" },
                  ]}
                />
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">Período pago</p>
            <Segmented name="Período" value={v.months} onChange={(m) => set("months", m)} options={RENEW_MONTH_OPTIONS.map((m) => ({ value: m, label: RENEW_PERIOD_META[m].label }))} />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Telas</p>
              <Segmented name="Telas" value={v.screens} onChange={(s) => set("screens", s)} options={RENEW_SCREEN_OPTIONS.map((s) => ({ value: s, label: `${s}` }))} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <p className="text-sm font-medium">Cobrança</p>
              <Segmented
                name="Cobrança"
                value={v.charge_type}
                onChange={(c) => set("charge_type", c)}
                options={[
                  { value: "paid", label: "Pago" },
                  { value: "family", label: "Família" },
                  { value: "courtesy", label: "Cortesia" },
                ]}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label="Data do pagamento" htmlFor="s-paid" error={fieldError(errors, "paid_at")}>
              <Input id="s-paid" type="date" value={v.paid_at} onChange={(e) => set("paid_at", e.target.value)} />
            </FormField>
            <FormField label="Valor" htmlFor="s-gross" error={fieldError(errors, "gross_amount")}>
              <MoneyInput id="s-gross" value={isFree ? "0,00" : v.gross_amount} disabled={isFree} onChange={(x) => set("gross_amount", x)} />
            </FormField>
            <FormField label="Comissão" htmlFor="s-comm" optional hint={defaultCommission ? `Padrão: ${formatCurrency(defaultCommission)}` : "Só para revendedor"}>
              <MoneyInput id="s-comm" value={v.commission_amount} placeholder={numberToCurrencyInput(defaultCommission)} onChange={(x) => set("commission_amount", x)} />
            </FormField>
          </div>

          <FormField label="Serviço vale até" htmlFor="s-end" optional hint="Usado para distribuir a receita pelos meses (competência).">
            <Input id="s-end" type="date" value={v.service_end} placeholder={serviceEnd} onChange={(e) => set("service_end", e.target.value)} />
          </FormField>

          {!sale && (
            <ConsumeFields
              idPrefix="s-consume"
              value={v.consume}
              onChange={(c) => set("consume", c)}
              screens={v.screens}
              serviceMonths={v.months}
              usedAt={v.paid_at}
              panelBase={v.paid_at}
            />
          )}

          <FormField label="Observação" htmlFor="s-notes" optional>
            <Input id="s-notes" value={v.notes} maxLength={500} onChange={(e) => set("notes", e.target.value)} />
          </FormField>

          <Summary tone="accent">
            <p>
              {isFree ? "Sem receita" : `Receita ${formatCurrency(gross)}`}
              {commission > 0 && ` − comissão ${formatCurrency(commission)}`}
              {!isFree && ` = ${formatCurrency(Math.max(0, gross - commission))} no caixa em ${formatDateBR(v.paid_at)}`}
            </p>
            <p className="text-muted-foreground">
              Competência: {formatDateBR(v.paid_at)} → {formatDateBR(serviceEnd)} ({v.months} {v.months === 1 ? "mês" : "meses"})
            </p>
          </Summary>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <HandCoins />}
            {sale ? "Salvar correção" : "Lançar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
