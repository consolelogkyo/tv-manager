"use client";

import { useMemo, useState, useTransition } from "react";
import { CalendarClock, Coins, HandCoins, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteSale, deleteUsage } from "@/app/actions/finance";
import { CancelButton } from "@/components/customers/cancel-button";
import { CopyMacButton } from "@/components/customers/copy-mac-button";
import { CustomerBotSection } from "@/components/customers/customer-bot-section";
import { DeleteButton } from "@/components/customers/delete-button";
import { RenewButton } from "@/components/customers/renew-dialog";
import { StatusBadge } from "@/components/customers/status-badge";
import type { EnrichedCustomer } from "@/components/customers/types";
import { WhatsAppLink } from "@/components/customers/whatsapp-link";
import { useOptionalLedger } from "@/components/finance/ledger-context";
import { SaleDialog } from "@/components/finance/sale-dialog";
import { UsageDialog, type UsagePreset } from "@/components/finance/usage-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RENEW_PERIOD_META, isRenewMonths, monthlyNetValue } from "@/lib/business";
import { describeDays, formatDateBR } from "@/lib/date";
import { formatCurrency, plural } from "@/lib/format";
import { customerTimeline, type UsageWithCost } from "@/lib/ledger";
import { CHARGE_LABEL, USAGE_KIND_LABEL } from "@/lib/labels";
import type { CreditUsage, Sale, UserRole } from "@/lib/types";
import { cn } from "@/lib/utils";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

export function CustomerDetailsDialog({
  customer,
  open,
  onOpenChange,
  onEdit,
  userRole,
}: {
  customer: EnrichedCustomer | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onEdit: (c: EnrichedCustomer) => void;
  userRole: UserRole;
}) {
  const ledger = useOptionalLedger();
  const isAdmin = userRole === "admin" && ledger !== null;
  const [saleDialog, setSaleDialog] = useState<{ open: boolean; sale: Sale | null }>({ open: false, sale: null });
  const [usageDialog, setUsageDialog] = useState<{ open: boolean; usage: CreditUsage | null; preset?: UsagePreset }>({ open: false, usage: null });
  const [pending, startTransition] = useTransition();

  const timeline = useMemo(() => (customer && ledger ? customerTimeline(ledger, customer.id) : []), [customer, ledger]);
  const totals = useMemo(() => {
    let paid = 0;
    let cost = 0;
    for (const item of timeline) {
      if (item.type === "sale") paid += item.sale.gross_amount - item.sale.commission_amount;
      else cost += item.usage.totalCost;
    }
    return { paid, cost, margin: paid - cost };
  }, [timeline]);

  if (!customer) return null;

  function remove(kind: "sale" | "usage", id: string, withUsages = false) {
    startTransition(async () => {
      const result = kind === "sale" ? await deleteSale(id, withUsages) : await deleteUsage(id);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
    });
  }

  const period = isRenewMonths(customer.plan_months) ? RENEW_PERIOD_META[customer.plan_months].label : `${customer.plan_months} meses`;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              {customer.name}
              <StatusBadge status={customer.status} days={customer.days} />
            </DialogTitle>
            <DialogDescription>{customer.canceled_at ? `Cancelado em ${formatDateBR(customer.canceled_at)}` : describeDays(customer.days)}</DialogDescription>
          </DialogHeader>

          <div className="-mx-1 space-y-5 overflow-y-auto px-1">
            <div className="flex flex-wrap gap-2">
              <RenewButton customer={customer} userRole={userRole} />
              <Button size="sm" variant="outline" onClick={() => onEdit(customer)}>
                <Pencil /> Editar
              </Button>
              {isAdmin && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setSaleDialog({ open: true, sale: null })}>
                    <HandCoins /> Lançar pagamento
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setUsageDialog({ open: true, usage: null, preset: { customerId: customer.id } })}>
                    <Coins /> Registrar crédito
                  </Button>
                </>
              )}
            </div>

            {customer.needsPanelRenewal && isAdmin && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-sm">
                <CalendarClock className="size-4 text-warning" strokeWidth={1.75} />
                <span className="flex-1">
                  Pagou até {formatDateBR(customer.expires_at)}, mas no painel vale só até {customer.panel_expires_at && formatDateBR(customer.panel_expires_at)}.
                </span>
                <Button size="sm" onClick={() => setUsageDialog({ open: true, usage: null, preset: { customerId: customer.id, kind: "panel_renewal" } })}>
                  Renovei no painel
                </Button>
              </div>
            )}

            <div className="grid gap-x-8 sm:grid-cols-2">
              <div className="divide-y divide-border">
                <Row label="Vencimento">{formatDateBR(customer.expires_at)}</Row>
                {isAdmin && <Row label="Painel">{customer.panel ? customer.panel.name : <span className="text-warning">Sem painel</span>}</Row>}
                {isAdmin && <Row label="Válido no painel até">{customer.panel_expires_at ? formatDateBR(customer.panel_expires_at) : "—"}</Row>}
                <Row label="Plano">
                  {customer.is_internal ? "Família" : `${formatCurrency(customer.plan_value)} · ${period}`} · {plural(customer.screens, "tela", "telas")}
                </Row>
              </div>
              <div className="divide-y divide-border">
                <Row label="WhatsApp">
                  <WhatsAppLink customer={customer} />
                </Row>
                <Row label="MAC">
                  <CopyMacButton value={customer.mac_address} />
                </Row>
                <Row label="App">{customer.app_name || "—"}</Row>
                {isAdmin && <Row label="Rende por mês">{formatCurrency(monthlyNetValue(customer))}</Row>}
              </div>
            </div>
            {customer.notes && <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm whitespace-pre-wrap text-muted-foreground">{customer.notes}</p>}

            {isAdmin && !customer.canceled_at && <CustomerBotSection key={customer.id} customer={customer} />}

            {isAdmin && (
              <section className="space-y-3">
                <div className="flex items-end justify-between gap-3">
                  <h3 className="text-sm font-semibold">Histórico</h3>
                  <p className="text-xs text-muted-foreground">
                    Recebido {formatCurrency(totals.paid)} · créditos {formatCurrency(totals.cost)} ·{" "}
                    <span className={cn("font-medium", totals.margin >= 0 ? "text-success" : "text-destructive")}>sobrou {formatCurrency(totals.margin)}</span>
                  </p>
                </div>
                {timeline.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                    Nada lançado ainda. Use “Lançar pagamento” para registrar o histórico antigo.
                  </p>
                ) : (
                  <ol className="relative space-y-1 border-l border-border pl-4">
                    {timeline.map((item) =>
                      item.type === "sale" ? (
                        <li key={`s-${item.sale.id}`} className="group relative rounded-lg px-2 py-2 hover:bg-white/[0.03]">
                          <span className="absolute top-3.5 -left-[21px] size-2.5 rounded-full border-2 border-card bg-chart-1" aria-hidden="true" />
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="text-subtle-foreground tabular-nums">{formatDateBR(item.sale.paid_at)}</span>
                            <span className="font-medium">{item.sale.kind === "new" ? "Entrada" : "Renovação"}</span>
                            <Badge variant={item.sale.charge_type === "paid" ? "accent" : "default"}>{CHARGE_LABEL[item.sale.charge_type]}</Badge>
                            <span className="text-muted-foreground">
                              {item.sale.months} {item.sale.months === 1 ? "mês" : "meses"} · até {formatDateBR(item.sale.service_end)}
                            </span>
                            <span className="ml-auto font-medium tabular-nums">{formatCurrency(item.sale.gross_amount)}</span>
                            <span className="flex gap-0.5 opacity-60 group-hover:opacity-100">
                              <Button size="icon-sm" variant="ghost" aria-label="Corrigir pagamento" onClick={() => setSaleDialog({ open: true, sale: item.sale })}>
                                <Pencil />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label="Excluir pagamento"
                                disabled={pending}
                                onClick={() => {
                                  if (window.confirm("Excluir este pagamento? Os créditos ligados a ele também serão excluídos.")) remove("sale", item.sale.id, true);
                                }}
                              >
                                <Trash2 />
                              </Button>
                            </span>
                          </div>
                          {item.sale.commission_amount > 0 && <p className="text-xs text-muted-foreground">Comissão {formatCurrency(item.sale.commission_amount)}</p>}
                          {item.sale.notes && <p className="text-xs text-muted-foreground">{item.sale.notes}</p>}
                        </li>
                      ) : (
                        <UsageItem
                          key={`u-${item.usage.id}`}
                          usage={item.usage}
                          pending={pending}
                          onEdit={() => setUsageDialog({ open: true, usage: item.usage })}
                          onDelete={() => {
                            if (window.confirm("Excluir este consumo? O crédito volta para o estoque/fatura.")) remove("usage", item.usage.id);
                          }}
                        />
                      ),
                    )}
                  </ol>
                )}
              </section>
            )}

            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <CancelButton customer={customer} full />
              <DeleteButton customer={customer} full />
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {isAdmin && (
        <>
          <SaleDialog open={saleDialog.open} onOpenChange={(o) => setSaleDialog((s) => ({ ...s, open: o }))} customerId={customer.id} sale={saleDialog.sale} />
          <UsageDialog open={usageDialog.open} onOpenChange={(o) => setUsageDialog((s) => ({ ...s, open: o }))} usage={usageDialog.usage} preset={usageDialog.preset} />
        </>
      )}
    </>
  );
}

