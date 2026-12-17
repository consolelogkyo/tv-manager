"use client";

import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, HandCoins, Pencil, Plus, Receipt, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { deleteCashEntry, deleteExpense, deleteSale, renameAccount } from "@/app/actions/finance";
import { AreaLine, CHART_COLORS, GroupedBars, StackBar } from "@/components/charts/charts";
import { LineItem, Section, StatTile } from "@/components/finance/blocks";
import { useLedger } from "@/components/finance/ledger-context";
import { CashEntryDialog, ExpenseDialog, PartnerMovementDialog } from "@/components/finance/money-dialogs";
import { SaleDialog } from "@/components/finance/sale-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MonthPicker } from "@/components/ui/month-picker";
import { PARTNERS_COUNT } from "@/lib/business";
import { formatDateBR } from "@/lib/date";
import { formatCurrency, formatPercent, plural } from "@/lib/format";
import { CASH_CATEGORY_LABEL, CHARGE_LABEL, EXPENSE_CATEGORY_LABEL } from "@/lib/labels";
import { cashForMonth, closingSnapshot, firstDataMonth, monthlySeries, resultForMonth } from "@/lib/ledger";
import { formatMonthLabel, formatMonthShort, monthOf, shiftMonth } from "@/lib/month";
import type { Expense, Sale } from "@/lib/types";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "fechamento", label: "Fechamento" },
  { id: "resultado", label: "Resultado" },
  { id: "caixa", label: "Caixa" },
  { id: "lancamentos", label: "Pagamentos" },
  { id: "despesas", label: "Despesas" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export function FinanceView() {
  const ledger = useLedger();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const currentMonth = monthOf(ledger.today);
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "fechamento") as Tab;
  const month = /^\d{4}-\d{2}$/.test(params.get("mes") ?? "") ? (params.get("mes") as string) : currentMonth;

  function go(next: { tab?: Tab; mes?: string }) {
    const sp = new URLSearchParams(params.toString());
    if (next.tab) sp.set("tab", next.tab);
    if (next.mes) sp.set("mes", next.mes);
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  }

  const markedMonths = useMemo(() => {
    const first = firstDataMonth(ledger);
    const list: string[] = [];
    for (let m = first; m <= currentMonth; m = shiftMonth(m, 1)) list.push(m);
    return list;
  }, [ledger, currentMonth]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Seções do financeiro" className="-mx-1 flex gap-1 overflow-x-auto px-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => go({ tab: t.id })}
              className={cn(
                "h-9 shrink-0 cursor-pointer rounded-lg px-3.5 text-sm font-medium transition-colors",
                tab === t.id ? "bg-primary/15 text-foreground shadow-[inset_0_0_0_1px_rgb(91_132_232/0.35)]" : "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab !== "fechamento" && (
          <MonthPicker value={month} onChange={(m) => go({ mes: m })} markedMonths={markedMonths} currentMonth={currentMonth} align="end" displayValue={formatMonthLabel(month)} className="w-52" />
        )}
      </div>

      {tab === "fechamento" && <ClosingTab />}
      {tab === "resultado" && <ResultTab month={month} />}
      {tab === "caixa" && <CashTab month={month} />}
      {tab === "lancamentos" && <SalesTab month={month} />}
      {tab === "despesas" && <ExpensesTab month={month} />}
    </div>
  );
}

/* ============================================================ Fechamento === */

