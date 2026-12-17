"use client";

import { useMemo, useState, useTransition } from "react";
import { Coins, Package, Pencil, Plus, Receipt, Server, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteBatch, deleteUsage, openCurrentInvoice } from "@/app/actions/finance";
import { CHART_COLORS, GroupedBars, Meter } from "@/components/charts/charts";
import { BatchDialog, InvoiceDialog, PanelDialog } from "@/components/credits/credit-dialogs";
import { Section } from "@/components/finance/blocks";
import { useLedger } from "@/components/finance/ledger-context";
import { UsageDialog } from "@/components/finance/usage-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDateBR } from "@/lib/date";
import { formatCurrency, plural } from "@/lib/format";
import { BILLING_LABEL, USAGE_KIND_LABEL } from "@/lib/labels";
import type { InvoiceStatus, InvoiceSummary, PanelSummary, UsageWithCost } from "@/lib/ledger";
import { formatMonthLabel, formatMonthShort, monthOf, shiftMonth } from "@/lib/month";
import type { CreditBatch, Panel } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS: Record<InvoiceStatus, { label: string; variant: "default" | "warning" | "danger" | "success" | "accent" }> = {
  open: { label: "Ciclo aberto", variant: "accent" },
  to_pay: { label: "A pagar", variant: "warning" },
  overdue: { label: "Atrasada", variant: "danger" },
  paid: { label: "Paga", variant: "success" },
};

const PANEL_COLORS = [CHART_COLORS.blue, CHART_COLORS.orange, CHART_COLORS.aqua];

