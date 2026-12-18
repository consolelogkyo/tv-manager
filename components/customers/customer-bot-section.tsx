"use client";

import { useEffect, useState, useTransition } from "react";
import { Bot, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { getCustomerBotInfo, saveCustomerBotPrefs, type CustomerBotInfo } from "@/app/actions/bot";
import { CheckRow, MoneyInput, Segmented } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SKIP_LABEL, TEMPLATE_LABEL } from "@/lib/bot/reminders";
import { formatDateBR, getTodayISO } from "@/lib/date";
import { numberToCurrencyInput } from "@/lib/format";
import type { Customer } from "@/lib/types";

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
    });

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer.id, customer.expires_at]);

  if (failed) return null;
  if (!info) {
    return (
      <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" /> Carregando regras do bot…
      </div>
    );
  }

  const effectiveOn = mode === "on" || (mode === "default" && info.defaultOn);
  const onSave = () =>
    startTransition(async () => {
      const result = await saveCustomerBotPrefs({
        customer_id: customer.id,
        reminders: mode,
        display_name: displayName,
        override_skip: skip,
        override_amount: amount,
        override_remind_on: remindOn,
      });
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      await load();
    });

  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Bot className="size-4" /> Bot de WhatsApp
      </h3>
      {!info.remindersEnabled && <p className="text-xs text-muted-foreground">Os lembretes automáticos estão desligados na tela Bot. As regras abaixo valem quando ligar.</p>}

      <div className="space-y-1.5">
        <div className="text-sm">Lembretes de renovação</div>
        <Segmented<Mode>
          name="Lembretes de renovação"
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: "default", label: "Padrão", hint: info.defaultOn ? "recebe (pagante)" : "não recebe (família/revenda)" },
            { value: "on", label: "Sempre" },
            { value: "off", label: "Nunca", hint: "cobramos no particular" },
          ]}
        />
        {effectiveOn && !info.hasPhone && <p className="text-xs text-warning">Sem WhatsApp válido no cadastro: o lembrete não sai.</p>}
      </div>

      <label className="block space-y-1 text-sm">
        <span>Como chamar nas mensagens</span>
        <Input value={displayName} maxLength={40} placeholder={info.firstName || "Primeiro nome do cadastro"} onChange={(e) => setDisplayName(e.target.value)} />
        <span className="block text-xs text-muted-foreground">Vazio = primeiro nome do cadastro ({info.firstName || "—"}).</span>
      </label>

      {effectiveOn && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <div className="text-sm font-medium">Só neste vencimento ({formatDateBR(customer.expires_at)})</div>
          <CheckRow id={`bot-skip-${customer.id}`} checked={skip} onChange={setSkip} tone="warning">
            Não mandar lembrete neste vencimento
          </CheckRow>
          {!skip && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span>Valor diferente</span>
                <MoneyInput id={`bot-amount-${customer.id}`} value={amount} onChange={setAmount} placeholder={numberToCurrencyInput(customer.plan_value)} />
              </label>
              <label className="space-y-1 text-sm">
                <span>Mandar só no dia</span>
                <Input type="date" min={getTodayISO()} value={remindOn} onChange={(e) => setRemindOn(e.target.value)} />
              </label>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Quando o cliente renovar, estas exceções deixam de valer sozinhas.</p>
        </div>
      )}

      {info.next.length > 0 && (
        <div className="text-xs text-muted-foreground">
          Próximos lembretes:{" "}
          {info.next.map((n, i) => (
            <span key={`${n.date}-${n.key}`}>
              {i > 0 && " · "}
              {formatDateBR(n.date)} ({TEMPLATE_LABEL[n.key].toLowerCase()}
              {n.skip ? `, não sai: ${SKIP_LABEL[n.skip]}` : ""})
            </span>
          ))}
        </div>
      )}

      <Button size="sm" onClick={onSave} disabled={pending}>
        {pending && <Loader2 className="size-3.5 animate-spin" />}
        Salvar regras do bot
      </Button>
    </div>
  );
}
