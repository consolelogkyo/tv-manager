"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BellRing, CalendarClock, ChevronDown, Inbox, Loader2, MessageSquareText } from "lucide-react";
import { saveBotFeatures, saveBotTemplate, type BotPageData } from "@/app/actions/bot";
import { ChatFrame, WhatsAppBubble } from "@/components/bot/whatsapp-text";
import { CheckRow, Summary } from "@/components/forms/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { PLACEHOLDERS, renderTemplate, sampleVars, SKIP_LABEL, TEMPLATE_LABEL, TEMPLATE_MAX, templateError, type BotTemplate } from "@/lib/bot/reminders";
import { addDaysISO, getTodayISO } from "@/lib/date";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** Situação do agendador (a VM chama /api/bot/tick a cada 2 min). */
export function tickStatus(lastTickAt: string | null): { label: string; variant: "success" | "warning" | "danger"; ok: boolean } {
  if (!lastTickAt) return { label: "A VM ainda não chamou o app", variant: "danger", ok: false };
  const min = Math.round((Date.now() - new Date(lastTickAt).getTime()) / 60_000);
  if (min <= 6) return { label: `Agendador ok · ${dateTime.format(new Date(lastTickAt))}`, variant: "success", ok: true };
  return { label: `Agendador parado desde ${dateTime.format(new Date(lastTickAt))}`, variant: "warning", ok: false };
}

type FeaturePatch = Partial<Pick<BotPageData["settings"], "panel_alert_enabled" | "inbox_enabled" | "reminders_enabled" | "reminders_hour" | "reminders_daily_cap">>;

/** Salva uma parte dos recursos, mantendo o resto como está salvo. */
function useSaveFeatures(settings: BotPageData["settings"]) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const save = (patch: FeaturePatch) =>
    startTransition(async () => {
      const result = await saveBotFeatures({
        panel_alert_enabled: settings.panel_alert_enabled,
        inbox_enabled: settings.inbox_enabled,
        reminders_enabled: settings.reminders_enabled,
        reminders_hour: settings.reminders_hour,
        reminders_daily_cap: settings.reminders_daily_cap,
        ...patch,
      });
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    });
  return { save, pending };
}

/* ------------------------------------------------------ Renovar no painel --- */

