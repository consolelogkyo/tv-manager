"use client";

import { useEffect, useState, useTransition } from "react";
import { BellRing, Bot, Check, CalendarClock, CalendarCog, ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { getCustomerBotInfo, saveCustomerBotPrefs, type CustomerBotInfo } from "@/app/actions/bot";
import { CheckRow, MoneyInput, SwitchRow } from "@/components/forms/fields";
import { DetailSection } from "@/components/customers/detail-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SKIP_LABEL, TEMPLATE_LABEL } from "@/lib/bot/reminders";
import { isInternalCustomer } from "@/lib/business";
import { formatDateBR, getTodayISO } from "@/lib/date";
import { numberToCurrencyInput } from "@/lib/format";
import type { Customer } from "@/lib/types";
import { cn } from "@/lib/utils";

type Mode = "default" | "on" | "off";

/**
 * Regras do bot para um cliente (ficha, só sócios): recebe lembrete ou não,
 * como chamá-lo e exceções que valem só para o vencimento atual.
 */
export function CustomerBotSection({ customer }: { customer: Customer }) {
  const [info, setInfo] = useState<CustomerBotInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<Mode>("default");
  const [displayName, setDisplayName] = useState("");
  const [skip, setSkip] = useState(false);
  const [amount, setAmount] = useState("");
  const [remindOn, setRemindOn] = useState("");
  const [showExceptions, setShowExceptions] = useState(false);

  const load = () =>
    getCustomerBotInfo(customer.id).then((result) => {
      if (!result.ok || !result.data) return setFailed(true);
      const d = result.data;
      setInfo(d);
      const p = d.prefs;
      // Exceções só valem para o vencimento em que foram criadas.
      const current = p && p.override_due_date === customer.expires_at ? p : null;
      setMode(p?.reminders ?? "default");
      setDisplayName(p?.display_name ?? "");
      setSkip(current?.override_skip ?? false);
      setAmount(current?.override_amount != null ? numberToCurrencyInput(current.override_amount) : "");
      setRemindOn(current?.override_remind_on ?? "");
      if (current && (current.override_skip || current.override_amount != null || current.override_remind_on)) setShowExceptions(true);
    });

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer.id, customer.expires_at]);

  if (failed) return null;
  if (!info) {
    return (
      <DetailSection title="Bot de WhatsApp" icon={Bot}>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Carregando regras do bot…
        </div>
      </DetailSection>
    );
  }

  // "default" segue a regra automática (pagante recebe; família/cortesia e revenda não).
  // "on"/"off" só existem quando vocês escolhem o contrário da regra.
  const norm = (m: Mode): Mode => ((m === "on" && info.defaultOn) || (m === "off" && !info.defaultOn) ? "default" : m);
  const effectiveOn = mode === "on" || (mode === "default" && info.defaultOn);
  const setOn = (on: boolean) => setMode(on === info.defaultOn ? "default" : on ? "on" : "off");
  const ruleReason = info.defaultOn ? "cliente pagante" : isInternalCustomer(customer) ? "família/cortesia" : "cliente de revendedor";
  const switchHint =
    norm(mode) === "default"
      ? info.defaultOn
        ? "Automático: cliente pagante recebe."
        : `Automático: ${ruleReason} não recebe. Ligue para mandar mesmo assim.`
      : effectiveOn
        ? `Ligado por vocês, mesmo sendo ${ruleReason}.`
        : "Desligado por vocês (ex.: cobram no particular).";
  const saved = info.prefs;
  const savedCurrent = saved && saved.override_due_date === customer.expires_at ? saved : null;
  const dirty =
    norm(mode) !== norm(saved?.reminders ?? "default") ||
    displayName.trim() !== (saved?.display_name ?? "") ||
    skip !== (savedCurrent?.override_skip ?? false) ||
    amount !== (savedCurrent?.override_amount != null ? numberToCurrencyInput(savedCurrent.override_amount) : "") ||
    remindOn !== (savedCurrent?.override_remind_on ?? "");
  const exceptions = [skip && "não mandar", !skip && amount && "valor diferente", !skip && remindOn && "dia escolhido"].filter(Boolean) as string[];
  const shownName = displayName.trim() || info.firstName || "cliente";

  const onSave = () =>
    startTransition(async () => {
      const result = await saveCustomerBotPrefs({
        customer_id: customer.id,
        reminders: norm(mode),
        display_name: displayName,
        override_skip: skip,
        override_amount: amount,
        override_remind_on: remindOn,
      });
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      await load();
    });

  const status = !effectiveOn ? (
    <Badge variant="outline">Não recebe lembretes</Badge>
  ) : !info.hasPhone ? (
    <Badge variant="warning">Sem WhatsApp no cadastro</Badge>
  ) : skip ? (
    <Badge variant="warning">Pula este vencimento</Badge>
  ) : (
    <Badge variant="success">Recebe lembretes</Badge>
  );

  return (
    <DetailSection title="Bot de WhatsApp" icon={Bot} aside={status}>
      <div className="space-y-4">
        {!info.remindersEnabled && (
          <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">Os lembretes estão desligados na tela Bot. Estas regras passam a valer quando ligar.</p>
        )}

        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-background px-3 py-2.5">
            <SwitchRow id={`bot-reminders-${customer.id}`} checked={effectiveOn} onChange={setOn} label="Mandar lembretes de renovação" description={switchHint} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`bot-name-${customer.id}`} className="text-xs text-muted-foreground">
              Nome nas mensagens
            </label>
            <Input
              className="sm:max-w-xs"
              id={`bot-name-${customer.id}`}
              value={displayName}
              maxLength={40}
              placeholder={info.firstName || "Primeiro nome do cadastro"}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <p className="truncate text-xs text-subtle-foreground">
              Vai sair: <span className="text-foreground">“Olá {shownName}!…”</span>
            </p>
          </div>
        </div>

        {effectiveOn && (
          <div className="rounded-lg border border-border">
            <button
              type="button"
              onClick={() => setShowExceptions((v) => !v)}
              aria-expanded={showExceptions}
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-sm"
            >
              <CalendarCog className="size-4 text-subtle-foreground" strokeWidth={1.75} />
              <span className="font-medium">Exceções do vencimento {formatDateBR(customer.expires_at)}</span>
              {exceptions.length > 0 ? <Badge variant="accent">{exceptions.join(" · ")}</Badge> : <span className="text-xs text-subtle-foreground">nenhuma</span>}
              <ChevronDown className={cn("ml-auto size-4 text-muted-foreground transition-transform", showExceptions && "rotate-180")} />
            </button>
            {showExceptions && (
              <div className="space-y-3 border-t border-border px-3 py-3">
                <CheckRow id={`bot-skip-${customer.id}`} checked={skip} onChange={setSkip} tone="warning">
                  Não mandar lembrete neste vencimento
                  <span className="block text-xs text-muted-foreground">Ex.: não vamos cobrar este mês.</span>
                </CheckRow>
                {!skip && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor={`bot-amount-${customer.id}`} className="text-xs text-muted-foreground">
                        Valor na mensagem
                      </label>
                      <MoneyInput id={`bot-amount-${customer.id}`} value={amount} onChange={setAmount} placeholder={numberToCurrencyInput(customer.plan_value)} />
                      <p className="text-xs text-subtle-foreground">Vazio = valor do plano.</p>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor={`bot-date-${customer.id}`} className="text-xs text-muted-foreground">
                        Mandar só no dia
                      </label>
                      <Input id={`bot-date-${customer.id}`} type="date" min={getTodayISO()} value={remindOn} onChange={(e) => setRemindOn(e.target.value)} />
                      <p className="text-xs text-subtle-foreground">Vazio = datas normais.</p>
                    </div>
                  </div>
                )}
                <p className="text-xs text-subtle-foreground">Quando o cliente renovar, as exceções deixam de valer sozinhas.</p>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="text-xs text-muted-foreground">Próximos lembretes</div>
            {info.next.length === 0 ? (
              <p className="text-xs text-subtle-foreground">Nenhum nos próximos 60 dias.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {info.next.map((n) => (
                  <span
                    key={`${n.date}-${n.key}`}
                    title={n.skip ? `Não sai: ${SKIP_LABEL[n.skip]}` : TEMPLATE_LABEL[n.key]}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs",
                      n.skip ? "border-dashed border-border text-subtle-foreground line-through" : "border-border bg-background text-foreground",
                    )}
                  >
                    {n.key === "reminder_after" ? (
                      <CalendarClock className="size-3 text-warning" strokeWidth={1.75} />
                    ) : (
                      <BellRing className="size-3 text-primary-ink" strokeWidth={1.75} />
                    )}
                    {formatDateBR(n.date).slice(0, 5)} · {n.key === "reminder_after" ? "depois" : "antes"}
                  </span>
                ))}
              </div>
            )}
          </div>
          {dirty || pending ? (
            <Button size="sm" onClick={onSave} disabled={pending}>
              {pending && <Loader2 className="size-3.5 animate-spin" />}
              Salvar regras do bot
            </Button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-subtle-foreground">
              <Check className="size-3.5" /> Regras salvas
            </span>
          )}
        </div>
      </div>
    </DetailSection>
  );
}
