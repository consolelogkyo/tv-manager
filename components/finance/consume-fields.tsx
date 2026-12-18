"use client";

import { useEffect, useMemo } from "react";
import { CalendarClock, ChevronRight, Coins, Receipt } from "lucide-react";
import { useLedger } from "@/components/finance/ledger-context";
import { MoneyInput, Segmented, Summary, SwitchRow } from "@/components/forms/fields";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { creditsPerMonth, round2 } from "@/lib/business";
import { addMonthsISO, formatDateBR } from "@/lib/date";
import { formatCurrency, numberToCurrencyInput, parseCurrency, plural } from "@/lib/format";
import { BILLING_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { ConsumeValues } from "@/lib/validations";

export function emptyConsume(panelId: string | null, months: number, credits = months): ConsumeValues {
  return {
    enabled: Boolean(panelId),
    panel_id: panelId ?? "",
    credits,
    panel_months: months,
    used_at: "",
    panel_expires_at: "",
    batch_id: "",
    unit_cost: "",
  };
}

/**
 * Bloco "crédito no painel" usado no cadastro, na renovação e nos lançamentos
 * retroativos. Calcula créditos pelo nº de telas e meses cadastrados no painel,
 * sugere a validade no painel e mostra de onde sai o custo (lote FIFO ou fatura).
 */
export function ConsumeFields({
  idPrefix,
  value,
  onChange,
  screens,
  serviceMonths,
  usedAt,
  panelBase,
  allowDisable = true,
  title = "Crédito no painel",
  plain = false,
}: {
  idPrefix: string;
  value: ConsumeValues;
  onChange: (next: ConsumeValues) => void;
  screens: number;
  /** Meses que o cliente pagou. */
  serviceMonths: number;
  /** Data do consumo (pagamento/ativação). */
  usedAt: string;
  /** A partir de quando conta a validade no painel (ex.: validade atual, se ainda ativa). */
  panelBase: string;
  allowDisable?: boolean;
  title?: string;
  /** Sem a caixa em volta (quando já está dentro de uma etapa do formulário). */
  plain?: boolean;
}) {
  const ledger = useLedger();
  const panel = ledger.panels.find((p) => p.id === value.panel_id) ?? null;
  const perMonth = panel ? creditsPerMonth(screens, panel.screens_per_credit) : 1;
  const panelOptions = ledger.panels.filter((p) => p.is_active || p.id === value.panel_id);
  const autoExpires = addMonthsISO(panelBase, value.panel_months);
  const set = (patch: Partial<ConsumeValues>) => onChange({ ...value, ...patch });

  // Recalcula créditos e validade quando telas/meses/painel mudam (o usuário ainda pode editar).
  useEffect(() => {
    onChange({ ...value, credits: perMonth * value.panel_months, panel_expires_at: addMonthsISO(panelBase, value.panel_months) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perMonth, value.panel_months, panelBase, value.panel_id]);

  const availableBatches = useMemo(
    () => (panel ? panel.batches.filter((b) => b.is_active && b.remaining > 0) : []),
    [panel],
  );

  const preview = useMemo(() => {
    if (!panel || value.credits <= 0) return null;
    if (value.unit_cost !== "") {
      const unit = parseCurrency(value.unit_cost);
      return { text: `${value.credits} × ${formatCurrency(unit)} (custo avulso)`, total: round2(unit * value.credits), warn: null as string | null };
    }
    if (panel.billing_model === "postpaid") {
      const unit = panel.openInvoice?.unit_price ?? panel.credit_cost;
      return {
        text: `${plural(value.credits, "crédito", "créditos")} na fatura${panel.payment_day ? ` paga dia ${panel.payment_day}` : ""} · ${formatCurrency(unit)}/crédito`,
        total: round2(unit * value.credits),
        warn: null,
      };
    }
    // Pré-pago: simula o FIFO.
    let left = value.credits;
    let total = 0;
    const parts: string[] = [];
    const queue = value.batch_id ? availableBatches.filter((b) => b.id === value.batch_id) : availableBatches;
    for (const b of queue) {
      if (left <= 0) break;
      const take = Math.min(left, b.remaining);
      total += take * b.unit_cost;
      parts.push(`${take} de "${b.label}" (${formatCurrency(b.unit_cost)})`);
      left -= take;
    }
    let warn: string | null = null;
    if (left > 0) {
      total += left * panel.credit_cost;
      warn = `Faltam ${plural(left, "crédito", "créditos")} no estoque. Vão ser registrados a ${formatCurrency(panel.credit_cost)} e o estoque fica negativo até vocês cadastrarem o lote.`;
    }
    return { text: parts.join(" + ") || "Sem estoque", total: round2(total), warn };
  }, [panel, value.credits, value.unit_cost, value.batch_id, availableBatches]);

  const partial = panel && value.panel_months < serviceMonths;
  const advancedSet = value.unit_cost !== "" || value.batch_id !== "";

  return (
    <div className={cn("space-y-3", !plain && "rounded-xl border border-border bg-white/[0.02] p-3.5")}>
      {allowDisable ? (
        <SwitchRow
          id={`${idPrefix}-enabled`}
          checked={value.enabled}
          onChange={(v) => set({ enabled: v })}
          label={
            <span className="inline-flex items-center gap-1.5">
              <Coins className="size-4 text-primary-ink" strokeWidth={1.75} />
              {title}
            </span>
          }
          description={value.enabled ? undefined : "Não gasta crédito (ex.: já foi registrado antes)."}
        />
      ) : (
        <p className="inline-flex items-center gap-1.5 text-sm font-medium">
          <Coins className="size-4 text-primary-ink" strokeWidth={1.75} />
          {title}
        </p>
      )}

      {value.enabled && (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Painel" htmlFor={`${idPrefix}-panel`} className="sm:col-span-2">
            <NativeSelect id={`${idPrefix}-panel`} value={value.panel_id} onChange={(e) => set({ panel_id: e.target.value, batch_id: "" })}>
              <option value="">Escolha o painel</option>
              {panelOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {BILLING_LABEL[p.billing_model]} · {plural(p.screens_per_credit, "tela", "telas")}/crédito
                  {p.stock !== null ? ` · ${p.stock} em estoque` : ""}
                </option>
              ))}
            </NativeSelect>
          </FormField>

          {panel && (
            <>
              {serviceMonths > 1 && (
                <div className="space-y-1.5 sm:col-span-2">
                  <p className="text-sm font-medium">Como foi cadastrado no painel?</p>
                <Segmented
                  name="Meses cadastrados no painel"
                  value={value.panel_months === serviceMonths ? "full" : value.panel_months === 1 ? "one" : "custom"}
                  onChange={(v) => set({ panel_months: v === "full" ? serviceMonths : 1 })}
                  options={[
                    { value: "full", label: `Período todo (${serviceMonths} ${serviceMonths === 1 ? "mês" : "meses"})`, hint: `${plural(perMonth * serviceMonths, "crédito", "créditos")} agora` },
                    { value: "one" as const, label: "Só 1 mês", hint: `${plural(perMonth, "crédito", "créditos")} agora · renova depois` },
                  ]}
                />
                </div>
              )}

              <FormField label="Créditos gastos" htmlFor={`${idPrefix}-credits`} hint={`${plural(screens, "tela", "telas")} ÷ ${panel.screens_per_credit} por crédito = ${perMonth}/mês`}>
                <Input
                  id={`${idPrefix}-credits`}
                  type="number"
                  min={0}
                  max={120}
                  value={value.credits}
                  onChange={(e) => set({ credits: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
                  className="tabular-nums"
                />
              </FormField>

              <FormField label="Válido no painel até" htmlFor={`${idPrefix}-pexp`} info="panelExpiry">
                <Input
                  id={`${idPrefix}-pexp`}
                  type="date"
                  value={value.panel_expires_at || autoExpires}
                  onChange={(e) => set({ panel_expires_at: e.target.value })}
                />
              </FormField>

              <details className="group sm:col-span-2" open={advancedSet || undefined}>
                <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                  <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
                  {panel.billing_model === "prepaid" ? "Lote e custo do crédito" : "Preço fixo por crédito"}
                  {advancedSet && <span className="text-primary-ink">· ajustado</span>}
                </summary>
                <div className="mt-3 grid gap-3">
              {panel.billing_model === "prepaid" && (
                <FormField label="De qual lote sai?" htmlFor={`${idPrefix}-batch`} className="sm:col-span-2">
                  <NativeSelect
                    id={`${idPrefix}-batch`}
                    value={value.unit_cost !== "" ? "__custom" : value.batch_id}
                    onChange={(e) =>
                      e.target.value === "__custom"
                        ? set({ batch_id: "", unit_cost: numberToCurrencyInput(panel.credit_cost) })
                        : set({ batch_id: e.target.value, unit_cost: "" })
                    }
                  >
                    <option value="">Automático: lote mais antigo primeiro</option>
                    {availableBatches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label} · {formatCurrency(b.unit_cost)} · {plural(b.remaining, "restante", "restantes")}
                      </option>
                    ))}
                    <option value="__custom">Custo avulso (sem lote)</option>
                  </NativeSelect>
                </FormField>
              )}
              {(value.unit_cost !== "" || panel.billing_model === "postpaid") && (
                <FormField
                  label={panel.billing_model === "postpaid" ? "Preço fixo por crédito" : "Custo por crédito"}
                  htmlFor={`${idPrefix}-unit`}
                  optional={panel.billing_model === "postpaid"}
                  hint={panel.billing_model === "postpaid" ? "Deixe vazio para usar o preço da fatura do ciclo." : undefined}
                  className="sm:col-span-2"
                >
                  <MoneyInput id={`${idPrefix}-unit`} value={value.unit_cost} onChange={(v) => set({ unit_cost: v })} placeholder="Preço da fatura" />
                </FormField>
              )}
                </div>
              </details>

              {preview && (
                <Summary className="sm:col-span-2" tone={preview.warn ? "warning" : "default"}>
                  <p className="flex items-start gap-2">
                    {panel.billing_model === "postpaid" ? (
                      <Receipt className="mt-0.5 size-4 shrink-0 text-subtle-foreground" strokeWidth={1.75} />
                    ) : (
                      <Coins className="mt-0.5 size-4 shrink-0 text-subtle-foreground" strokeWidth={1.75} />
                    )}
                    <span>
                      <span className="text-muted-foreground">{preview.text}</span>
                      <span className="block font-medium">Custo estimado: {formatCurrency(preview.total)}</span>
                    </span>
                  </p>
                  {preview.warn && <p className="mt-1.5 text-xs text-warning">{preview.warn}</p>}
                  {partial && (
                    <p className="mt-1.5 flex items-start gap-2 text-xs text-muted-foreground">
                      <CalendarClock className="mt-px size-3.5 shrink-0" strokeWidth={1.75} />
                      Vence no painel em {formatDateBR(value.panel_expires_at || autoExpires)}. O sistema avisa em “Hoje” e no grupo do WhatsApp quando for hora de renovar no painel.
                    </p>
                  )}
                </Summary>
              )}
            </>
          )}
          {!panel && <p className="text-xs text-warning sm:col-span-2">Escolha o painel para registrar o crédito.</p>}
          <input type="hidden" value={usedAt} readOnly />
        </div>
      )}
    </div>
  );
}