function UsageItem({ usage, pending, onEdit, onDelete }: { usage: UsageWithCost; pending: boolean; onEdit: () => void; onDelete: () => void }) {
  return (
    <li className="group relative rounded-lg px-2 py-2 hover:bg-white/[0.03]">
      <span className="absolute top-3.5 -left-[21px] size-2.5 rounded-full border-2 border-card bg-chart-2" aria-hidden="true" />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-subtle-foreground tabular-nums">{formatDateBR(usage.used_at)}</span>
        <span className="inline-flex items-center gap-1">
          <Coins className="size-3.5 text-subtle-foreground" strokeWidth={1.75} />
          {plural(usage.credits, "crédito", "créditos")} · {USAGE_KIND_LABEL[usage.kind]}
        </span>
        <span className="text-muted-foreground">
          {usage.panelName}
          {usage.panel_expires_at && ` · até ${formatDateBR(usage.panel_expires_at)}`}
        </span>
        {usage.noStock && <Badge variant="warning">sem estoque</Badge>}
        <span className="ml-auto text-muted-foreground tabular-nums">− {formatCurrency(usage.totalCost)}</span>
        <span className="flex gap-0.5 opacity-60 group-hover:opacity-100">
          <Button size="icon-sm" variant="ghost" aria-label="Corrigir consumo" onClick={onEdit}>
            <Pencil />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Excluir consumo" disabled={pending} onClick={onDelete}>
            <Trash2 />
          </Button>
        </span>
      </div>
    </li>
  );
}
