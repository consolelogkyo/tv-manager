"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarClock, CheckCircle2, Coins, MessageCircle, PackageOpen, Receipt, ServerOff, Wallet } from "lucide-react";
import { AreaLine, CHART_COLORS, Donut, GroupedBars, Meter, MiniBars, MiniSplit } from "@/components/charts/charts";
import { InvoiceDialog } from "@/components/credits/credit-dialogs";
import { CustomerDetailsDialog } from "@/components/customers/customer-details-dialog";
import { CustomerFormDialog } from "@/components/customers/customer-form-dialog";
import { enrichCustomers } from "@/components/customers/customers-view";
import { RenewButton } from "@/components/customers/renew-dialog";
import type { EnrichedCustomer } from "@/components/customers/types";
import { Section, StatTile } from "@/components/finance/blocks";
import { useLedger } from "@/components/finance/ledger-context";
import { UsageDialog, type UsagePreset } from "@/components/finance/usage-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PARTNERS_COUNT } from "@/lib/business";
import { describeDays, formatDateBR } from "@/lib/date";
import { buildWhatsAppLink, formatCurrency, formatPercent, plural } from "@/lib/format";
import { closingSnapshot, firstDataMonth, monthlySeries, portfolioStats, resultForMonth, todayAlerts, type InvoiceSummary } from "@/lib/ledger";
import { formatMonthShort, monthOf, shiftMonth } from "@/lib/month";
import type { PanelOption } from "@/lib/types";
import { cn } from "@/lib/utils";

const PANEL_COLORS = [CHART_COLORS.blue, CHART_COLORS.orange, CHART_COLORS.aqua];

function GroupTitle({ icon: Icon, title, count, tone }: { icon: typeof CalendarClock; title: string; count: number; tone: string }) {
  return (
    <p className="mb-1.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
      <Icon className={cn("size-3.5", tone)} strokeWidth={2} />
      {title}
      <span className={cn("rounded-full bg-muted px-1.5 text-[11px] tabular-nums", tone)}>{count}</span>
    </p>
  );
}

function WhatsLink({ c }: { c: EnrichedCustomer }) {
  const href = c.phone ? buildWhatsAppLink({ phone: c.phone, name: c.name, expiresAt: c.expires_at, daysRemaining: c.days, planValue: c.plan_value }) : null;
  if (!href) return null;
  return (
    <Button asChild size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-success" aria-label={`WhatsApp de ${c.name}`}>
      <a href={href} target="_blank" rel="noopener noreferrer">
        <MessageCircle />
      </a>
    </Button>
  );
}