export function CreditsView() {
  const ledger = useLedger();
  const [panelDialog, setPanelDialog] = useState<{ open: boolean; panel: Panel | null }>({ open: false, panel: null });
  const [batchDialog, setBatchDialog] = useState<{ open: boolean; batch: CreditBatch | null; panelId?: string }>({ open: false, batch: null });
  const [invoice, setInvoice] = useState<InvoiceSummary | null>(null);
  const [usageDialog, setUsageDialog] = useState<{ open: boolean; usage: UsageWithCost | null; panelId?: string; kind?: "adjustment" }>({ open: false, usage: null });
  const [pending, startTransition] = useTransition();

  const panels = [...ledger.panels].sort((a, b) => Number(b.is_active) - Number(a.is_active) || b.activeCustomers - a.activeCustomers);
  const activePanels = panels.filter((p) => p.is_active);

  // Créditos gastos por mês, por painel (6 meses).
  const chart = useMemo(() => {
    const current = monthOf(ledger.today);
    const months = Array.from({ length: 6 }, (_, i) => shiftMonth(current, i - 5));
    const shown = activePanels.slice(0, 3);
    return {
      series: shown.map((p, i) => ({ key: p.id, name: p.name, color: PANEL_COLORS[i] })),
      data: months.map((m) => {
        const values: Record<string, number> = {};
        const costs: Record<string, number> = {};
        for (const p of shown) {
          const list = ledger.usages.filter((u) => u.panel_id === p.id && monthOf(u.used_at) === m && u.kind !== "adjustment");
          values[p.id] = list.reduce((s, u) => s + u.credits, 0);
          costs[p.id] = list.reduce((s, u) => s + u.totalCost, 0);
        }
        const totalCost = Object.values(costs).reduce((s, v) => s + v, 0);
        return { label: formatMonthShort(m), values, extra: [{ label: "Custo", value: formatCurrency(totalCost) }] };
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledger]);

  function run(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    startTransition(async () => {
      const r = await fn();
      if (r.ok) toast.success(r.message);
      else toast.error(r.error);
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setUsageDialog({ open: true, usage: null })}>
          <Coins /> Registrar crédito gasto
        </Button>
        <Button variant="outline" onClick={() => setBatchDialog({ open: true, batch: null })} disabled={!activePanels.some((p) => p.billing_model === "prepaid")}>
          <Package /> Comprar créditos
        </Button>
        <Button variant="outline" onClick={() => setPanelDialog({ open: true, panel: null })}>
          <Server /> Novo painel
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {panels.map((p) => (
          <PanelCard
            key={p.id}
            panel={p}
            pending={pending}
            onEdit={() => setPanelDialog({ open: true, panel: p })}
            onBuy={() => setBatchDialog({ open: true, batch: null, panelId: p.id })}
            onEditBatch={(b) => setBatchDialog({ open: true, batch: b })}
            onDeleteBatch={(b) => window.confirm(`Excluir o lote "${b.label}"? A saída de caixa dele também some.`) && run(() => deleteBatch(b.id))}
            onAdjust={() => setUsageDialog({ open: true, usage: null, panelId: p.id, kind: "adjustment" })}
            onInvoice={setInvoice}
            onOpenCycle={() => run(() => openCurrentInvoice(p.id))}
          />
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <Section title="Créditos gastos por mês" description="Ativações, renovações e trocas (sem ajustes)" info="credits">
          <GroupedBars data={chart.data} series={chart.series} formatFull={(v) => `${plural(v, "crédito", "créditos")}`} format={(v) => String(Math.round(v))} />
        </Section>
        <InvoicesSection onOpen={setInvoice} />
      </div>

      <UsageStatement
        onEdit={(u) => setUsageDialog({ open: true, usage: u })}
        onDelete={(u) => window.confirm("Excluir este consumo? O crédito volta para o estoque/fatura.") && run(() => deleteUsage(u.id))}
        pending={pending}
      />

      <PanelDialog open={panelDialog.open} onOpenChange={(o) => setPanelDialog((d) => ({ ...d, open: o }))} panel={panelDialog.panel} />
      <BatchDialog open={batchDialog.open} onOpenChange={(o) => setBatchDialog((d) => ({ ...d, open: o }))} batch={batchDialog.batch} panelId={batchDialog.panelId} />
      <InvoiceDialog open={Boolean(invoice)} onOpenChange={(o) => !o && setInvoice(null)} invoice={invoice} />
      <UsageDialog
        open={usageDialog.open}
        onOpenChange={(o) => setUsageDialog((d) => ({ ...d, open: o }))}
        usage={usageDialog.usage}
        preset={{ panelId: usageDialog.panelId, kind: usageDialog.kind }}
      />
    </div>
  );
}

function PanelCard({
  panel: p,
  pending,
  onEdit,
  onBuy,
  onEditBatch,
  onDeleteBatch,
  onAdjust,
  onInvoice,
  onOpenCycle,
}: {
  panel: PanelSummary;
  pending: boolean;
  onEdit: () => void;
  onBuy: () => void;
  onEditBatch: (b: CreditBatch) => void;
  onDeleteBatch: (b: CreditBatch) => void;
  onAdjust: () => void;
  onInvoice: (i: InvoiceSummary) => void;
  onOpenCycle: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const prepaid = p.billing_model === "prepaid";
  const batches = showAll ? p.batches : p.batches.filter((b) => b.is_active && b.remaining !== 0);
  const stock = p.stock ?? 0;

  return (
    <section className={cn("flex flex-col rounded-2xl border border-border bg-card", !p.is_active && "opacity-60")}>
      <header className="flex items-start justify-between gap-2 px-5 pt-4">
        <div>
          <h3 className="flex items-center gap-2 font-semibold">
            {p.name}
            <Badge variant="outline">{BILLING_LABEL[p.billing_model]}</Badge>
            {!p.is_active && <Badge>Inativo</Badge>}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {plural(p.activeCustomers, "cliente", "clientes")} · {plural(p.screens_per_credit, "tela", "telas")}/crédito
            {!prepaid && p.cutoff_day && ` · corte dia ${p.cutoff_day}, Pix dia ${p.payment_day}`}
          </p>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label={`Editar ${p.name}`} onClick={onEdit}>
          <Pencil />
        </Button>
      </header>

      <div className="flex-1 space-y-4 px-5 pt-4 pb-5">
        {prepaid ? (
          <>
            <div>
              <div className="flex items-end justify-between">
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  Estoque <InfoTip term="stock" align="start" />
                </p>
                <p className="text-xs text-muted-foreground">{formatCurrency(p.stockValue)} em créditos</p>
              </div>
              <p className={cn("text-3xl font-semibold tabular-nums", stock < 0 && "text-destructive", p.lowStock && stock >= 0 && "text-warning")}>{stock}</p>
              <Meter className="mt-2" value={Math.max(0, stock)} max={Math.max(10, stock + p.creditsThisMonth)} tone={stock < 0 ? "critical" : p.lowStock ? "warning" : "blue"} />
              <p className="mt-1.5 text-xs text-muted-foreground">
                {plural(p.creditsThisMonth, "usado", "usados")} este mês · próximo crédito a {formatCurrency(p.nextUnitCost)}
              </p>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <p className="text-xs font-medium text-muted-foreground">Lotes</p>
                {p.batches.length > batches.length || showAll ? (
                  <button type="button" className="cursor-pointer text-xs text-primary-ink hover:underline" onClick={() => setShowAll((v) => !v)}>
                    {showAll ? "Só os com saldo" : `Ver todos (${p.batches.length})`}
                  </button>
                ) : null}
              </div>
              {batches.length === 0 ? (
                <p className="text-xs text-muted-foreground">Nenhum lote com saldo.</p>
              ) : (
                <ul className="space-y-1.5">
                  {batches.map((b) => (
                    <li key={b.id} className="group rounded-lg border border-border px-3 py-2">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate font-medium">{b.label}</span>
                        <span className={cn("tabular-nums", b.remaining < 0 && "text-destructive")}>
                          {b.remaining}/{b.quantity_total}
                        </span>
                      </div>
                      <Meter className="mt-1.5 h-1.5" value={Math.max(0, b.remaining)} max={b.quantity_total} tone={b.remaining < 0 ? "critical" : "blue"} />
                      <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>
                          {formatDateBR(b.purchased_at)} · {formatCurrency(b.unit_cost)}/créd. · {formatCurrency(b.totalCost)}
                        </span>
                        <span className="flex opacity-60 group-hover:opacity-100">
                          <Button size="icon-sm" variant="ghost" className="size-6" aria-label="Editar lote" onClick={() => onEditBatch(b)}>
                            <Pencil className="size-3" />
                          </Button>
                          <Button size="icon-sm" variant="ghost" className="size-6" aria-label="Excluir lote" disabled={pending || b.used > 0} onClick={() => onDeleteBatch(b)}>
                            <Trash2 className="size-3" />
                          </Button>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={onBuy} disabled={!p.is_active}>
                <Plus /> Comprar lote
              </Button>
              <Button size="sm" variant="ghost" onClick={onAdjust}>
                Ajustar estoque
              </Button>
            </div>
          </>
        ) : (
          <>
            {p.openInvoice ? (
              <button type="button" onClick={() => onInvoice(p.openInvoice!)} className="w-full cursor-pointer rounded-xl border border-border px-4 py-3 text-left hover:bg-white/[0.03]">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted-foreground">
                    {p.openInvoice.status === "open" ? "Ciclo atual" : "Fatura pendente"} · até {formatDateBR(p.openInvoice.cycle_end)}
                  </p>
                  <Badge variant={STATUS[p.openInvoice.status].variant}>{STATUS[p.openInvoice.status].label}</Badge>
                </div>
                <p className="mt-1 text-3xl font-semibold tabular-nums">{formatCurrency(p.openInvoice.amount)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {plural(p.openInvoice.credits, "crédito", "créditos")} × {formatCurrency(p.openInvoice.unit_price)} · Pix em {formatDateBR(p.openInvoice.payment_date)}
                  {p.openInvoice.daysToPay >= 0 ? ` (em ${plural(p.openInvoice.daysToPay, "dia", "dias")})` : ` (${plural(Math.abs(p.openInvoice.daysToPay), "dia", "dias")} atrás)`}
                </p>
              </button>
            ) : (
              <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                Nenhum crédito no ciclo atual.
                <Button size="sm" variant="link" className="h-auto px-1" onClick={onOpenCycle} disabled={pending || !p.is_active}>
                  Abrir ciclo para ajustar o preço
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {plural(p.creditsThisMonth, "crédito", "créditos")} gastos este mês ≈ {formatCurrency(p.costThisMonth)} · preço padrão {formatCurrency(p.credit_cost)}
            </p>
          </>
        )}
      </div>
    </section>
  );
}

function InvoicesSection({ onOpen }: { onOpen: (i: InvoiceSummary) => void }) {
  const ledger = useLedger();
  const invoices = ledger.invoices.slice(0, 8);
  return (
    <Section title="Faturas dos painéis pós-pago" info="postpaid" bodyClassName="px-2 sm:px-3">
      {invoices.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nenhuma fatura ainda.</p>
      ) : (
        <ul className="divide-y divide-border">
          {invoices.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => onOpen(i)} className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-white/[0.03]">
                <Receipt className="size-4 shrink-0 text-subtle-foreground" strokeWidth={1.75} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {i.panelName} · ciclo até {formatDateBR(i.cycle_end)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {plural(i.credits, "crédito", "créditos")} · {plural(i.customers, "cliente", "clientes")} · {formatCurrency(i.effectiveUnit)}/créd.
                    {i.paid_at ? ` · pago ${formatDateBR(i.paid_at)}` : ` · Pix ${formatDateBR(i.payment_date)}`}
                  </p>
                </div>
                <Badge variant={STATUS[i.status].variant}>{STATUS[i.status].label}</Badge>
                <span className="w-24 text-right text-sm font-medium tabular-nums">{formatCurrency(i.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function UsageStatement({ onEdit, onDelete, pending }: { onEdit: (u: UsageWithCost) => void; onDelete: (u: UsageWithCost) => void; pending: boolean }) {
  const ledger = useLedger();
  const current = monthOf(ledger.today);
  const [month, setMonth] = useState(current);
  const [panelId, setPanelId] = useState("");
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => shiftMonth(current, -i)), [current]);
  const list = ledger.usages.filter((u) => monthOf(u.used_at) === month && (!panelId || u.panel_id === panelId));
  const totalCredits = list.reduce((s, u) => s + u.credits, 0);
  const totalCost = list.reduce((s, u) => s + u.totalCost, 0);

  return (
    <Section
      title="Extrato de créditos"
      description={`${plural(totalCredits, "crédito", "créditos")} · ${formatCurrency(totalCost)} em ${formatMonthLabel(month)}`}
      action={
        <div className="flex gap-2">
          <NativeSelect value={panelId} onChange={(e) => setPanelId(e.target.value)} aria-label="Painel" className="h-8 w-40 text-xs">
            <option value="">Todos os painéis</option>
            {ledger.panels.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Mês" className="h-8 w-36 text-xs">
            {months.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </NativeSelect>
        </div>
      }
      bodyClassName="px-2 sm:px-3"
    >
      {list.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nenhum crédito gasto neste mês.</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.map((u) => (
            <li key={u.id} className="group flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-2">
              <span className="w-12 text-xs text-subtle-foreground tabular-nums">{formatDateBR(u.used_at).slice(0, 5)}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">
                  <span className="font-medium">{u.customer_name ?? "—"}</span> · {USAGE_KIND_LABEL[u.kind]}
                </p>
                <p className="text-xs text-muted-foreground">
                  {u.panelName}
                  {u.batch_id && ` · ${ledger.batchById.get(u.batch_id)?.label ?? "lote"}`}
                  {u.invoice_id && " · fatura"}
                  {u.panel_months > 1 && ` · ${u.panel_months} meses no painel`}
                  {u.costClass === "free" && " · família/cortesia"}
                </p>
              </div>
              {u.noStock && <Badge variant="warning">sem estoque</Badge>}
              <span className="text-sm tabular-nums">{u.credits} créd.</span>
              <span className="w-20 text-right text-sm text-muted-foreground tabular-nums">{formatCurrency(u.totalCost)}</span>
              <span className="flex gap-0.5 opacity-50 group-hover:opacity-100">
                <Button size="icon-sm" variant="ghost" aria-label="Corrigir" onClick={() => onEdit(u)}>
                  <Pencil />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Excluir" disabled={pending} onClick={() => onDelete(u)}>
                  <Trash2 />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
