"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2, Package, Receipt, Server } from "lucide-react";
import { toast } from "sonner";
import { saveBatch, saveInvoice, savePanel } from "@/app/actions/finance";
import { useLedger } from "@/components/finance/ledger-context";
import { CheckRow, MoneyInput, Segmented, Summary, fieldError } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { formatDateBR, getTodayISO } from "@/lib/date";
import type { BatchFormValues, InvoiceFormValues, PanelFormValues } from "@/lib/finance-validations";
import { formatCurrency, numberToCurrencyInput, parseCurrency, plural } from "@/lib/format";
import type { InvoiceSummary } from "@/lib/ledger";
import type { ActionResult, CreditBatch, Panel } from "@/lib/types";

type Errors = Record<string, string[] | undefined> | undefined;

function useSubmit(onDone: () => void) {
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Errors>();
  const run = (fn: () => Promise<ActionResult>) =>
    startTransition(async () => {
      const result = await fn();
      if (!result.ok) {
        setErrors(result.fieldErrors);
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      onDone();
    });
  return { pending, errors, setErrors, run };
}

function Footer({ pending, onCancel, onSubmit, label, icon }: { pending: boolean; onCancel: () => void; onSubmit: () => void; label: string; icon: React.ReactNode }) {
  return (
    <DialogFooter>
      <Button variant="outline" onClick={onCancel} disabled={pending}>
        Cancelar
      </Button>
      <Button onClick={onSubmit} disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : icon}
        {label}
      </Button>
    </DialogFooter>
  );
}

/* ================================================================ Painel === */