export function TodayView() {
  const ledger = useLedger();
  const { today, data } = ledger;
  const panelOptions: PanelOption[] = useMemo(
    () => data.panels.map(({ id, name, credit_cost, is_active, billing_model, screens_per_credit }) => ({ id, name, credit_cost, is_active, billing_model, screens_per_credit })),
    [data.panels],
  );
  const enriched = useMemo(() => enrichCustomers(data.customers, panelOptions, today, data.sales), [data.customers, panelOptions, today, data.sales]);
  const byId = useMemo(() => new Map(enriched.map((c) => [c.id, c])), [enriched]);

  const alerts = useMemo(() => todayAlerts(ledger), [ledger]);
  const closing = useMemo(() => closingSnapshot(ledger), [ledger]);
  const series = useMemo(() => {
    const all = monthlySeries(ledger, 6);
    const first = firstDataMonth(ledger);
    const trimmed = all.filter((s) => s.month >= first);
    return trimmed.length >= 3 ? trimmed : all.slice(-3);
  }, [ledger]);
  const portfolio = useMemo(() => portfolioStats(data.customers, data.panels, today), [data.customers, data.panels, today]);
  const month = monthOf(today);
  const result = useMemo(() => resultForMonth(ledger, month), [ledger, month]);
  const prev = useMemo(() => resultForMonth(ledger, shiftMonth(month, -1)), [ledger, month]);

  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [editing, setEditing] = useState<EnrichedCustomer | null>(null);
  const [usage, setUsage] = useState<{ open: boolean; preset?: UsagePreset }>({ open: false });
  const [invoice, setInvoice] = useState<InvoiceSummary | null>(null);

  const details = detailsId ? (byId.get(detailsId) ?? null) : null;
  const todoCount =
    alerts.panelRenewals.length + alerts.expiring.length + alerts.overdue.length + alerts.invoices.filter((i) => i.status !== "open").length + alerts.lowStock.length + alerts.noPanel.length;

  const profitDelta = result.profit - prev.profit;
  const donutData = portfolio.byPanel.map((p, i) => ({
    key: p.panelId ?? "none",
    label: p.name,
    value: p.count,
    color: p.panelId ? PANEL_COLORS[i % PANEL_COLORS.length] : CHART_COLORS.gray,
  }));

  const customerRow = (c: EnrichedCustomer, extra: React.ReactNode, actions: React.ReactNode) => (
    <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2 hover:bg-white/[0.03]">
      <button type="button" onClick={() => setDetailsId(c.id)} className="min-w-0 flex-1 cursor-pointer text-left">
        <span className="block truncate text-sm font-medium">{c.name}</span>
        <span className="text-xs text-muted-foreground">{extra}</span>
      </button>
      <div className="flex items-center gap-1">{actions}</div>
    </li>
  );

  return (
    <div className="space-y-6">
      {/* Números do dia: todos com um rodapé visual da mesma altura */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Saldo na conta" value={formatCurrency(closing.bankBalance)} info="cash" href="/financeiro?tab=caixa" detail="Saldo ao fim de cada mês" className="col-span-2 sm:col-span-1">
          <AreaLine compact height={40} name="Saldo ao fim de cada mês" data={series.map((s) => ({ label: formatMonthShort(s.month), value: s.balance }))} formatFull={formatCurrency} />
        </StatTile>
        <StatTile
          label="Livre para dividir"
          value={formatCurrency(Math.max(0, closing.available))}
          info="available"
          href="/financeiro"
          tone={closing.available < 0 ? "bad" : undefined}
          detail={closing.available < 0 ? "Faltam recursos para os compromissos" : `${formatCurrency(closing.perPartner)} para cada um dos ${PARTNERS_COUNT}`}
          className="col-span-2 sm:col-span-1"
        >
          <MiniSplit
            formatFull={formatCurrency}
            data={[
              { key: "free", label: "Livre", value: Math.max(0, closing.available), color: CHART_COLORS.blue },
              { key: "committed", label: "Compromissos", value: Math.max(0, closing.bankBalance - Math.max(0, closing.available)), color: CHART_COLORS.gray },
            ]}
          />
        </StatTile>
        <StatTile
          label="Lucro do mês"
          value={formatCurrency(result.profit)}
          info="result"
          href="/financeiro?tab=resultado"
          tone={result.profit < 0 ? "bad" : undefined}
          detail={
            <span>
              <span className={profitDelta >= 0 ? "text-success" : "text-destructive"}>
                {profitDelta >= 0 ? "▲" : "▼"} {formatCurrency(Math.abs(profitDelta))}
              </span>{" "}
              vs. {formatMonthShort(shiftMonth(month, -1))}
              {result.margin !== null && ` · margem ${formatPercent(result.margin, 0)}`}
            </span>
          }
        >
          <MiniBars formatFull={formatCurrency} data={series.map((s) => ({ label: formatMonthShort(s.month), value: s.profit }))} />
        </StatTile>
        <StatTile label="Clientes ativos" value={String(portfolio.active)} info="activeCustomers" href="/clientes" detail={`${formatCurrency(portfolio.mrr)}/mês em mensalidades`}>
          <MiniSplit
            formatFull={(v) => String(v)}
            data={[
              { key: "paying", label: "Pagantes", value: portfolio.paying, color: CHART_COLORS.blue },
              { key: "free", label: "Família/cortesia", value: portfolio.free, color: CHART_COLORS.orange },
            ]}
          />
        </StatTile>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        {/* O que fazer hoje */}
        <Section
          title={
            <>
              O que fazer hoje
              {todoCount > 0 && (
                <span className="ml-1.5 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning tabular-nums">{plural(todoCount, "item", "itens")}</span>
              )}
            </>
          }
          description={todoCount === 0 ? "Nada pendente." : undefined}
        >
          {todoCount === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
              <CheckCircle2 className="size-8 text-success" strokeWidth={1.5} />
              Tudo em dia. Nenhum vencimento, fatura ou renovação no painel para hoje.
            </div>
          ) : (
            <div className="space-y-5">
              {alerts.panelRenewals.length > 0 && (
                <div>
                  <GroupTitle icon={CalendarClock} title="Renovar no painel (já pagaram)" count={alerts.panelRenewals.length} tone="text-warning" />
                  <ul>
                    {alerts.panelRenewals.map((a) => {
                      const c = byId.get(a.customer.id);
                      if (!c) return null;
                      return customerRow(
                        c,
                        <>
                          {a.panelName} · vence no painel {a.days < 0 ? `há ${plural(Math.abs(a.days), "dia", "dias")}` : a.days === 0 ? "hoje" : `em ${plural(a.days, "dia", "dias")}`} · pago até {formatDateBR(a.paidUntil)}
                        </>,
                        <Button size="sm" variant="outline" onClick={() => setUsage({ open: true, preset: { customerId: c.id, kind: "panel_renewal" } })}>
                          <Coins /> Renovei no painel
                        </Button>,
                      );
                    })}
                  </ul>
                </div>
              )}

              {alerts.expiring.length > 0 && (
                <div>
                  <GroupTitle icon={AlertTriangle} title="Vencendo" count={alerts.expiring.length} tone="text-warning" />
                  <ul>
                    {alerts.expiring.map((a) => {
                      const c = byId.get(a.customer.id);
                      if (!c) return null;
                      return customerRow(
                        c,
                        <>
                          {describeDays(a.days)} · {c.is_internal ? "família" : formatCurrency(c.plan_value)}
                          {a.panelName && ` · ${a.panelName}`}
                        </>,
                        <>
                          <WhatsLink c={c} />
                          <RenewButton customer={c} userRole="admin" />
                        </>,
                      );
                    })}
                  </ul>
                </div>
              )}

              {alerts.overdue.length > 0 && (
                <div>
                  <GroupTitle icon={AlertTriangle} title="Vencidos (últimos 30 dias)" count={alerts.overdue.length} tone="text-destructive" />
                  <ul>
                    {alerts.overdue.map((a) => {
                      const c = byId.get(a.customer.id);
                      if (!c) return null;
                      return customerRow(
                        c,
                        <>
                          {describeDays(a.days)} · {c.is_internal ? "família" : formatCurrency(c.plan_value)}
                        </>,
                        <>
                          <WhatsLink c={c} />
                          <RenewButton customer={c} userRole="admin" />
                        </>,
                      );
                    })}
                  </ul>
                </div>
              )}

              {alerts.invoices.filter((i) => i.status !== "open").length > 0 && (
                <div>
                  <GroupTitle icon={Receipt} title="Faturas a pagar" count={alerts.invoices.filter((i) => i.status !== "open").length} tone="text-warning" />
                  <ul>
                    {alerts.invoices
                      .filter((i) => i.status !== "open")
                      .map((inv) => (
                        <li key={inv.id} className="flex flex-wrap items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/[0.03]">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">
                              {inv.panelName} · {formatCurrency(inv.amount)}
                            </p>
                            <p className={cn("text-xs", inv.status === "overdue" ? "text-destructive" : "text-muted-foreground")}>
                              {inv.credits} créditos · Pix {inv.status === "overdue" ? "atrasado desde" : "até"} {formatDateBR(inv.due_date ?? inv.payment_date)}
                            </p>
                          </div>
                          <Button size="sm" onClick={() => setInvoice(inv)}>
                            Registrar pagamento
                          </Button>
                        </li>
                      ))}
                  </ul>
                </div>
              )}

              {alerts.lowStock.length > 0 && (
                <div>
                  <GroupTitle icon={PackageOpen} title="Estoque baixo" count={alerts.lowStock.length} tone="text-warning" />
                  <ul>
                    {alerts.lowStock.map((p) => (
                      <li key={p.id} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm">
                        <span className="flex-1">
                          {p.name}: <strong className={cn((p.stock ?? 0) < 0 && "text-destructive")}>{p.stock}</strong> {Math.abs(p.stock ?? 0) === 1 ? "crédito" : "créditos"} · {plural(p.activeCustomers, "cliente", "clientes")} no painel
                        </span>
                        <Button asChild size="sm" variant="outline">
                          <Link href="/creditos">Comprar créditos</Link>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {alerts.noPanel.length > 0 && (
                <div>
                  <GroupTitle icon={ServerOff} title="Clientes sem painel" count={alerts.noPanel.length} tone="text-muted-foreground" />
                  <ul className="flex flex-wrap gap-1.5 px-2">
                    {alerts.noPanel.map((c) => (
                      <li key={c.id}>
                        <button type="button" onClick={() => setEditing(byId.get(c.id) ?? null)} className="cursor-pointer rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">
                          {c.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </Section>

        <div className="space-y-6">
          {/* Painéis */}
          <Section title="Painéis" info="credits" action={<Link href="/creditos" className="text-xs text-primary-ink hover:underline">Ver créditos</Link>}>
            <ul className="space-y-4">
              {ledger.panels
                .filter((p) => p.is_active)
                .map((p) => (
                  <li key={p.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="font-medium">{p.name}</span>
                      <Badge variant="outline">{p.billing_model === "prepaid" ? "Pré-pago" : "Pós-pago"}</Badge>
                    </div>
                    {p.billing_model === "prepaid" ? (
                      <>
                        <Meter value={Math.max(0, p.stock ?? 0)} max={Math.max(10, (p.stock ?? 0) + p.creditsThisMonth)} tone={(p.stock ?? 0) < 0 ? "critical" : p.lowStock ? "warning" : "blue"} />
                        <p className="text-xs text-muted-foreground">
                          <span className={cn("font-medium text-foreground", (p.stock ?? 0) < 0 && "text-destructive")}>{p.stock}</span> em estoque ({formatCurrency(p.stockValue)}) · {plural(p.activeCustomers, "cliente", "clientes")} · próximo
                          crédito a {formatCurrency(p.nextUnitCost)}
                        </p>
                      </>
                    ) : p.openInvoice ? (
                      <>
                        <p className="text-xs text-muted-foreground">
                          Ciclo atual: <span className="font-medium text-foreground">{plural(p.openInvoice.credits, "crédito", "créditos")}</span> ≈ {formatCurrency(p.openInvoice.amount)} · ciclo até{" "}
                          {formatDateBR(p.openInvoice.cycle_end)} · Pix {formatDateBR(p.openInvoice.payment_date)}
                        </p>
                        <p className="text-xs text-muted-foreground">{plural(p.activeCustomers, "cliente", "clientes")} ativos no painel</p>
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">{plural(p.activeCustomers, "cliente", "clientes")} · nenhum crédito no ciclo atual</p>
                    )}
                  </li>
                ))}
            </ul>
          </Section>

          <Section title="Clientes por painel">
            <Donut data={donutData} centerLabel="ativos" centerValue={String(portfolio.active)} />
          </Section>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Receita × custos" description="Por competência, mês a mês" info="result">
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
        <Section title="Saldo da conta" description="Ao fim de cada mês" info="cash">
          <AreaLine name="Saldo da conta ao fim de cada mês" data={series.map((s) => ({ label: formatMonthShort(s.month), value: s.balance }))} formatFull={formatCurrency} height={220} />
          {closing.partnersOwed > 0 && (
            <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Wallet className="size-3.5" strokeWidth={1.75} />
              Ainda há {formatCurrency(closing.partnersOwed)} de aportes a devolver aos sócios.
            </p>
          )}
        </Section>
      </div>

      <CustomerDetailsDialog
        customer={details}
        open={Boolean(details)}
        onOpenChange={(o) => !o && setDetailsId(null)}
        userRole="admin"
        onEdit={(c) => {
          setDetailsId(null);
          setEditing(c);
        }}
      />
      <CustomerFormDialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)} customer={editing} userRole="admin" panels={panelOptions} />
      <UsageDialog open={usage.open} onOpenChange={(o) => setUsage((u) => ({ ...u, open: o }))} preset={usage.preset} />
      <InvoiceDialog open={Boolean(invoice)} onOpenChange={(o) => !o && setInvoice(null)} invoice={invoice} />
    </div>
  );
}
