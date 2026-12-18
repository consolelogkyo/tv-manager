"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BellRing, CalendarClock, Clock, Inbox, Loader2 } from "lucide-react";
import { saveBotFeatures, saveBotTemplate, type BotPageData } from "@/app/actions/bot";
import { CheckRow, Summary } from "@/components/forms/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { PLACEHOLDERS, renderTemplate, sampleVars, SKIP_LABEL, TEMPLATE_LABEL, TEMPLATE_MAX, templateError, type BotTemplate } from "@/lib/bot/reminders";
import { getTodayISO } from "@/lib/date";

const dateTime = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Situação do agendador (a VM chama /api/bot/tick a cada 2 min). */
function tickStatus(lastTickAt: string | null): { label: string; variant: "success" | "warning" | "danger" } {
  if (!lastTickAt) return { label: "A VM ainda não chamou o app", variant: "danger" };
  const min = Math.round((Date.now() - new Date(lastTickAt).getTime()) / 60_000);
  if (min <= 6) return { label: `Agendador ok · ${dateTime.format(new Date(lastTickAt))}`, variant: "success" };
  return { label: `Agendador parado desde ${dateTime.format(new Date(lastTickAt))}`, variant: "warning" };
}

export function BotFeatures({ data }: { data: BotPageData }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const s = data.settings;
  const [panelAlert, setPanelAlert] = useState(s.panel_alert_enabled);
  const [inbox, setInbox] = useState(s.inbox_enabled);
  const [reminders, setReminders] = useState(s.reminders_enabled);
  const [hour, setHour] = useState(s.reminders_hour);
  const [cap, setCap] = useState(String(s.reminders_daily_cap));

  const dirty =
    panelAlert !== s.panel_alert_enabled ||
    inbox !== s.inbox_enabled ||
    reminders !== s.reminders_enabled ||
    hour !== s.reminders_hour ||
    Number(cap) !== s.reminders_daily_cap;
  const noGroup = !s.digest_group_jid;
  const tick = tickStatus(s.last_tick_at);

  const onSave = () =>
    startTransition(async () => {
      const result = await saveBotFeatures({
        panel_alert_enabled: panelAlert,
        inbox_enabled: inbox,
        reminders_enabled: reminders,
        reminders_hour: hour,
        reminders_daily_cap: Math.round(Number(cap) || 0),
      });
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    });

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="size-4" /> Agendador
          </CardTitle>
          <CardDescription>
            A VM chama o app a cada 2 minutos. É ele que manda os lembretes para clientes, o aviso de painel da tarde e o lembrete de quem está esperando
            resposta.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Badge variant={tick.variant}>{tick.label}</Badge>
          {data.tickMissing && !data.dryRun && <Summary tone="warning">Falta configurar BOT_TICK_SECRET na Vercel e o agendador na VM.</Summary>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock className="size-4" /> Renovar no painel
          </CardTitle>
          <CardDescription>
            Para quem pagou vários meses e foi cadastrado no painel só por 1 mês. O aviso das 9h já lista quem vence no painel em até 3 dias; este é um aviso
            extra às 15h, só com quem vence no painel <strong>hoje</strong> e ainda não foi renovado.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <CheckRow id="bot-panel-alert" checked={panelAlert} onChange={setPanelAlert}>
            <strong>Aviso extra às 15h</strong> no grupo
          </CheckRow>
          <p className="text-xs text-muted-foreground">
            Depois de renovar no painel, digite <code>!renovei nome</code> no grupo (gasta o crédito e soma 1 mês) ou use o botão &quot;Renovei no painel&quot; na tela
            Hoje. Para trocar de painel: <code>!renovei nome &gt; painel</code>.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Inbox className="size-4" /> Mensagens de clientes
            {s.inbox_enabled && data.waitingCount > 0 && <Badge variant="warning">{data.waitingCount} esperando</Badge>}
          </CardTitle>
          <CardDescription>
            Quando um cliente escreve no número de atendimento, o grupo recebe <strong>um aviso por conversa</strong>, não um por mensagem. Se alguém respondeu
            pelo celular nos últimos 15 min, o bot fica quieto. Sem resposta em 30 min, ele lembra uma vez (das 8h às 22h).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <CheckRow id="bot-inbox" checked={inbox} onChange={setInbox}>
            <strong>Avisar no grupo</strong> quando um cliente escrever
          </CheckRow>
          {!s.commands_enabled && <p className="text-xs text-muted-foreground">Ligue os comandos no grupo primeiro (usam o mesmo caminho).</p>}
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>
              Para responder: <strong>cite o aviso</strong> do cliente no grupo e escreva a resposta. O bot entrega e reage com ✅.
            </li>
            <li>
              <code>!pendentes</code> lista quem espera; <code>!resolvido nome</code> tira da lista sem responder.
            </li>
            <li>O texto do cliente aparece só no aviso do grupo; o app não guarda o conteúdo das conversas.</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BellRing className="size-4" /> Lembretes para clientes
          </CardTitle>
          <CardDescription>
            Mensagem automática no WhatsApp do cliente antes e depois do vencimento. Vale para quem paga; família/cortesia e clientes de revendedor ficam de
            fora. Dá para ligar, desligar ou abrir exceções na ficha de cada cliente.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <CheckRow id="bot-reminders" checked={reminders} onChange={setReminders}>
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
          <Summary>
            Saem aos poucos (1 a cada 1–2 min), nunca depois das 21h. O grupo recebe a lista de quem vai receber. Se o cliente renovar antes, o lembrete é
            cancelado. Mensagens automáticas de número não oficial podem levar a bloqueio: comece com poucos clientes.
          </Summary>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={onSave} disabled={pending || !dirty || (noGroup && (inbox || reminders || panelAlert))}>
              {pending && <Loader2 className="size-4 animate-spin" />}
              Salvar
            </Button>
            {dirty && <span className="text-xs text-muted-foreground">Vale para os três cards acima (painel, mensagens, lembretes).</span>}
          </div>
        </CardContent>
      </Card>

      {data.templates.map((t) => (
        <TemplateCard key={t.key} template={t} />
      ))}
    </>
  );
}