export function PanelDialog({ open, onOpenChange, panel }: { open: boolean; onOpenChange: (v: boolean) => void; panel?: Panel | null }) {
  const build = (): PanelFormValues => ({
    name: panel?.name ?? "",
    billing_model: panel?.billing_model ?? "prepaid",
    credit_cost: numberToCurrencyInput(panel?.credit_cost ?? 0),
    screens_per_credit: panel?.screens_per_credit ?? 1,
    cutoff_day: panel?.cutoff_day ? String(panel.cutoff_day) : "10",
    payment_day: panel?.payment_day ? String(panel.payment_day) : "12",
    due_day: panel?.due_day ? String(panel.due_day) : "14",
    low_stock_alert: panel?.low_stock_alert ?? 3,
    is_active: panel?.is_active ?? true,
    notes: panel?.notes ?? "",
  });
  const [v, setV] = useState<PanelFormValues>(build);
  const { pending, errors, setErrors, run } = useSubmit(() => onOpenChange(false));
  const set = <K extends keyof PanelFormValues>(k: K, value: PanelFormValues[K]) => setV((p) => ({ ...p, [k]: value }));
  useEffect(() => {
    if (open) {
      setV(build());
      setErrors(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, panel?.id]);
  const postpaid = v.billing_model === "postpaid";

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Server className="size-4 text-primary-ink" strokeWidth={1.75} />
            {panel ? `Editar ${panel.name}` : "Novo painel"}
          </DialogTitle>
          <DialogDescription>Painéis de IPTV com que vocês trabalham. Dá para incluir, desativar ou mudar o modelo quando quiser.</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 space-y-4 overflow-y-auto px-1">
          <FormField label="Nome" htmlFor="p-name" error={fieldError(errors, "name")}>
            <Input id="p-name" value={v.name} maxLength={60} onChange={(e) => set("name", e.target.value)} />
          </FormField>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Como paga os créditos?</p>
            <Segmented
              name="Modelo de cobrança"
              value={v.billing_model}
              onChange={(m) => set("billing_model", m)}
              options={[
                { value: "prepaid", label: "Pré-pago", hint: "compra lotes antes" },
                { value: "postpaid", label: "Pós-pago", hint: "fatura no dia combinado" },
              ]}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={postpaid ? "Preço por crédito (padrão)" : "Custo de referência"}
              htmlFor="p-cost"
              error={fieldError(errors, "credit_cost")}
              hint={postpaid ? "Usado nos ciclos novos. Dá para mudar em cada fatura." : "Usado quando não há lote com saldo."}
            >
              <MoneyInput id="p-cost" value={v.credit_cost} onChange={(x) => set("credit_cost", x)} />
            </FormField>
            <FormField label="Telas por crédito" htmlFor="p-screens" info="screensPerCredit">
              <Input id="p-screens" type="number" min={1} max={10} value={v.screens_per_credit} onChange={(e) => set("screens_per_credit", Math.max(1, Math.trunc(Number(e.target.value) || 1)))} />
            </FormField>
          </div>
          {postpaid ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Dia do corte" htmlFor="p-cut" error={fieldError(errors, "cutoff_day")}>
                <Input id="p-cut" inputMode="numeric" value={v.cutoff_day} onChange={(e) => set("cutoff_day", e.target.value.replace(/\D/g, "").slice(0, 2))} />
              </FormField>
              <FormField label="Dia do Pix" htmlFor="p-pay" error={fieldError(errors, "payment_day")}>
                <Input id="p-pay" inputMode="numeric" value={v.payment_day} onChange={(e) => set("payment_day", e.target.value.replace(/\D/g, "").slice(0, 2))} />
              </FormField>
              <FormField label="Limite" htmlFor="p-due" optional>
                <Input id="p-due" inputMode="numeric" value={v.due_day} onChange={(e) => set("due_day", e.target.value.replace(/\D/g, "").slice(0, 2))} />
              </FormField>
            </div>
          ) : (
            <FormField label="Avisar quando o estoque chegar em" htmlFor="p-low" hint="créditos">
              <Input id="p-low" type="number" min={0} value={v.low_stock_alert} onChange={(e) => set("low_stock_alert", Math.max(0, Math.trunc(Number(e.target.value) || 0)))} />
            </FormField>
          )}
          <CheckRow id="p-active" checked={v.is_active} onChange={(x) => set("is_active", x)}>
            Painel em uso
          </CheckRow>
          <FormField label="Observações" htmlFor="p-notes" optional>
            <Textarea id="p-notes" rows={2} value={v.notes} onChange={(e) => set("notes", e.target.value)} />
          </FormField>
        </div>
        <Footer pending={pending} onCancel={() => onOpenChange(false)} onSubmit={() => run(() => savePanel(panel?.id ?? null, v))} label="Salvar painel" icon={<Server />} />
      </DialogContent>
    </Dialog>
  );
}

/* ================================================================== Lote === */

