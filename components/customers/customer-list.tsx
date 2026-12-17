"use client";

import { CalendarClock, ChevronRight, MessageCircle, StickyNote } from "lucide-react";
import { RenewButton } from "@/components/customers/renew-dialog";
import type { DisplayStatus, EnrichedCustomer } from "@/components/customers/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SignalDot } from "@/components/ui/signal-dot";
import { RENEW_PERIOD_META, RESELLER_COMMISSION, isRenewMonths } from "@/lib/business";
import { describeDays, formatDateBR } from "@/lib/date";
import { buildWhatsAppLink, formatCurrency } from "@/lib/format";
import type { UserRole } from "@/lib/types";
import { cn } from "@/lib/utils";

type Props = {
  customers: EnrichedCustomer[];
  onOpen: (customer: EnrichedCustomer) => void;
  userRole: UserRole;
};

const ACCENT: Record<DisplayStatus, string> = {
  active: "before:bg-success",
  expiring: "before:bg-warning",
  expired: "before:bg-destructive",
  canceled: "before:bg-subtle-foreground/40",
};

const DAYS_TONE: Record<DisplayStatus, string> = {
  active: "text-muted-foreground",
  expiring: "text-warning",
  expired: "text-destructive",
  canceled: "text-subtle-foreground",
};

/** Família e cortesia não pagam, mas gastam crédito: mostra esse custo em negativo. */
function FreeCost({ c, label, hint }: { c: EnrichedCustomer; label: string; hint: string }) {
  return (
    <div className="flex flex-col items-end">
      <span className="flex items-center gap-1.5">
        <Badge variant={label === "Família" ? "default" : "accent"}>{label}</Badge>
        {c.monthlyCreditCost !== null && <span className="font-medium text-destructive tabular-nums">{formatCurrency(-c.monthlyCreditCost)}</span>}
      </span>
      <span className="mt-0.5 text-xs text-muted-foreground">{hint}</span>
    </div>
  );
}

function Plan({ c, userRole }: { c: EnrichedCustomer; userRole: UserRole }) {
  if (c.is_internal || c.plan_value < 0) {
    return <FreeCost c={c} label="Família" hint={c.monthlyCreditCost !== null ? "custo do crédito/mês" : "sem painel"} />;
  }
  if (c.courtesyUntil && userRole === "admin") {
    return <FreeCost c={c} label="Cortesia" hint={`até ${formatDateBR(c.courtesyUntil)} · depois ${formatCurrency(c.plan_value)}`} />;
  }
  const period = isRenewMonths(c.plan_months) ? RENEW_PERIOD_META[c.plan_months].label : `${c.plan_months}m`;
  return (
    <div className="flex flex-col items-end">
      <span className="font-medium tabular-nums">{formatCurrency(c.plan_value)}</span>
      <span className="text-xs text-muted-foreground">
        {period} · {c.screens} tela{c.screens > 1 ? "s" : ""}
        {userRole === "reseller" && ` · você ganha ${formatCurrency(RESELLER_COMMISSION * Math.max(1, c.plan_months))}`}
      </span>
    </div>
  );
}

function Tags({ c, userRole }: { c: EnrichedCustomer; userRole: UserRole }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {userRole === "admin" && (c.panel ? <Badge variant="outline">{c.panel.name}</Badge> : <Badge variant="warning">Sem painel</Badge>)}
      {c.is_reseller && userRole === "admin" && <Badge variant="accent">Revendedor</Badge>}
      {c.needsPanelRenewal && (
        <Badge variant="warning">
          <CalendarClock /> Renovar no painel {c.panelDays !== null && c.panelDays <= 0 ? "já" : `em ${c.panelDays}d`}
        </Badge>
      )}
      {c.notes && (
        <span title={c.notes} className="text-subtle-foreground">
          <StickyNote className="size-3.5" strokeWidth={1.75} />
        </span>
      )}
    </span>
  );
}

function WhatsButton({ c }: { c: EnrichedCustomer }) {
  const href = c.phone ? buildWhatsAppLink({ phone: c.phone, name: c.name, expiresAt: c.expires_at, daysRemaining: c.days, planValue: c.plan_value }) : null;
  if (!href) return null;
  return (
    <Button asChild size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-success" aria-label={`Mandar lembrete para ${c.name}`}>
      <a href={href} target="_blank" rel="noopener noreferrer" title="Mandar lembrete no WhatsApp">
        <MessageCircle />
      </a>
    </Button>
  );
}

export function CustomerList({ customers, onOpen, userRole }: Props) {
  if (customers.length === 0) {
    return <p className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">Nenhum cliente encontrado com esses filtros.</p>;
  }
  return (
    <>
      {/* Computador */}
      <div className="hidden overflow-hidden rounded-xl border border-border bg-card md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-subtle-foreground">
              <th className="px-4 py-2.5 font-medium">Cliente</th>
              <th className="px-4 py-2.5 text-right font-medium">Plano</th>
              <th className="px-4 py-2.5 font-medium">Vencimento</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              <tr
                key={c.id}
                className={cn("group border-b border-border last:border-0 hover:bg-white/[0.025]", c.status === "canceled" && "opacity-60")}
              >
                <td className={cn("relative px-4 py-3 before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r-full", ACCENT[c.status])}>
                  <button type="button" onClick={() => onOpen(c)} className="flex cursor-pointer items-center gap-2 text-left font-medium hover:underline">
                    <SignalDot tone={c.status} pulse={c.status === "expiring"} />
                    {c.name}
                  </button>
                  <div className="mt-1 pl-4">
                    <Tags c={c} userRole={userRole} />
                  </div>
                </td>
                <td className="px-4 py-3 text-right">
                  <Plan c={c} userRole={userRole} />
                </td>
                <td className="px-4 py-3">
                  <span className="block tabular-nums">{formatDateBR(c.expires_at)}</span>
                  <span className={cn("text-xs", DAYS_TONE[c.status])}>{c.canceled_at ? `Cancelado em ${formatDateBR(c.canceled_at)}` : describeDays(c.days)}</span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <WhatsButton c={c} />
                    <RenewButton customer={c} userRole={userRole} />
                    <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label={`Abrir ${c.name}`} onClick={() => onOpen(c)}>
                      <ChevronRight />
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular */}
      <ul className="grid gap-2.5 md:hidden">
        {customers.map((c) => (
          <li
            key={c.id}
            className={cn(
              "relative overflow-hidden rounded-xl border border-border bg-card p-3.5 pl-4 before:absolute before:inset-y-0 before:left-0 before:w-1",
              ACCENT[c.status],
              c.status === "canceled" && "opacity-70",
            )}
          >
            <button type="button" onClick={() => onOpen(c)} className="flex w-full cursor-pointer items-start justify-between gap-3 text-left">
              <span className="min-w-0">
                <span className="flex items-center gap-2 font-medium">
                  <SignalDot tone={c.status} pulse={c.status === "expiring"} />
                  <span className="truncate">{c.name}</span>
                </span>
                <span className={cn("mt-0.5 block pl-4 text-xs", DAYS_TONE[c.status])}>
                  {formatDateBR(c.expires_at)} · {c.canceled_at ? "cancelado" : describeDays(c.days)}
                </span>
              </span>
              <Plan c={c} userRole={userRole} />
            </button>
            <div className="mt-2 pl-4">
              <Tags c={c} userRole={userRole} />
            </div>
            <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
              <RenewButton customer={c} userRole={userRole} className="h-9 flex-1" />
              <WhatsButton c={c} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
