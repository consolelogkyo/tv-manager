"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Coins, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { saveUsage } from "@/app/actions/finance";
import { useLedger } from "@/components/finance/ledger-context";
import { CheckRow, MoneyInput, Segmented, Summary, fieldError } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { creditsPerMonth } from "@/lib/business";
import { addMonthsISO, formatDateBR, getTodayISO } from "@/lib/date";
import { formatCurrency, numberToCurrencyInput, parseCurrency, plural } from "@/lib/format";
import type { UsageFormValues } from "@/lib/finance-validations";
import { BILLING_LABEL, USAGE_KIND_LABEL } from "@/lib/labels";
import type { CreditUsage, UsageKind } from "@/lib/types";

type Errors = Record<string, string[] | undefined> | undefined;

export type UsagePreset = {
  kind?: UsageKind;
  customerId?: string | null;
  panelId?: string | null;
};

const KIND_OPTIONS: UsageKind[] = ["panel_renewal", "renewal", "activation", "migration", "test", "adjustment", "other"];

const KIND_HINT: Partial<Record<UsageKind, string>> = {
  panel_renewal: "Cliente já pagou; só renovou no painel (ex.: trimestral cadastrado mês a mês).",
  adjustment: "Corrige o estoque: positivo baixa créditos, negativo devolve ao estoque.",
  test: "Teste grátis para possível cliente.",
  migration: "Crédito gasto ao trocar o cliente de painel.",
};

