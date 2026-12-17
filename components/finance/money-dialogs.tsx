"use client";

import { useEffect, useState, useTransition } from "react";
import { ArrowDownLeft, Loader2, Receipt, Users } from "lucide-react";
import { toast } from "sonner";
import { addCashEntry, partnerMovement, saveExpense } from "@/app/actions/finance";
import { useLedger } from "@/components/finance/ledger-context";
import { MoneyInput, Segmented, Summary, fieldError } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { getTodayISO } from "@/lib/date";
import type { CashEntryFormValues, ExpenseFormValues, PartnerMovementValues } from "@/lib/finance-validations";
import { formatCurrency, numberToCurrencyInput, parseCurrency } from "@/lib/format";
import { EXPENSE_CATEGORY_LABEL, MANUAL_CASH_LABEL } from "@/lib/labels";
import { EXPENSE_CATEGORIES, MANUAL_CASH_CATEGORIES, type ActionResult, type Expense } from "@/lib/types";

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

function Footer({ pending, onCancel, onSubmit, label }: { pending: boolean; onCancel: () => void; onSubmit: () => void; label: string }) {
  return (
    <DialogFooter>
      <Button variant="outline" onClick={onCancel} disabled={pending}>
        Cancelar
      </Button>
      <Button onClick={onSubmit} disabled={pending}>
        {pending && <Loader2 className="animate-spin" />}
        {label}
      </Button>
    </DialogFooter>
  );
}

/* ============================================================== Despesa === */

