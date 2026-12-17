"use client";

import { useMemo, useState } from "react";
import { Search, UserPlus } from "lucide-react";
import { CustomerDetailsDialog } from "@/components/customers/customer-details-dialog";
import { CustomerFormDialog } from "@/components/customers/customer-form-dialog";
import { CustomerList } from "@/components/customers/customer-list";
import type { EnrichedCustomer, StatusFilter } from "@/components/customers/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useOptionalLedger } from "@/components/finance/ledger-context";
import { ALERT_WINDOW_DAYS, RESELLER_COMMISSION, creditsPerMonth, monthlyNetValue } from "@/lib/business";
import { getDaysRemaining, getStatus } from "@/lib/date";
import { formatCurrency, onlyDigits } from "@/lib/format";
import type { AppSuggestion, Customer, PanelOption, Sale, UserRole } from "@/lib/types";
import { cn } from "@/lib/utils";

const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function enrichCustomers(customers: Customer[], panels: PanelOption[], today: string, sales: Sale[] = []): EnrichedCustomer[] {
  const byId = new Map(panels.map((p) => [p.id, p]));
  // Último pagamento de cada cliente (para saber se o mês atual é cortesia).
  const lastSale = new Map<string, Sale>();
  for (const s of sales) {
    if (!s.customer_id) continue;
    const prev = lastSale.get(s.customer_id);
    if (!prev || s.paid_at > prev.paid_at || (s.paid_at === prev.paid_at && s.service_end > prev.service_end)) lastSale.set(s.customer_id, s);
  }
  return customers.map((c) => {
    const panel = c.panel_id ? (byId.get(c.panel_id) ?? null) : null;
    const last = lastSale.get(c.id);
    const days = getDaysRemaining(c.expires_at, today);
    const expiryStatus = getStatus(c.expires_at, today);
    const panelDays = c.panel_expires_at ? getDaysRemaining(c.panel_expires_at, today) : null;
    return {
      ...c,
      days,
      expiryStatus,
      status: c.canceled_at ? "canceled" : expiryStatus,
      panel,
      panelDays,
      monthlyCreditCost: panel ? creditsPerMonth(c.screens, panel.screens_per_credit) * panel.credit_cost : null,
      courtesyUntil: last && last.charge_type === "courtesy" && last.service_end >= today ? last.service_end : null,
      needsPanelRenewal:
        !c.canceled_at && Boolean(c.panel_id) && panelDays !== null && c.panel_expires_at! < c.expires_at && panelDays <= ALERT_WINDOW_DAYS,
    };
  });
}

const ORDER: Record<string, number> = { expiring: 0, expired: 1, active: 2, canceled: 3 };

export function CustomersView({
  customers,
  panels,
  userRole,
  today,
  appSuggestions,
}: {
  customers: Customer[];
  panels: PanelOption[];
  userRole: UserRole;
  today: string;
  appSuggestions: AppSuggestion[];
}) {
  const isAdmin = userRole === "admin";
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [panel, setPanel] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<EnrichedCustomer | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const sales = useOptionalLedger()?.data.sales;
  const enriched = useMemo(() => enrichCustomers(customers, panels, today, sales), [customers, panels, today, sales]);
  const details = enriched.find((c) => c.id === detailsId) ?? null;

  const counts = useMemo(() => {
    const live = enriched.filter((c) => c.status !== "canceled");
    return {
      all: live.length,
      expiring: live.filter((c) => c.status === "expiring").length,
      expired: live.filter((c) => c.status === "expired").length,
      active: live.filter((c) => c.status === "active").length,
      panel: live.filter((c) => c.needsPanelRenewal).length,
      canceled: enriched.length - live.length,
    };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = normalize(query.trim());
    const digits = onlyDigits(query);
    return enriched
      .filter((c) => {
        if (status === "all" && c.status === "canceled") return false;
        if (status === "panel" && !c.needsPanelRenewal) return false;
        if (status !== "all" && status !== "panel" && c.status !== status) return false;
        if (panel && (panel === "none" ? c.panel_id : c.panel_id !== panel)) return false;
        if (!q) return true;
        return normalize(c.name).includes(q) || (digits.length >= 3 && (c.phone ?? "").includes(digits)) || c.mac_address.toLowerCase().includes(q);
      })
      .sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || (a.status === "expired" ? b.days - a.days : a.days - b.days));
  }, [enriched, query, status, panel]);

  const live = enriched.filter((c) => c.status !== "canceled" && c.days >= 0);
  const monthly = isAdmin ? live.reduce((s, c) => s + monthlyNetValue(c), 0) : live.length * RESELLER_COMMISSION;

  const chips: { value: StatusFilter; label: string; count: number; tone?: string }[] = [
    { value: "all", label: "Todos", count: counts.all },
    { value: "expiring", label: "Vencendo", count: counts.expiring, tone: "text-warning" },
    { value: "expired", label: "Vencidos", count: counts.expired, tone: "text-destructive" },
    { value: "active", label: "Em dia", count: counts.active, tone: "text-success" },
    ...(isAdmin ? [{ value: "panel" as const, label: "Renovar no painel", count: counts.panel, tone: "text-warning" }] : []),
    { value: "canceled", label: "Cancelados", count: counts.canceled },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Mini label="Ativos" value={String(live.length)} />
        <Mini label="Vencendo (3 dias)" value={String(counts.expiring)} tone={counts.expiring ? "text-warning" : undefined} />
        <Mini label="Vencidos" value={String(counts.expired)} tone={counts.expired ? "text-destructive" : undefined} />
        <Mini label={isAdmin ? "Rende por mês" : "Sua comissão/mês"} value={formatCurrency(monthly)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nome, WhatsApp ou MAC" className="pl-9" aria-label="Buscar cliente" />
        </div>
        {isAdmin && (
          <NativeSelect value={panel} onChange={(e) => setPanel(e.target.value)} aria-label="Filtrar por painel" className="w-44">
            <option value="">Todos os painéis</option>
            {panels.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="none">Sem painel</option>
          </NativeSelect>
        )}
        <Button
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <UserPlus /> Novo cliente
        </Button>
      </div>

      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {chips.map((chip) => (
          <button
            key={chip.value}
            type="button"
            onClick={() => setStatus(chip.value)}
            className={cn(
              "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] transition-colors",
              status === chip.value ? "border-primary/50 bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            {chip.label}
            <span className={cn("tabular-nums", chip.count > 0 && chip.tone)}>{chip.count}</span>
          </button>
        ))}
      </div>

      <CustomerList customers={filtered} onOpen={(c) => setDetailsId(c.id)} userRole={userRole} />

      <CustomerFormDialog open={formOpen} onOpenChange={setFormOpen} customer={editing} userRole={userRole} panels={panels} appSuggestions={appSuggestions} />
      <CustomerDetailsDialog
        customer={details}
        open={Boolean(details)}
        onOpenChange={(o) => !o && setDetailsId(null)}
        userRole={userRole}
        onEdit={(c) => {
          setDetailsId(null);
          setEditing(c);
          setFormOpen(true);
        }}
      />
    </div>
  );
}

function Mini({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums", tone)}>{value}</p>
    </div>
  );
}