function ClosingTab() {
  const ledger = useLedger();
  const closing = useMemo(() => closingSnapshot(ledger), [ledger]);
  const [movement, setMovement] = useState<{ open: boolean; kind: "reimbursement" | "withdrawal" | "contribution"; partnerId: string; suggested?: number }>({
    open: false,
    kind: "withdrawal",
    partnerId: "",
  });
  const [, startTransition] = useTransition();

  function rename(id: string, current: string) {
    const name = window.prompt("Nome do sócio / conta", current);
    if (!name || name === current) return;
    startTransition(async () => {
      const r = await renameAccount(id, name);
      if (r.ok) toast.success(r.message);
      else toast.error(r.error);
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
      <Section title="Quanto dá para dividir hoje" info="available" description={`Posição em ${formatDateBR(ledger.today)}`}>
        <div className="mb-4 rounded-xl border border-primary/25 bg-primary/10 px-4 py-4">
          <p className="text-xs text-muted-foreground">Livre para dividir</p>
          <p className={cn("text-4xl font-semibold tracking-tight tabular-nums", closing.available < 0 && "text-destructive")}>{formatCurrency(closing.available)}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {closing.available > 0 ? `${formatCurrency(closing.perPartner)} para cada sócio (${PARTNERS_COUNT})` : "Nada a dividir: os compromissos consomem todo o saldo."}
          </p>
        </div>
        <div className="divide-y divide-border">
          <LineItem label="Saldo na conta" value={formatCurrency(closing.bankBalance)} strong info="cash" />
          <LineItem label="− Faturas de painel a pagar" value={formatCurrency(-closing.invoicesDue)} indent info="invoicesDue" />
          {closing.invoicesList.map((i) => (
            <LineItem key={i.id} label={`${i.panelName} · ${i.credits} créd. · Pix ${formatDateBR(i.payment_date)}${i.status === "open" ? " (ciclo aberto)" : ""}`} value={formatCurrency(-i.amount)} indent muted />
          ))}
          <LineItem label="− Aportes a devolver" value={formatCurrency(-closing.partnersOwed)} indent info="partnerOwed" />
          <LineItem label="− Reserva p/ créditos já vendidos" value={formatCurrency(-closing.reserve)} indent info="reserve" />
          {closing.reserveItems.slice(0, 6).map((r) => (
            <LineItem key={r.customer.id} label={`${r.customer.name} · ${plural(r.months, "mês", "meses")} · ${r.panelName}`} value={formatCurrency(-r.amount)} indent muted />
          ))}
          <LineItem label="= Livre para dividir" value={formatCurrency(closing.available)} strong tone={closing.available >= 0 ? "good" : "bad"} />
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          Fora da conta: {formatCurrency(closing.stockValue)} em créditos pré-pagos no estoque e {formatCurrency(closing.deferredRevenue)} de receita antecipada (planos longos que pertencem aos próximos meses).
        </p>
      </Section>

      <Section title="Sócios" description="Aportes, devoluções e retiradas" action={
        <Button size="sm" variant="outline" onClick={() => setMovement({ open: true, kind: "withdrawal", partnerId: "" })}>
          <Users /> Movimentar
        </Button>
      }>
        <ul className="space-y-3">
          {closing.partners.map((p) => (
            <li key={p.account.id} className="rounded-xl border border-border p-3.5">
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => rename(p.account.id, p.account.name)} className="flex cursor-pointer items-center gap-1.5 font-medium hover:underline" title="Renomear">
                  {p.account.name} <Pencil className="size-3 text-subtle-foreground" />
                </button>
                {p.owed > 0 ? <Badge variant="warning">a devolver {formatCurrency(p.owed)}</Badge> : <Badge variant="success">sem pendência</Badge>}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Retiradas de lucro: {formatCurrency(p.withdrawn)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {p.owed > 0 && (
                  <Button size="sm" variant="outline" onClick={() => setMovement({ open: true, kind: "reimbursement", partnerId: p.account.id, suggested: p.owed })}>
                    Devolver {formatCurrency(p.owed)}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => setMovement({ open: true, kind: "withdrawal", partnerId: p.account.id, suggested: closing.perPartner || undefined })}>
                  Registrar retirada
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <PartnerMovementDialog
        open={movement.open}
        onOpenChange={(o) => setMovement((m) => ({ ...m, open: o }))}
        kind={movement.kind}
        partnerId={movement.partnerId}
        suggested={movement.suggested}
      />
    </div>
  );
}

/* ============================================================= Resultado === */

function ResultTab({ month }: { month: string }) {
  const ledger = useLedger();
  const r = useMemo(() => resultForMonth(ledger, month), [ledger, month]);
  const series = useMemo(() => {
    const all = monthlySeries(ledger, 12);
    const first = firstDataMonth(ledger);
    return all.filter((s) => s.month >= first);
  }, [ledger]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Receita" value={formatCurrency(r.revenue)} detail={`${formatCurrency(r.revenueNew)} novos · ${formatCurrency(r.revenueRenewal)} renovações`} />
        <StatTile label="Custos" value={formatCurrency(r.costs)} detail={`${plural(r.creditCount, "crédito", "créditos")} no mês`} />
        <StatTile label="Lucro" value={formatCurrency(r.profit)} tone={r.profit < 0 ? "bad" : "good"} detail={r.margin !== null ? `Margem ${formatPercent(r.margin, 0)}` : "Sem receita"} />
        <StatTile label="Por sócio" value={formatCurrency(r.perPartner)} detail="Lucro do mês ÷ 2 (competência)" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <Section title={`Demonstrativo · ${formatMonthLabel(month)}`} info="result">
          <div className="divide-y divide-border">
            <LineItem label="Receita do mês" value={formatCurrency(r.revenue)} strong />
            <LineItem label="Clientes novos" value={formatCurrency(r.revenueNew)} indent muted />
            <LineItem label="Renovações" value={formatCurrency(r.revenueRenewal)} indent muted />
            <LineItem label="− Comissão do revendedor" value={formatCurrency(-r.commissions)} />
            <LineItem label="− Créditos de clientes pagantes" value={formatCurrency(-r.creditsByClass.paying)} />
            <LineItem label="− Créditos família e cortesia" value={formatCurrency(-r.creditsByClass.free)} info="chargeType" />
            <LineItem label="− Créditos operacionais (trocas, testes, ajustes)" value={formatCurrency(-r.creditsByClass.operational)} />
            {r.creditsByPanel.map((p) => (
              <LineItem key={p.panelId} label={`${p.name}: ${p.credits.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} créd.`} value={formatCurrency(-p.cost)} indent muted />
            ))}
            <LineItem label="− Outras despesas" value={formatCurrency(-r.expenses)} />
            {r.expensesByCategory.map((e) => (
              <LineItem key={e.category} label={EXPENSE_CATEGORY_LABEL[e.category]} value={formatCurrency(-e.amount)} indent muted />
            ))}
            <LineItem label="= Lucro" value={formatCurrency(r.profit)} strong tone={r.profit >= 0 ? "good" : "bad"} />
          </div>
          {r.deferredOut > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              Neste mês entraram {formatCurrency(r.deferredOut)} que pertencem aos próximos meses (planos longos). Eles aparecem no resultado de cada mês, não todos agora.
            </p>
          )}
        </Section>

        <div className="space-y-6">
          <Section title="Para onde foi a receita">
            <StackBar
              formatFull={formatCurrency}
              data={[
                { key: "credits", label: "Créditos", value: r.credits, color: CHART_COLORS.orange },
                { key: "comm", label: "Comissões", value: r.commissions, color: CHART_COLORS.blue },
                { key: "exp", label: "Despesas", value: r.expenses, color: CHART_COLORS.gray },
                { key: "profit", label: "Lucro", value: Math.max(0, r.profit), color: CHART_COLORS.aqua },
              ]}
            />
          </Section>
          <Section title="Evolução" description="Receita e custos por mês">
            <GroupedBars
              data={series.map((s) => ({
                label: formatMonthShort(s.month),
                values: { revenue: s.revenue, costs: s.costs },
                extra: [{ label: "Lucro", value: formatCurrency(s.profit) }],
              }))}
              series={[
                { key: "revenue", name: "Receita", color: CHART_COLORS.blue },
                { key: "costs", name: "Custos", color: CHART_COLORS.orange },
              ]}
              formatFull={formatCurrency}
            />
          </Section>
        </div>
      </div>
    </div>
  );
}

/* ================================================================= Caixa === */

function CashTab({ month }: { month: string }) {
  const ledger = useLedger();
  const c = useMemo(() => cashForMonth(ledger, month), [ledger, month]);
  const series = useMemo(() => monthlySeries(ledger, 12).filter((s) => s.month >= firstDataMonth(ledger)), [ledger]);
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function remove(id: string) {
    if (!window.confirm("Excluir este lançamento do caixa?")) return;
    startTransition(async () => {
      const r = await deleteCashEntry(id);
      if (r.ok) toast.success(r.message);
      else toast.error(r.error);
    });
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Saldo inicial" value={formatCurrency(c.opening)} />
        <StatTile label="Entradas" value={formatCurrency(c.inflow)} tone="good" />
        <StatTile label="Saídas" value={formatCurrency(c.outflow)} tone={c.outflow < 0 ? "bad" : undefined} />
        <StatTile label="Saldo final" value={formatCurrency(c.closing)} info="cash" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Section
          title={`Extrato · ${formatMonthLabel(month)}`}
          description="Conta principal"
          action={
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
              <Plus /> Lançamento
            </Button>
          }
          bodyClassName="px-2 sm:px-3"
        >
          {c.entries.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">Sem movimento neste mês.</p>
          ) : (
            <ul className="divide-y divide-border">
              {c.entries.map((e) => {
                const manual = !e.sale_id && !e.batch_id && !e.invoice_id && !e.expense_id;
                return (
                  <li key={e.id} className="group flex items-center gap-3 px-2 py-2.5">
                    <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", e.amount >= 0 ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive")}>
                      {e.amount >= 0 ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{e.description}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateBR(e.entry_date)} · {CASH_CATEGORY_LABEL[e.category]}
                      </p>
                    </div>
                    <span className={cn("text-sm font-medium tabular-nums", e.amount >= 0 ? "text-success" : "text-foreground")}>
                      {e.amount >= 0 ? "+" : ""}
                      {formatCurrency(e.amount)}
                    </span>
                    {manual && (
                      <Button size="icon-sm" variant="ghost" className="opacity-50 group-hover:opacity-100" aria-label="Excluir lançamento" disabled={pending} onClick={() => remove(e.id)}>
                        <Trash2 />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <div className="space-y-6">
          <Section title="Por categoria">
            <ul className="space-y-2 text-sm">
              {c.byCategory.map((b) => (
                <li key={b.category} className="flex justify-between gap-3">
                  <span className="text-muted-foreground">{CASH_CATEGORY_LABEL[b.category]}</span>
                  <span className={cn("tabular-nums", b.amount >= 0 ? "text-success" : "")}>{formatCurrency(b.amount)}</span>
                </li>
              ))}
              {c.byCategory.length === 0 && <li className="text-muted-foreground">—</li>}
            </ul>
          </Section>
          <Section title="Entradas × saídas">
            <GroupedBars
              height={180}
              data={series.map((s) => ({ label: formatMonthShort(s.month), values: { in: s.cashIn, out: s.cashOut }, extra: [{ label: "Saldo final", value: formatCurrency(s.balance) }] }))}
              series={[
                { key: "in", name: "Entradas", color: CHART_COLORS.blue },
                { key: "out", name: "Saídas", color: CHART_COLORS.orange },
              ]}
              formatFull={formatCurrency}
            />
          </Section>
          <Section title="Saldo ao fim do mês">
            <AreaLine name="Saldo ao fim do mês" data={series.map((s) => ({ label: formatMonthShort(s.month), value: s.balance }))} formatFull={formatCurrency} height={160} />
          </Section>
        </div>
      </div>
      <CashEntryDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

/* ============================================================ Pagamentos === */

function SalesTab({ month }: { month: string }) {
  const ledger = useLedger();
  const sales = useMemo(() => ledger.data.sales.filter((s) => monthOf(s.paid_at) === month).sort((a, b) => b.paid_at.localeCompare(a.paid_at)), [ledger, month]);
  const [dialog, setDialog] = useState<{ open: boolean; sale: Sale | null }>({ open: false, sale: null });
  const [pending, startTransition] = useTransition();
  const total = sales.reduce((s, x) => s + x.gross_amount, 0);
  const commission = sales.reduce((s, x) => s + x.commission_amount, 0);

  function remove(s: Sale) {
    if (!window.confirm(`Excluir o pagamento de ${s.customer_name}? Os créditos ligados a ele também serão excluídos.`)) return;
    startTransition(async () => {
      const r = await deleteSale(s.id, true);
      if (r.ok) toast.success(r.message);
      else toast.error(r.error);
    });
  }

  return (
    <Section
      title={`Pagamentos recebidos · ${formatMonthLabel(month)}`}
      description={`${plural(sales.length, "lançamento", "lançamentos")} · ${formatCurrency(total)} bruto${commission ? ` · ${formatCurrency(commission)} de comissão` : ""}`}
      action={
        <Button size="sm" onClick={() => setDialog({ open: true, sale: null })}>
          <HandCoins /> Lançar pagamento
        </Button>
      }
      bodyClassName="px-2 sm:px-3"
    >
      {sales.length === 0 ? (
        <p className="px-3 py-8 text-center text-sm text-muted-foreground">Nenhum pagamento neste mês.</p>
      ) : (
        <ul className="divide-y divide-border">
          {sales.map((s) => (
            <li key={s.id} className="group flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-2.5">
              <span className="w-12 text-xs text-subtle-foreground tabular-nums">{formatDateBR(s.paid_at).slice(0, 5)}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{s.customer_name}</p>
                <p className="text-xs text-muted-foreground">
                  {s.kind === "new" ? "Entrada" : "Renovação"} · {s.months} {s.months === 1 ? "mês" : "meses"} · {plural(s.screens, "tela", "telas")}
                  {s.is_reseller && " · revendedor"}
                </p>
              </div>
              {s.charge_type !== "paid" && <Badge>{CHARGE_LABEL[s.charge_type]}</Badge>}
              <span className="text-sm font-medium tabular-nums">{formatCurrency(s.gross_amount)}</span>
              <span className="flex gap-0.5 opacity-50 group-hover:opacity-100">
                <Button size="icon-sm" variant="ghost" aria-label="Corrigir" onClick={() => setDialog({ open: true, sale: s })}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Excluir" disabled={pending} onClick={() => remove(s)}>
                  <Trash2 />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <SaleDialog open={dialog.open} onOpenChange={(o) => setDialog((d) => ({ ...d, open: o }))} sale={dialog.sale} />
    </Section>
  );
}

/* ============================================================== Despesas === */

function ExpensesTab({ month }: { month: string }) {
  const ledger = useLedger();
  const expenses = useMemo(() => ledger.data.expenses.filter((x) => x.reference_month === month), [ledger, month]);
  const [dialog, setDialog] = useState<{ open: boolean; expense: Expense | null }>({ open: false, expense: null });
  const [pending, startTransition] = useTransition();

  function remove(x: Expense) {
    if (!window.confirm(`Excluir a despesa "${x.title}"?`)) return;
    startTransition(async () => {
      const r = await deleteExpense(x.id);
      if (r.ok) toast.success(r.message);
      else toast.error(r.error);
    });
  }

  return (
    <Section
      title={`Despesas · ${formatMonthLabel(month)}`}
      description="Créditos não entram aqui: eles têm controle próprio em Créditos."
      action={
        <Button size="sm" onClick={() => setDialog({ open: true, expense: null })}>
          <Receipt /> Nova despesa
        </Button>
      }
      bodyClassName="px-2 sm:px-3"
    >
      {expenses.length === 0 ? (
        <p className="px-3 py-8 text-center text-sm text-muted-foreground">Nenhuma despesa neste mês.</p>
      ) : (
        <ul className="divide-y divide-border">
          {expenses.map((x) => (
            <li key={x.id} className="group flex items-center gap-3 px-2 py-2.5">
              <span className="w-12 text-xs text-subtle-foreground tabular-nums">{formatDateBR(x.expense_date).slice(0, 5)}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{x.title}</p>
                <p className="text-xs text-muted-foreground">{EXPENSE_CATEGORY_LABEL[x.category]}</p>
              </div>
              <span className="text-sm font-medium tabular-nums">{formatCurrency(x.amount)}</span>
              <span className="flex gap-0.5 opacity-50 group-hover:opacity-100">
                <Button size="icon-sm" variant="ghost" aria-label="Editar" onClick={() => setDialog({ open: true, expense: x })}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Excluir" disabled={pending} onClick={() => remove(x)}>
                  <Trash2 />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <ExpenseDialog open={dialog.open} onOpenChange={(o) => setDialog((d) => ({ ...d, open: o }))} expense={dialog.expense} />
    </Section>
  );
}