export function PanelAlertCard({ data }: { data: BotPageData }) {
  const s = data.settings;
  const { save, pending } = useSaveFeatures(s);
  const [on, setOn] = useState(s.panel_alert_enabled);
  const dirty = on !== s.panel_alert_enabled;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarClock className="size-4" /> Renovar no painel
          <Badge variant={s.panel_alert_enabled ? "success" : "default"} className="ml-auto">
            {s.panel_alert_enabled ? "Ligado" : "Desligado"}
          </Badge>
        </CardTitle>
        <CardDescription>
          Para quem pagou vários meses e foi cadastrado no painel só por 1 mês. Às 15h, aviso extra no grupo com quem vence no painel <strong>hoje</strong> e
          ainda não foi renovado.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <CheckRow id="bot-panel-alert" checked={on} onChange={setOn}>
          <strong>Aviso extra às 15h</strong> no grupo
        </CheckRow>
        <p className="text-xs text-muted-foreground">
          Depois de renovar no painel, digite <code>!renovei nome</code> no grupo (gasta o crédito e soma 1 mês) ou use &quot;Renovei no painel&quot; na tela Hoje.
          Para trocar de painel: <code>!renovei nome &gt; painel</code>.
        </p>
        {dirty && (
          <Button size="sm" onClick={() => save({ panel_alert_enabled: on })} disabled={pending || !s.digest_group_jid}>
            {pending && <Loader2 className="size-3.5 animate-spin" />}
            Salvar
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------------------------------------------------- Mensagens de clientes --- */

const NOTICE_SAMPLE =
  "💬 *João* escreveu\n_cliente · vence 21/12 · NEXT_\n\n> Oi! Meu plano vence semana que vem, quero renovar 🙂\n\n↩️ Para responder, *cite esta mensagem* aqui no grupo.";

export function InboxCard({ data }: { data: BotPageData }) {
  const s = data.settings;
  const { save, pending } = useSaveFeatures(s);
  const [on, setOn] = useState(s.inbox_enabled);
  const dirty = on !== s.inbox_enabled;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Inbox className="size-4" /> Mensagens de clientes
          {s.inbox_enabled && data.waitingCount > 0 && <Badge variant="warning">{data.waitingCount} esperando</Badge>}
          <Badge variant={s.inbox_enabled ? "success" : "default"} className="ml-auto">
            {s.inbox_enabled ? "Ligado" : "Desligado"}
          </Badge>
        </CardTitle>
        <CardDescription>Quando um cliente escreve no número de atendimento, o grupo recebe um aviso.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <CheckRow id="bot-inbox" checked={on} onChange={setOn}>
          <strong>Avisar no grupo</strong> quando um cliente escrever
        </CheckRow>
        {!s.commands_enabled && <p className="text-xs text-warning">Ligue os comandos no grupo primeiro (usam o mesmo caminho).</p>}
        {dirty && (
          <Button size="sm" onClick={() => save({ inbox_enabled: on })} disabled={pending || !s.commands_enabled}>
            {pending && <Loader2 className="size-3.5 animate-spin" />}
            Salvar
          </Button>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            ["1 aviso por conversa", "As próximas mensagens do mesmo cliente não geram outro aviso."],
            ["Conversa ativa", "Se alguém respondeu pelo celular há menos de 15 min, o bot fica quieto."],
            ["Lembrete único", "Sem resposta em 30 min, ele lembra uma vez (das 8h às 22h)."],
            ["Privacidade", "O texto do cliente aparece só no grupo; o app não guarda a conversa."],
          ].map(([title, text]) => (
            <div key={title} className="rounded-lg border border-border bg-background px-3 py-2">
              <div className="text-sm font-medium">{title}</div>
              <div className="text-xs text-muted-foreground">{text}</div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/** Como chega no grupo e como responder (coluna da direita da aba Atendimento). */
export function InboxHowTo({ groupName }: { groupName: string | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquareText className="size-4" /> Como chega no grupo
        </CardTitle>
        <CardDescription>Exemplo do aviso. Para responder, cite o aviso e escreva: o bot entrega ao cliente e reage com ✅.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ChatFrame title={groupName || "Grupo dos sócios"}>
          <WhatsAppBubble direction="in" sender="TV Manager (bot)" text={NOTICE_SAMPLE} time="14:32" />
          <WhatsAppBubble direction="out" text="Oi João! Segue o pix para renovar 😉" time="14:33" />
        </ChatFrame>
        <ul className="space-y-1 text-xs text-muted-foreground">
          <li>
            <code>!pendentes</code> lista quem está esperando resposta.
          </li>
          <li>
            <code>!resolvido nome</code> tira da lista sem responder.
          </li>
          <li>Foto, áudio e arquivo: responda pelo celular do atendimento.</li>
        </ul>
      </CardContent>
    </Card>
  );
}

/* ---------------------------------------------------- Lembretes para clientes --- */

export function RemindersCard({ data }: { data: BotPageData }) {
  const s = data.settings;
  const { save, pending } = useSaveFeatures(s);
  const [on, setOn] = useState(s.reminders_enabled);
  const [hour, setHour] = useState(s.reminders_hour);
  const [cap, setCap] = useState(String(s.reminders_daily_cap));
  const dirty = on !== s.reminders_enabled || hour !== s.reminders_hour || Number(cap) !== s.reminders_daily_cap;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-4" /> Lembretes para clientes
          <Badge variant={s.reminders_enabled ? "success" : "default"} className="ml-auto">
            {s.reminders_enabled ? "Ligados" : "Desligados"}
          </Badge>
        </CardTitle>
        <CardDescription>
          Mensagem automática no WhatsApp do cliente antes e depois do vencimento. Vale para quem paga; família/cortesia e revenda ficam de fora. Exceções na
          ficha de cada cliente.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <CheckRow id="bot-reminders" checked={on} onChange={setOn}>
          <strong>Mandar lembretes automáticos</strong> para os clientes
        </CheckRow>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium">A partir de</span>
            <NativeSelect value={String(hour)} onChange={(e) => setHour(Number(e.target.value))} aria-label="Hora de começar">
              {Array.from({ length: 13 }, (_, i) => i + 8).map((h) => (
                <option key={h} value={h}>
                  {h}h
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Máximo por dia</span>
            <Input type="number" min={1} max={200} value={cap} onChange={(e) => setCap(e.target.value)} />
          </label>
        </div>
        <Summary tone="warning">
          Saem aos poucos (1 a cada 1–2 min), nunca depois das 21h, e o grupo recebe a lista. Mensagens automáticas de número não oficial podem levar a
          bloqueio: comece com poucos clientes.
        </Summary>
        {dirty && (
          <Button
            size="sm"
            onClick={() => save({ reminders_enabled: on, reminders_hour: hour, reminders_daily_cap: Math.round(Number(cap) || 0) })}
            disabled={pending || !s.digest_group_jid}
          >
            {pending && <Loader2 className="size-3.5 animate-spin" />}
            Salvar
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

export function TemplateCard({ template, hour }: { template: BotTemplate; hour: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [enabled, setEnabled] = useState(template.enabled);
  const [offset, setOffset] = useState(template.offset_days);
  const [body, setBody] = useState(template.body);
  const before = template.key === "reminder_before";
  const problem = templateError(body);
  const dirty = enabled !== template.enabled || offset !== template.offset_days || body !== template.body;
  const preview = useMemo(() => renderTemplate(body, sampleVars(getTodayISO(), template.key, offset)), [body, offset, template.key]);

  const insert = (key: string) => setBody((b) => (b.length + key.length <= TEMPLATE_MAX ? `${b}${b.endsWith(" ") || b.endsWith("\n") || !b ? "" : " "}${key}` : b));

  const onSave = () =>
    startTransition(async () => {
      const result = await saveBotTemplate({ key: template.key, enabled, offset_days: offset, body });
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {before ? <BellRing className="size-4 text-primary-ink" /> : <CalendarClock className="size-4 text-warning" />}
          Mensagem {TEMPLATE_LABEL[template.key].toLowerCase()}
          <Badge variant={template.enabled ? "success" : "default"} className="ml-auto">
            {template.enabled ? "Ativa" : "Inativa"}
          </Badge>
        </CardTitle>
        <CardDescription>
          {before ? "Sai antes do vencimento." : "Sai depois do vencimento, se o cliente ainda não renovou."} O {"{nome}"} é o primeiro nome do cadastro.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <CheckRow id={`tpl-${template.key}`} checked={enabled} onChange={setEnabled}>
              Ativa
            </CheckRow>
            <label className="flex items-center gap-2 text-sm">
              <Input type="number" min={1} max={15} className="w-20" value={offset} onChange={(e) => setOffset(Math.min(15, Math.max(1, Number(e.target.value) || 1)))} />
              {before ? "dias antes de vencer" : "dia(s) depois de vencer"}
            </label>
          </div>
          <Textarea rows={8} value={body} maxLength={TEMPLATE_MAX} onChange={(e) => setBody(e.target.value)} aria-invalid={Boolean(problem)} />
          <div className="flex flex-wrap gap-1.5">
            {PLACEHOLDERS.map((p) => (
              <button
                key={p.key}
                type="button"
                title={p.label}
                onClick={() => insert(p.key)}
                className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-xs text-muted-foreground hover:text-foreground"
              >
                {p.key}
              </button>
            ))}
            <span className="ml-auto self-center text-xs text-subtle-foreground tabular-nums">
              {body.length}/{TEMPLATE_MAX}
            </span>
          </div>
          <p className="text-xs text-subtle-foreground">
            Formatação do WhatsApp: *negrito*, _itálico_, ~riscado~, ```monoespaçado``` e &quot;&gt; &quot; no começo da linha para citação.
          </p>
          {problem && <p className="text-xs text-destructive">{problem}</p>}
          {dirty && (
            <Button size="sm" onClick={onSave} disabled={pending || Boolean(problem)}>
              {pending && <Loader2 className="size-3.5 animate-spin" />}
              Salvar mensagem
            </Button>
          )}
        </div>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">Como o cliente vê (exemplo)</div>
          <ChatFrame title="João">
            <WhatsAppBubble text={preview} time={hh(hour)} />
          </ChatFrame>
        </div>
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------- Próximos lembretes --- */

const weekdayFmt = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" });

function dayLabel(iso: string, today: string): { main: string; sub: string } {
  const d = new Date(`${iso}T12:00:00Z`);
  const wd = weekdayFmt.format(d).replace(".", "");
  const diff = Math.round((d.getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86_400_000);
  if (diff === 0) return { main: "Hoje", sub: `${wd} ${dayMonth(iso)}` };
  if (diff === 1) return { main: "Amanhã", sub: `${wd} ${dayMonth(iso)}` };
  return { main: wd.charAt(0).toUpperCase() + wd.slice(1), sub: dayMonth(iso) };
}

type Upcoming = BotPageData["upcoming"][number];

/** Lembretes dos próximos 7 dias em linha do tempo: um marco por dia, um cartão por lembrete. */
export function UpcomingReminders({ data }: { data: BotPageData }) {
  const today = getTodayISO();
  const [openId, setOpenId] = useState<string | null>(null);
  const days = useMemo(() => {
    const map = new Map<string, Upcoming[]>();
    for (let i = 0; i < 7; i++) map.set(addDaysISO(today, i), []);
    for (const u of data.upcoming) map.get(u.date)?.push(u);
    return [...map.entries()];
  }, [data.upcoming, today]);
  const going = data.upcoming.filter((u) => !u.skip).length;
  const skipped = data.upcoming.length - going;
  const time = hh(data.settings.reminders_hour);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Próximos lembretes</CardTitle>
        <CardDescription>
          {data.settings.reminders_enabled ? `Próximos 7 dias · saem a partir das ${data.settings.reminders_hour}h.` : "Lembretes desligados: isto é só a prévia dos próximos 7 dias."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-lg font-semibold tabular-nums">{going}</div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 rounded-full bg-success" aria-hidden="true" /> vão sair
            </div>
          </div>
          <div className="rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-lg font-semibold tabular-nums">{skipped}</div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 rounded-full bg-subtle-foreground" aria-hidden="true" /> não saem
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <BellRing className="size-3.5 text-primary-ink" strokeWidth={1.75} /> {TEMPLATE_LABEL.reminder_before}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="size-3.5 text-warning" strokeWidth={1.75} /> {TEMPLATE_LABEL.reminder_after}
          </span>
        </div>

        <ol className="relative">
          <span className="absolute top-2 bottom-2 left-[5px] w-px bg-border" aria-hidden="true" />
          {days.map(([date, items]) => {
            const label = dayLabel(date, today);
            return (
              <li key={date} className="relative pb-4 pl-6 last:pb-0">
                <span
                  className={cn(
                    "absolute top-1.5 left-0 size-[11px] rounded-full border-2 border-card",
                    items.length ? (date === today ? "bg-primary" : "bg-primary-ink/70") : "bg-muted",
                  )}
                  aria-hidden="true"
                />
                <div className="flex items-baseline gap-2">
                  <span className={cn("text-sm font-semibold", !items.length && "text-muted-foreground")}>{label.main}</span>
                  <span className="text-xs text-subtle-foreground">{label.sub}</span>
                  {items.length > 0 && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{items.length === 1 ? "1 lembrete" : `${items.length} lembretes`}</span>}
                </div>
                {items.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {items.map((u) => {
                      const id = `${date}-${u.customerId}-${u.key}`;
                      return <ReminderItem key={id} u={u} time={time} open={openId === id} onToggle={(o) => setOpenId(o ? id : null)} />;
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

function ReminderItem({ u, time, open, onToggle }: { u: Upcoming; time: string; open: boolean; onToggle: (open: boolean) => void }) {
  const after = u.key === "reminder_after";
  const Icon = after ? CalendarClock : BellRing;
  return (
    <li className={cn("rounded-lg border bg-background", u.skip ? "border-dashed border-border" : "border-border")}>
      <button
        type="button"
        onClick={() => u.text && onToggle(!open)}
        disabled={!u.text}
        aria-expanded={u.text ? open : undefined}
        className="flex w-full cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left disabled:cursor-default"
      >
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full",
            u.skip ? "bg-muted text-subtle-foreground" : after ? "bg-warning/12 text-warning" : "bg-primary/15 text-primary-ink",
          )}
        >
          <Icon className="size-3.5" strokeWidth={1.75} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-sm font-medium", u.skip && "text-muted-foreground")}>{u.customerName}</span>
          <span className="block truncate text-xs text-subtle-foreground">{u.skip ? SKIP_LABEL[u.skip] : TEMPLATE_LABEL[u.key]}</span>
        </span>
        {u.skip ? (
          <Badge variant="outline">Não sai</Badge>
        ) : (
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground" title={open ? "Fechar a mensagem" : "Ver a mensagem"}>
            <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
          </span>
        )}
      </button>
      {open && u.text && (
        <div className="px-2.5 pb-2.5">
          <ChatFrame>
            <WhatsAppBubble text={u.text} time={time} />
          </ChatFrame>
        </div>
      )}
    </li>
  );
}