export function ExpenseDialog({ open, onOpenChange, expense }: { open: boolean; onOpenChange: (v: boolean) => void; expense?: Expense | null }) {
  const ledger = useLedger();
  const bank = ledger.data.accounts.find((a) => a.kind === "bank");
  const build = (): ExpenseFormValues => {
    const date = expense?.expense_date ?? getTodayISO();
    return {
      title: expense?.title ?? "",
      category: expense?.category ?? "other",
      amount: expense ? numberToCurrencyInput(expense.amount) : "",
      expense_date: date,
      reference_month: expense?.reference_month ?? date.slice(0, 7),
      account_id: expense?.account_id ?? bank?.id ?? "",
      panel_id: expense?.panel_id ?? "",
      customer_id: expense?.customer_id ?? "",
      notes: expense?.notes ?? "",
    };
  };
  const [v, setV] = useState<ExpenseFormValues>(build);
  const { pending, errors, setErrors, run } = useSubmit(() => onOpenChange(false));
  const set = <K extends keyof ExpenseFormValues>(k: K, value: ExpenseFormValues[K]) => setV((p) => ({ ...p, [k]: value }));
  useEffect(() => {
    if (open) {
      setV(build());
      setErrors(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, expense?.id]);

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="size-4 text-primary-ink" strokeWidth={1.75} />
            {expense ? "Editar despesa" : "Nova despesa"}
          </DialogTitle>
          <DialogDescription>Gastos fora os créditos: chip, licença de app, divulgação…</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 space-y-4 overflow-y-auto px-1">
          <FormField label="Descrição" htmlFor="x-title" error={fieldError(errors, "title")}>
            <Input id="x-title" value={v.title} maxLength={120} onChange={(e) => set("title", e.target.value)} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Categoria" htmlFor="x-cat">
              <NativeSelect id="x-cat" value={v.category} onChange={(e) => set("category", e.target.value as ExpenseFormValues["category"])}>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {EXPENSE_CATEGORY_LABEL[c]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Valor" htmlFor="x-amount" error={fieldError(errors, "amount")}>
              <MoneyInput id="x-amount" value={v.amount} onChange={(x) => set("amount", x)} />
            </FormField>
            <FormField label="Data do pagamento" htmlFor="x-date">
              <Input
                id="x-date"
                type="date"
                value={v.expense_date}
                onChange={(e) => setV((p) => ({ ...p, expense_date: e.target.value, reference_month: e.target.value.slice(0, 7) || p.reference_month }))}
              />
            </FormField>
            <FormField label="Pago com" htmlFor="x-account">
              <NativeSelect id="x-account" value={v.account_id} onChange={(e) => set("account_id", e.target.value)}>
                {ledger.data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>
          <FormField label="Observação" htmlFor="x-notes" optional>
            <Input id="x-notes" value={v.notes} onChange={(e) => set("notes", e.target.value)} />
          </FormField>
        </div>
        <Footer pending={pending} onCancel={() => onOpenChange(false)} onSubmit={() => run(() => saveExpense(expense?.id ?? null, v))} label="Salvar despesa" />
      </DialogContent>
    </Dialog>
  );
}

/* ========================================================= Caixa manual === */

export function CashEntryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const ledger = useLedger();
  const bank = ledger.data.accounts.find((a) => a.kind === "bank");
  const build = (): CashEntryFormValues => ({
    account_id: bank?.id ?? "",
    entry_date: getTodayISO(),
    direction: "in",
    amount: "",
    category: "interest",
    description: "Rendimento da conta",
  });
  const [v, setV] = useState<CashEntryFormValues>(build);
  const { pending, errors, setErrors, run } = useSubmit(() => onOpenChange(false));
  const set = <K extends keyof CashEntryFormValues>(k: K, value: CashEntryFormValues[K]) => setV((p) => ({ ...p, [k]: value }));
  useEffect(() => {
    if (open) {
      setV(build());
      setErrors(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowDownLeft className="size-4 text-primary-ink" strokeWidth={1.75} />
            Lançamento no caixa
          </DialogTitle>
          <DialogDescription>Rendimento, tarifa ou ajuste para o saldo bater com o extrato do banco.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Segmented
            name="Direção"
            value={v.direction}
            onChange={(d) => set("direction", d)}
            options={[
              { value: "in", label: "Entrada" },
              { value: "out", label: "Saída" },
            ]}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Tipo" htmlFor="m-cat">
              <NativeSelect
                id="m-cat"
                value={v.category}
                onChange={(e) => {
                  const c = e.target.value as CashEntryFormValues["category"];
                  setV((p) => ({ ...p, category: c, description: c === "interest" ? "Rendimento da conta" : p.description === "Rendimento da conta" ? "" : p.description }));
                }}
              >
                {MANUAL_CASH_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {MANUAL_CASH_LABEL[c]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Valor" htmlFor="m-amount" error={fieldError(errors, "amount")}>
              <MoneyInput id="m-amount" value={v.amount} onChange={(x) => set("amount", x)} />
            </FormField>
            <FormField label="Data" htmlFor="m-date">
              <Input id="m-date" type="date" value={v.entry_date} onChange={(e) => set("entry_date", e.target.value)} />
            </FormField>
            <FormField label="Conta" htmlFor="m-account">
              <NativeSelect id="m-account" value={v.account_id} onChange={(e) => set("account_id", e.target.value)}>
                {ledger.data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>
          <FormField label="Descrição" htmlFor="m-desc" error={fieldError(errors, "description")}>
            <Input id="m-desc" value={v.description} maxLength={200} onChange={(e) => set("description", e.target.value)} />
          </FormField>
        </div>
        <Footer pending={pending} onCancel={() => onOpenChange(false)} onSubmit={() => run(() => addCashEntry(v))} label="Lançar" />
      </DialogContent>
    </Dialog>
  );
}

/* ================================================================ Sócios === */

const PARTNER_TEXT: Record<PartnerMovementValues["kind"], { title: string; hint: string }> = {
  reimbursement: { title: "Devolver aporte", hint: "O caixa devolve ao sócio o que ele colocou do próprio bolso." },
  withdrawal: { title: "Retirada de lucro", hint: "Dinheiro que o sócio tirou como lucro." },
  contribution: { title: "Aporte", hint: "O sócio coloca dinheiro do próprio bolso no caixa." },
};

export function PartnerMovementDialog({
  open,
  onOpenChange,
  kind,
  partnerId,
  suggested,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  kind: PartnerMovementValues["kind"];
  partnerId: string;
  suggested?: number;
}) {
  const ledger = useLedger();
  const partners = ledger.data.accounts.filter((a) => a.kind === "partner");
  const build = (): PartnerMovementValues => ({
    kind,
    partner_account_id: partnerId || partners[0]?.id || "",
    amount: suggested ? numberToCurrencyInput(suggested) : "",
    entry_date: getTodayISO(),
  });
  const [v, setV] = useState<PartnerMovementValues>(build);
  const { pending, errors, setErrors, run } = useSubmit(() => onOpenChange(false));
  useEffect(() => {
    if (open) {
      setV(build());
      setErrors(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, partnerId, suggested]);
  const text = PARTNER_TEXT[v.kind];

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="size-4 text-primary-ink" strokeWidth={1.75} />
            {text.title}
          </DialogTitle>
          <DialogDescription>{text.hint}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Segmented
            name="Tipo"
            value={v.kind}
            onChange={(k) => setV((p) => ({ ...p, kind: k }))}
            options={[
              { value: "reimbursement", label: "Devolver aporte" },
              { value: "withdrawal", label: "Retirada" },
              { value: "contribution", label: "Aporte" },
            ]}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Sócio" htmlFor="pm-partner">
              <NativeSelect id="pm-partner" value={v.partner_account_id} onChange={(e) => setV((p) => ({ ...p, partner_account_id: e.target.value }))}>
                {partners.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Valor" htmlFor="pm-amount" error={fieldError(errors, "amount")}>
              <MoneyInput id="pm-amount" value={v.amount} onChange={(x) => setV((p) => ({ ...p, amount: x }))} />
            </FormField>
            <FormField label="Data" htmlFor="pm-date">
              <Input id="pm-date" type="date" value={v.entry_date} onChange={(e) => setV((p) => ({ ...p, entry_date: e.target.value }))} />
            </FormField>
          </div>
          {v.amount && (
            <Summary tone="accent">
              {v.kind === "contribution" ? "Entra" : "Sai"} {formatCurrency(parseCurrency(v.amount) || 0)} {v.kind === "contribution" ? "na" : "da"} conta principal.
            </Summary>
          )}
        </div>
        <Footer pending={pending} onCancel={() => onOpenChange(false)} onSubmit={() => run(() => partnerMovement(v))} label="Registrar" />
      </DialogContent>
    </Dialog>
  );
}