/** Registrar um consumo de crédito avulso (ou corrigir um existente). */
export function UsageDialog({
  open,
  onOpenChange,
  preset,
  usage,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  preset?: UsagePreset;
  usage?: CreditUsage | null;
}) {
  const ledger = useLedger();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Errors>();

  const build = (): UsageFormValues => {
    const customer = ledger.customerById.get(usage?.customer_id ?? preset?.customerId ?? "");
    const panelId = usage?.panel_id ?? preset?.panelId ?? customer?.panel_id ?? ledger.panels.find((p) => p.is_active)?.id ?? "";
    const panel = ledger.panelById.get(panelId);
    const screens = usage?.screens ?? customer?.screens ?? 1;
    const kind = usage?.kind ?? preset?.kind ?? "panel_renewal";
    const today = getTodayISO();
    const base = customer?.panel_expires_at && customer.panel_expires_at >= today ? customer.panel_expires_at : today;
    return {
      replace_id: usage?.id ?? "",
      sale_id: usage?.sale_id ?? "",
      panel_id: panelId,
      customer_id: customer?.id ?? "",
      customer_name: usage?.customer_name ?? "",
      kind,
      credits: usage?.credits ?? (panel ? creditsPerMonth(screens, panel.screens_per_credit) : 1),
      screens,
      panel_months: usage?.panel_months ?? 1,
      used_at: usage?.used_at ?? today,
      panel_expires_at: usage?.panel_expires_at ?? (customer && kind !== "adjustment" ? addMonthsISO(base, 1) : ""),
      batch_id: usage?.batch_id ?? "",
      unit_cost: usage?.unit_cost !== null && usage?.unit_cost !== undefined && !usage.batch_id ? numberToCurrencyInput(usage.unit_cost) : "",
      move_customer: false,
      notes: usage?.notes ?? "",
    };
  };
  const [v, setV] = useState<UsageFormValues>(build);
  const set = <K extends keyof UsageFormValues>(k: K, value: UsageFormValues[K]) => setV((p) => ({ ...p, [k]: value }));

  useEffect(() => {
    if (open) {
      setV(build());
      setErrors(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, usage?.id, preset?.customerId, preset?.kind, preset?.panelId]);

  const panel = ledger.panels.find((p) => p.id === v.panel_id) ?? null;
  const customer = ledger.customerById.get(v.customer_id);
  const customers = useMemo(() => [...ledger.data.customers].sort((a, b) => a.name.localeCompare(b.name)), [ledger.data.customers]);
  const batches = panel ? panel.batches.filter((b) => b.is_active && (b.remaining > 0 || b.id === v.batch_id)) : [];
  const unit =
    v.unit_cost !== ""
      ? parseCurrency(v.unit_cost)
      : panel?.billing_model === "postpaid"
        ? (panel.openInvoice?.unit_price ?? panel.credit_cost)
        : (batches.find((b) => b.id === v.batch_id) ?? batches[0])?.unit_cost ?? panel?.credit_cost ?? 0;

  function submit() {
    startTransition(async () => {
      const result = await saveUsage(v);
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
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Coins className="size-4 text-primary-ink" strokeWidth={1.75} />
            {usage ? "Corrigir consumo de crédito" : "Registrar crédito gasto"}
          </DialogTitle>
          <DialogDescription>Todo crédito gasto no painel entra aqui: é o que faz o custo e o estoque baterem.</DialogDescription>
        </DialogHeader>

        <div className="-mx-1 space-y-4 overflow-y-auto px-1">
          <FormField label="Motivo" htmlFor="u-kind" hint={KIND_HINT[v.kind]}>
            <NativeSelect id="u-kind" value={v.kind} onChange={(e) => set("kind", e.target.value as UsageKind)}>
              {KIND_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {USAGE_KIND_LABEL[k]}
                </option>
              ))}
            </NativeSelect>
          </FormField>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Painel" htmlFor="u-panel" error={fieldError(errors, "panel_id")}>
              <NativeSelect id="u-panel" value={v.panel_id} onChange={(e) => setV((p) => ({ ...p, panel_id: e.target.value, batch_id: "" }))}>
                {ledger.panels
                  .filter((p) => p.is_active || p.id === v.panel_id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {BILLING_LABEL[p.billing_model]}
                    </option>
                  ))}
              </NativeSelect>
            </FormField>
            <FormField label="Cliente" htmlFor="u-customer" optional>
              <NativeSelect id="u-customer" value={v.customer_id} onChange={(e) => set("customer_id", e.target.value)}>
                <option value="">Nenhum</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            {!v.customer_id && v.kind !== "adjustment" && (
              <FormField label="Nome (sem cadastro)" htmlFor="u-name" optional className="sm:col-span-2">
                <Input id="u-name" value={v.customer_name} onChange={(e) => set("customer_name", e.target.value)} />
              </FormField>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label="Créditos" htmlFor="u-credits" error={fieldError(errors, "credits")}>
              <Input id="u-credits" type="number" value={v.credits} min={v.kind === "adjustment" ? -1000 : 1} onChange={(e) => set("credits", Math.trunc(Number(e.target.value) || 0))} />
            </FormField>
            <FormField label="Data" htmlFor="u-date">
              <Input id="u-date" type="date" value={v.used_at} onChange={(e) => set("used_at", e.target.value)} />
            </FormField>
            <FormField label="Meses no painel" htmlFor="u-months">
              <NativeSelect id="u-months" value={v.panel_months} onChange={(e) => set("panel_months", Number(e.target.value))}>
                {[1, 2, 3, 6, 12].map((m) => (
                  <option key={m} value={m}>
                    {m} {m === 1 ? "mês" : "meses"}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>

          {v.customer_id && v.kind !== "adjustment" && (
            <FormField label="Válido no painel até" htmlFor="u-pexp" optional info="panelExpiry">
              <Input id="u-pexp" type="date" value={v.panel_expires_at} onChange={(e) => set("panel_expires_at", e.target.value)} />
            </FormField>
          )}

          {panel?.billing_model === "prepaid" && v.credits > 0 && (
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Origem do crédito</p>
              <Segmented
                name="Origem"
                size="sm"
                value={v.unit_cost !== "" ? "__custom" : v.batch_id || "__auto"}
                onChange={(x) =>
                  x === "__custom"
                    ? setV((p) => ({ ...p, batch_id: "", unit_cost: numberToCurrencyInput(panel.credit_cost) }))
                    : setV((p) => ({ ...p, batch_id: x === "__auto" ? "" : x, unit_cost: "" }))
                }
                options={[
                  { value: "__auto", label: "Lote mais antigo" },
                  ...batches.map((b) => ({ value: b.id, label: b.label, hint: `${formatCurrency(b.unit_cost)} · ${b.remaining} rest.` })),
                  { value: "__custom", label: "Custo avulso" },
                ]}
              />
            </div>
          )}
          {(v.unit_cost !== "" || panel?.billing_model === "postpaid") && (
            <FormField
              label={panel?.billing_model === "postpaid" ? "Preço fixo por crédito" : "Custo por crédito"}
              htmlFor="u-unit"
              optional={panel?.billing_model === "postpaid"}
              hint={panel?.billing_model === "postpaid" ? "Vazio = preço da fatura do ciclo." : undefined}
            >
              <MoneyInput id="u-unit" value={v.unit_cost} onChange={(x) => set("unit_cost", x)} placeholder="Preço da fatura" />
            </FormField>
          )}

          {customer && panel && customer.panel_id !== panel.id && v.kind !== "adjustment" && (
            <CheckRow id="u-move" checked={v.move_customer} onChange={(x) => set("move_customer", x)}>
              Mover {customer.name} para o painel {panel.name}
            </CheckRow>
          )}

          <FormField label="Observação" htmlFor="u-notes" optional>
            <Input id="u-notes" value={v.notes} maxLength={500} onChange={(e) => set("notes", e.target.value)} />
          </FormField>

          {panel && (
            <Summary tone="accent">
              {v.credits < 0
                ? `Devolve ${plural(Math.abs(v.credits), "crédito", "créditos")} ao estoque de ${panel.name}.`
                : `${plural(v.credits, "crédito", "créditos")} em ${panel.name} · custo ≈ ${formatCurrency(unit * v.credits)}${
                    panel.billing_model === "postpaid" ? " (entra na fatura do ciclo)" : ""
                  }`}
              {v.panel_expires_at && v.kind !== "adjustment" && <span className="block text-muted-foreground">Validade no painel: {formatDateBR(v.panel_expires_at)}</span>}
            </Summary>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={submit} disabled={pending || !v.panel_id || v.credits === 0}>
            {pending ? <Loader2 className="animate-spin" /> : <Coins />}
            {usage ? "Salvar" : "Registrar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