function TemplateCard({ template }: { template: BotTemplate }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [enabled, setEnabled] = useState(template.enabled);
  const [offset, setOffset] = useState(template.offset_days);
  const [body, setBody] = useState(template.body);
  const before = template.key === "reminder_before";
  const problem = templateError(body);
  const dirty = enabled !== template.enabled || offset !== template.offset_days || body !== template.body;
  const preview = useMemo(() => {
    return renderTemplate(body, sampleVars(getTodayISO(), template.key, offset));
  }, [body, offset, template.key]);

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
        <CardTitle>Mensagem: {TEMPLATE_LABEL[template.key].toLowerCase()}</CardTitle>
        <CardDescription>
          {before ? "Sai antes do vencimento." : "Sai depois do vencimento, se o cliente ainda não renovou."} O nome do cliente é preenchido pelo sistema com o
          primeiro nome do cadastro.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <CheckRow id={`tpl-${template.key}`} checked={enabled} onChange={setEnabled}>
            Ativa
          </CheckRow>
          <label className="flex items-center gap-2 text-sm">
            <Input type="number" min={1} max={15} className="w-20" value={offset} onChange={(e) => setOffset(Math.min(15, Math.max(1, Number(e.target.value) || 1)))} />
            {before ? "dias antes de vencer" : "dia(s) depois de vencer"}
          </label>
        </div>
        <Textarea rows={6} value={body} maxLength={TEMPLATE_MAX} onChange={(e) => setBody(e.target.value)} aria-invalid={Boolean(problem)} />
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
          <span className="self-center text-xs text-subtle-foreground">
            {body.length}/{TEMPLATE_MAX}
          </span>
        </div>
        {problem && <p className="text-xs text-destructive">{problem}</p>}
        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Prévia (exemplo):</div>
          <pre className="rounded-lg border border-border bg-background p-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap">{preview}</pre>
        </div>
        <Button onClick={onSave} disabled={pending || !dirty || Boolean(problem)}>
          {pending && <Loader2 className="size-4 animate-spin" />}
          Salvar mensagem
        </Button>
      </CardContent>
    </Card>
  );
}

/** Coluna da direita: quem recebe lembrete nos próximos 7 dias. */
export function UpcomingReminders({ data }: { data: BotPageData }) {
  const today = getTodayISO();
  const groups = useMemo(() => {
    const map = new Map<string, BotPageData["upcoming"]>();
    for (const u of data.upcoming) map.set(u.date, [...(map.get(u.date) ?? []), u]);
    return [...map.entries()];
  }, [data.upcoming]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Próximos lembretes (7 dias)</CardTitle>
        <CardDescription>
          {data.settings.reminders_enabled ? `Saem a partir das ${data.settings.reminders_hour}h.` : "Os lembretes estão desligados: esta é só a prévia."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum lembrete nos próximos 7 dias.</p>
        ) : (
          <div className="space-y-3 text-sm">
            {groups.map(([date, items]) => (
              <div key={date}>
                <div className="mb-1 text-xs font-semibold text-muted-foreground">{date === today ? "Hoje" : dayMonth(date)}</div>
                <ul className="space-y-1">
                  {items.map((u) => (
                    <li key={`${u.customerId}-${u.key}`} className="flex flex-wrap items-center gap-2">
                      <span className={u.skip ? "text-muted-foreground line-through" : "text-foreground"}>{u.customerName}</span>
                      <Badge variant="outline">{TEMPLATE_LABEL[u.key]}</Badge>
                      {u.skip && <span className="text-xs text-muted-foreground">{SKIP_LABEL[u.skip]}</span>}
                      {u.text && (
                        <details className="basis-full text-xs text-muted-foreground">
                          <summary className="cursor-pointer">Ver mensagem</summary>
                          <pre className="mt-1 font-sans whitespace-pre-wrap">{u.text}</pre>
                        </details>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