export function BatchDialog({
  open,
  onOpenChange,
  batch,
  panelId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  batch?: CreditBatch | null;
  panelId?: string | null;
}) {
  const ledger = useLedger();
  const prepaid = ledger.panels.filter((p) => p.billing_model === "prepaid" && (p.is_active || p.id === batch?.panel_id));
  const bank = ledger.data.accounts.find((a) => a.kind === "bank");
  const build = (): BatchFormValues => ({
    panel_id: batch?.panel_id ?? panelId ?? prepaid[0]?.id ?? "",
    label: batch?.label ?? "",
    unit_cost: numberToCurrencyInput(batch?.unit_cost ?? ledger.panelById.get(panelId ?? "")?.credit_cost ?? 0),
    quantity_total: batch?.quantity_total ?? 10,
    purchased_at: batch?.purchased_at ?? getTodayISO(),
    account_id: bank?.id ?? "",
    is_active: batch?.is_active ?? true,
    notes: batch?.notes ?? "",
  });
  const [v, setV] = useState<BatchFormValues>(build);
  const { pending, errors, setErrors, run } = useSubmit(() => onOpenChange(false));
  const set = <K extends keyof BatchFormValues>(k: K, value: BatchFormValues[K]) => setV((p) => ({ ...p, [k]: value }));
  useEffect(() => {
    if (open) {
      setV(build());
      setErrors(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, batch?.id, panelId]);
  const total = (parseCurrency(v.unit_cost || "0") || 0) * v.quantity_total;
  const used = batch ? (ledger.batchById.get(batch.id)?.used ?? 0) : 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Package className="size-4 text-primary-ink" strokeWidth={1.75} />
            {batch ? "Editar lote" : "Comprar créditos"}
          </DialogTitle>
          <DialogDescription>Cada compra vira um lote com o próprio preço. Os créditos saem do lote mais antigo primeiro.</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 space-y-4 overflow-y-auto px-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Painel" htmlFor="b-panel" error={fieldError(errors, "panel_id")}>
              <NativeSelect id="b-panel" value={v.panel_id} onChange={(e) => set("panel_id", e.target.value)}>
                {prepaid.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Nome do lote" htmlFor="b-label" error={fieldError(errors, "label")}>
              <Input id="b-label" value={v.label} placeholder="Ex.: Lote dez/26 promoção" onChange={(e) => set("label", e.target.value)} />
            </FormField>
            <FormField label="Quantidade" htmlFor="b-qty" error={fieldError(errors, "quantity_total")} hint={used ? `${used} já usados` : undefined}>
              <Input id="b-qty" type="number" min={Math.max(1, used)} value={v.quantity_total} onChange={(e) => set("quantity_total", Math.trunc(Number(e.target.value) || 0))} />
            </FormField>
            <FormField label="Preço por crédito" htmlFor="b-unit" error={fieldError(errors, "unit_cost")}>
              <MoneyInput id="b-unit" value={v.unit_cost} onChange={(x) => set("unit_cost", x)} />
            </FormField>
            <FormField label="Data da compra" htmlFor="b-date">
              <Input id="b-date" type="date" value={v.purchased_at} onChange={(e) => set("purchased_at", e.target.value)} />
            </FormField>
            <FormField label="Pago com" htmlFor="b-account">
              <NativeSelect id="b-account" value={v.account_id} onChange={(e) => set("account_id", e.target.value)}>
                {ledger.data.accounts
                  .filter((a) => a.is_active)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </NativeSelect>
            </FormField>
          </div>
          <CheckRow id="b-active" checked={v.is_active} onChange={(x) => set("is_active", x)}>
            Lote disponível para uso
          </CheckRow>
          <Summary tone="accent">
            {v.quantity_total} × {formatCurrency(parseCurrency(v.unit_cost || "0") || 0)} = <strong>{formatCurrency(total)}</strong> saindo de{" "}
            {ledger.data.accounts.find((a) => a.id === v.account_id)?.name ?? "conta"} em {formatDateBR(v.purchased_at || getTodayISO())}
          </Summary>
        </div>
        <Footer pending={pending} onCancel={() => onOpenChange(false)} onSubmit={() => run(() => saveBatch(batch?.id ?? null, v))} label={batch ? "Salvar lote" : "Registrar compra"} icon={<Package />} />
      </DialogContent>
    </Dialog>
  );
}

/* ================================================================ Fatura === */

export function InvoiceDialog({ open, onOpenChange, invoice }: { open: boolean; onOpenChange: (v: boolean) => void; invoice: InvoiceSummary | null }) {
  const ledger = useLedger();
  const bank = ledger.data.accounts.find((a) => a.kind === "bank");
  const build = (): InvoiceFormValues => ({
    id: invoice?.id ?? "",
    unit_price: numberToCurrencyInput(invoice?.unit_price ?? 0),
    amount_override: invoice?.amount_override !== null && invoice?.amount_override !== undefined ? numberToCurrencyInput(invoice.amount_override) : "",
    payment_date: invoice?.payment_date ?? getTodayISO(),
    due_date: invoice?.due_date ?? "",
    cycle_start: invoice?.cycle_start ?? getTodayISO(),
    paid: Boolean(invoice?.paid_at),
    paid_amount: numberToCurrencyInput(invoice?.paid_amount ?? invoice?.amount ?? 0),
    paid_at: invoice?.paid_at ?? getTodayISO(),
    paid_account_id: invoice?.paid_account_id ?? bank?.id ?? "",
    notes: invoice?.notes ?? "",
  });
  const [v, setV] = useState<InvoiceFormValues>(build);
  const { pending, errors, setErrors, run } = useSubmit(() => onOpenChange(false));
  const set = <K extends keyof InvoiceFormValues>(k: K, value: InvoiceFormValues[K]) => setV((p) => ({ ...p, [k]: value }));
  useEffect(() => {
    if (open) {
      setV(build());
      setErrors(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice?.id]);
  if (!invoice) return null;

  const unit = parseCurrency(v.unit_price || "0") || 0;
  const estimated = unit * invoice.credits;

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="size-4 text-primary-ink" strokeWidth={1.75} />
            Fatura {invoice.panelName}
          </DialogTitle>
          <DialogDescription>
            Ciclo {formatDateBR(invoice.cycle_start)} → {formatDateBR(invoice.cycle_end)} · {plural(invoice.credits, "crédito", "créditos")} · {plural(invoice.customers, "cliente", "clientes")}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 space-y-4 overflow-y-auto px-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Preço por crédito neste ciclo" htmlFor="i-unit" error={fieldError(errors, "unit_price")}>
              <MoneyInput id="i-unit" value={v.unit_price} onChange={(x) => set("unit_price", x)} />
            </FormField>
            <FormField label="Valor cobrado pelo painel" htmlFor="i-override" optional hint={`Calculado: ${formatCurrency(estimated)}`}>
              <MoneyInput id="i-override" value={v.amount_override} placeholder={numberToCurrencyInput(estimated)} onChange={(x) => set("amount_override", x)} />
            </FormField>
            <FormField label="Início do ciclo" htmlFor="i-start">
              <Input id="i-start" type="date" value={v.cycle_start} onChange={(e) => set("cycle_start", e.target.value)} />
            </FormField>
            <FormField label="Dia do Pix" htmlFor="i-pay">
              <Input id="i-pay" type="date" value={v.payment_date} onChange={(e) => set("payment_date", e.target.value)} />
            </FormField>
          </div>

          <CheckRow id="i-paid" checked={v.paid} onChange={(x) => set("paid", x)}>
            Fatura paga
          </CheckRow>
          {v.paid && (
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Valor pago" htmlFor="i-amount" error={fieldError(errors, "paid_amount")}>
                <MoneyInput id="i-amount" value={v.paid_amount} onChange={(x) => set("paid_amount", x)} />
              </FormField>
              <FormField label="Pago em" htmlFor="i-paid-at">
                <Input id="i-paid-at" type="date" value={v.paid_at} onChange={(e) => set("paid_at", e.target.value)} />
              </FormField>
              <FormField label="Conta" htmlFor="i-account">
                <NativeSelect id="i-account" value={v.paid_account_id} onChange={(e) => set("paid_account_id", e.target.value)}>
                  {ledger.data.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
            </div>
          )}
          <FormField label="Observação" htmlFor="i-notes" optional>
            <Input id="i-notes" value={v.notes} onChange={(e) => set("notes", e.target.value)} />
          </FormField>
          <Summary tone={v.paid ? "accent" : "default"}>
            {v.paid
              ? `Sai ${formatCurrency(parseCurrency(v.paid_amount || "0") || 0)} do caixa em ${formatDateBR(v.paid_at || getTodayISO())}. O custo de cada crédito do ciclo passa a ser o valor pago ÷ ${invoice.credits}.`
              : `A pagar: ${formatCurrency(v.amount_override ? parseCurrency(v.amount_override) : estimated)} até ${formatDateBR(v.payment_date)}.`}
          </Summary>
        </div>
        <Footer pending={pending} onCancel={() => onOpenChange(false)} onSubmit={() => run(() => saveInvoice(v))} label="Salvar fatura" icon={<Receipt />} />
      </DialogContent>
    </Dialog>
  );
}
