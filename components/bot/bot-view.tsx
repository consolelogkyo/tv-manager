"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  BellRing,
  CalendarClock,
  ChevronRight,
  Clock,
  History,
  Inbox,
  LayoutDashboard,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  Terminal,
  Users,
  Wifi,
} from "lucide-react";
import {
  checkBotConnection,
  listBotGroups,
  saveBotCommands,
  saveBotSettings,
  sendBotTest,
  sendDigestNow,
  type BotMessage,
  type BotPageData,
  type BotRun,
} from "@/app/actions/bot";
import { InboxCard, InboxHowTo, PanelAlertCard, RemindersCard, TemplateCard, tickStatus, UpcomingReminders } from "@/components/bot/bot-features";
import { ChatFrame, WhatsAppBubble } from "@/components/bot/whatsapp-text";
import { CheckRow, Summary } from "@/components/forms/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import type { ConnectionState, WhatsAppGroup } from "@/lib/bot/evolution";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const timeOnly = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

const TABS = [
  { id: "geral", label: "Visão geral", icon: LayoutDashboard },
  { id: "grupo", label: "Grupo", icon: Users },
  { id: "atendimento", label: "Atendimento", icon: Inbox },
  { id: "lembretes", label: "Lembretes", icon: BellRing },
  { id: "historico", label: "Histórico", icon: History },
] as const;
type Tab = (typeof TABS)[number]["id"];

const OUTCOME: Record<NonNullable<BotRun["outcome"]>, { label: string; variant: "success" | "warning" | "danger" | "default" | "accent" }> = {
  sent: { label: "Enviado", variant: "success" },
  dry_run: { label: "Simulação", variant: "accent" },
  skipped: { label: "Pulado", variant: "default" },
  failed: { label: "Falhou", variant: "danger" },
};

const STATUS: Record<BotMessage["status"], { label: string; variant: "success" | "warning" | "danger" | "accent" }> = {
  sending: { label: "Enviando", variant: "warning" },
  sent: { label: "Enviada", variant: "success" },
  dry_run: { label: "Simulação", variant: "accent" },
  failed: { label: "Falhou", variant: "danger" },
  received: { label: "Recebido", variant: "accent" },
  queued: { label: "Na fila", variant: "warning" },
  skipped: { label: "Cancelado", variant: "accent" },
};

const COMMANDS: [string, string][] = [
  ["!hoje", "aviso do dia, atualizado"],
  ["!vencendo", "vencem nos próximos 7 dias (ou !vencendo 15)"],
  ["!vencidos", "vencidos nos últimos 30 dias"],
  ["!renovacoes", "tudo que precisa renovar"],
  ["!cliente nome", "ficha de um cliente"],
  ["!clientes", "resumo da carteira (!clientes todos)"],
  ["!caixa", "caixa e resultado do mês"],
  ["!status", "situação do bot"],
  ["!pausar / !retomar", "desliga ou liga o aviso das 9h"],
  ["!renovei nome", "registra a renovação no painel (1 mês)"],
  ["!pendentes", "clientes esperando resposta"],
  ["!resolvido nome", "tira da lista de espera"],
  ["!ajuda", "lista dos comandos"],
];

function messageLabel(m: BotMessage): string {
  if (m.kind === "command") return "Comando recebido";
  if (m.kind === "command_reply") return "Resposta";
  if (m.kind === "test") return "Teste";
  if (m.kind === "panel_alert") return "Aviso de painel";
  if (m.kind === "client_notice") return "Cliente escreveu";
  if (m.kind === "group_reply") return "Resposta do grupo";
  if (m.kind === "client_reply") return "Enviada ao cliente";
  if (m.kind === "reminder") return "Lembrete ao cliente";
  if (m.kind === "group_note") return "Recado no grupo";
  return m.sent_by ? "Aviso (manual)" : "Aviso (automático)";
}

/** De que lado da conversa a mensagem aparece (visão de quem está no grupo ou no celular do atendimento). */
function bubbleSide(m: BotMessage): "in" | "out" {
  return m.kind === "command" || m.kind === "group_reply" || m.kind === "reminder" || m.kind === "client_reply" ? "out" : "in";
}

const CONNECTION: Record<ConnectionState, { label: string; variant: "success" | "warning" | "danger" | "default" }> = {
  open: { label: "Conectado", variant: "success" },
  connecting: { label: "Conectando…", variant: "warning" },
  close: { label: "Desconectado", variant: "danger" },
  unknown: { label: "Desconhecido", variant: "default" },
};

export function BotView({ data }: { data: BotPageData }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "geral") as Tab;
  const go = (next: Tab) => {
    const sp = new URLSearchParams(params.toString());
    sp.set("tab", next);
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  };
  const s = data.settings;

  const counts: Partial<Record<Tab, number>> = { atendimento: s.inbox_enabled ? data.waitingCount : 0 };

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Seções do bot" className="-mx-1 flex gap-1 overflow-x-auto px-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const count = counts[t.id] ?? 0;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => go(t.id)}
              className={cn(
                "inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3.5 text-sm font-medium transition-colors",
                tab === t.id ? "bg-primary/15 text-foreground shadow-[inset_0_0_0_1px_rgb(91_132_232/0.35)]" : "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
              )}
            >
              <Icon className="size-4" strokeWidth={1.75} />
              {t.label}
              {count > 0 && <span className="rounded-full bg-warning/20 px-1.5 text-[11px] leading-4 text-warning tabular-nums">{count}</span>}
            </button>
          );
        })}
      </div>

      {tab === "geral" && <OverviewTab data={data} go={go} />}
      {tab === "grupo" && <GroupTab data={data} />}
      {tab === "atendimento" && (
        <div className="grid items-start gap-5 *:min-w-0 lg:grid-cols-2">
          <InboxCard data={data} />
          <InboxHowTo groupName={s.digest_group_name} />
        </div>
      )}
      {tab === "lembretes" && (
        <div className="grid items-start gap-5 *:min-w-0 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="space-y-5">
            <RemindersCard data={data} />
            {data.templates.map((t) => (
              <TemplateCard key={t.key} template={t} hour={s.reminders_hour} />
            ))}
          </div>
          <div className="lg:sticky lg:top-4">
            <UpcomingReminders data={data} />
          </div>
        </div>
      )}
      {tab === "historico" && <HistoryTab data={data} />}

      <p className="text-xs text-subtle-foreground">A integração com o WhatsApp usa a Evolution API (evolution-api.com), software de código aberto da Evolution Foundation.</p>
    </div>
  );
}

/* ================================================================ Visão geral === */

function OverviewTab({ data, go }: { data: BotPageData; go: (t: Tab) => void }) {
  const s = data.settings;
  const [pending, startTransition] = useTransition();
  const [connection, setConnection] = useState<ConnectionState | null>(null);
  const tick = tickStatus(s.last_tick_at);

  const onCheck = () =>
    startTransition(async () => {
      const result = await checkBotConnection();
      if (!result.ok) toast.error(result.error);
      else setConnection(result.data?.state ?? "unknown");
    });

  const missing = [
    !data.configured && "variáveis EVOLUTION_API_URL / EVOLUTION_INSTANCE / EVOLUTION_API_KEY",
    !data.serviceRoleConfigured && "SUPABASE_SERVICE_ROLE_KEY",
    data.tickMissing && !data.dryRun && "BOT_TICK_SECRET (agendador)",
  ].filter(Boolean) as string[];

  const features: { icon: typeof Wifi; title: string; desc: string; on: boolean; tab: Tab; extra?: string }[] = [
    { icon: MessageCircle, title: "Aviso diário no grupo", desc: "Todo dia entre 9h e 10h, com vencimentos e pendências.", on: s.digest_enabled, tab: "grupo" },
    { icon: Terminal, title: "Comandos no grupo", desc: "!hoje, !vencendo, !cliente, !renovei e outros.", on: s.commands_enabled, tab: "grupo" },
    { icon: CalendarClock, title: "Renovar no painel", desc: "Aviso extra às 15h com quem vence no painel hoje.", on: s.panel_alert_enabled, tab: "grupo" },
    {
      icon: Inbox,
      title: "Mensagens de clientes",
      desc: "Um aviso no grupo por conversa; responda citando o aviso.",
      on: s.inbox_enabled,
      tab: "atendimento",
      extra: s.inbox_enabled && data.waitingCount > 0 ? `${data.waitingCount} esperando` : undefined,
    },
    { icon: BellRing, title: "Lembretes para clientes", desc: `Antes e depois do vencimento, a partir das ${s.reminders_hour}h.`, on: s.reminders_enabled, tab: "lembretes" },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-3">
        <StatusTile icon={Wifi} title="Conexão" hint={'Aparelho "TV Manager (bot)"'}>
          <div className="flex flex-wrap items-center gap-2">
            {connection ? <Badge variant={CONNECTION[connection].variant}>{CONNECTION[connection].label}</Badge> : <Badge>Não verificado</Badge>}
            <Button size="sm" variant="outline" onClick={onCheck} disabled={pending || !data.configured}>
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              Verificar
            </Button>
          </div>
        </StatusTile>
        <StatusTile icon={Clock} title="Agendador" hint="A VM chama o app a cada 2 min">
          <Badge variant={tick.variant}>{tick.label}</Badge>
        </StatusTile>
        <StatusTile icon={Users} title="Grupo dos sócios" hint="Onde o bot avisa e recebe comandos">
          <button type="button" onClick={() => go("grupo")} className="inline-flex cursor-pointer items-center gap-1 text-sm font-medium hover:text-primary-ink">
            {s.digest_group_name || s.digest_group_jid || <span className="text-warning">Nenhum grupo escolhido</span>}
            <ChevronRight className="size-3.5" />
          </button>
        </StatusTile>
      </div>

      {data.dryRun && <Summary tone="accent">Modo simulação: nada é enviado de verdade (ambiente local ou de teste).</Summary>}
      {missing.length > 0 && (
        <Summary tone="warning">
          Falta configurar na Vercel: {missing.join(", ")}. Passo a passo em <code>infra/whatsapp/README.md</code>.
        </Summary>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recursos</CardTitle>
          <CardDescription>O que o bot faz hoje. Clique para configurar.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <ul className="divide-y divide-border">
            {features.map((f) => {
              const Icon = f.icon;
              return (
                <li key={f.title}>
                  <button type="button" onClick={() => go(f.tab)} className="flex w-full cursor-pointer items-center gap-3 px-5 py-3 text-left hover:bg-white/[0.03]">
                    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", f.on ? "bg-success/12 text-success" : "bg-muted text-subtle-foreground")}>
                      <Icon className="size-4" strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{f.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{f.desc}</span>
                    </span>
                    {f.extra && <Badge variant="warning">{f.extra}</Badge>}
                    <Badge variant={f.on ? "success" : "default"}>{f.on ? "Ligado" : "Desligado"}</Badge>
                    <ChevronRight className="size-4 text-subtle-foreground" />
                  </button>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-4" /> Desligar o bot
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm text-muted-foreground md:grid-cols-2">
          <div className="rounded-lg border border-border bg-background px-3 py-2.5">
            <div className="mb-1 font-medium text-foreground">Aqui no app</div>
            Cada recurso tem sua caixa nas abas. &quot;Desligar comandos&quot; (aba Grupo) faz a Evolution parar de mandar mensagens ao app e desliga junto as
            mensagens de clientes.
          </div>
          <div className="rounded-lg border border-border bg-background px-3 py-2.5">
            <div className="mb-1 font-medium text-foreground">No celular do número</div>
            WhatsApp → Dispositivos conectados → &quot;TV Manager (bot)&quot; → Desconectar. A partir daí o bot não envia mais nada.
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function StatusTile({ icon: Icon, title, hint, children }: { icon: typeof Wifi; title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card px-4 py-3">
      <div className="flex items-center gap-2">
        <Icon className="size-4 text-subtle-foreground" strokeWidth={1.75} />
        <span className="text-sm font-semibold">{title}</span>
      </div>
      {children}
      <div className="text-xs text-subtle-foreground">{hint}</div>
    </div>
  );
}

/* ====================================================================== Grupo === */

function GroupTab({ data }: { data: BotPageData }) {
  const router = useRouter();
  const s = data.settings;
  const [pending, startTransition] = useTransition();
  const [enabled, setEnabled] = useState(s.digest_enabled);
  const [allClear, setAllClear] = useState(s.digest_send_all_clear);
  const [groupJid, setGroupJid] = useState(s.digest_group_jid);
  const [groupName, setGroupName] = useState(s.digest_group_name);
  const [groups, setGroups] = useState<WhatsAppGroup[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const dirty = enabled !== s.digest_enabled || allClear !== s.digest_send_all_clear || groupJid !== s.digest_group_jid;

  const run = (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    startTransition(async () => {
      try {
        await fn();
      } finally {
        setBusy(null);
      }
    });
  };

  const onLoadGroups = () =>
    run("groups", async () => {
      const result = await listBotGroups();
      if (!result.ok) return void toast.error(result.error);
      setGroups(result.data?.groups ?? []);
      if ((result.data?.groups ?? []).length === 0) toast.info("Nenhum grupo encontrado nesse número.");
    });

  const onSave = () =>
    run("save", async () => {
      const result = await saveBotSettings({ digest_enabled: enabled, digest_send_all_clear: allClear, digest_group_jid: groupJid, digest_group_name: groupName });
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    });

  const onToggleCommands = (next: boolean) =>
    run("commands", async () => {
      const result = await saveBotCommands(next);
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    });

  const onSend = (kind: "test" | "digest") =>
    run(kind, async () => {
      const result = kind === "test" ? await sendBotTest() : await sendDigestNow();
      if (!result.ok) toast.error(result.error);
      else toast.success(result.message);
      router.refresh();
    });

  return (
    <div className="grid items-start gap-5 *:min-w-0 lg:grid-cols-2">
      <div className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageCircle className="size-4" /> Aviso diário
              <Badge variant={s.digest_enabled ? "success" : "default"} className="ml-auto">
                {s.digest_enabled ? "Ligado" : "Desligado"}
              </Badge>
            </CardTitle>
            <CardDescription>Todo dia entre 9h e 10h (horário de Brasília), inclusive domingo.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5 rounded-lg border border-border bg-background px-3 py-2.5">
              <div className="text-xs text-muted-foreground">Grupo dos sócios</div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("text-sm font-medium", !(groupName || groupJid) && "text-muted-foreground")}>{groupName || groupJid || "Nenhum grupo escolhido"}</span>
                <Button size="sm" variant="outline" className="ml-auto" onClick={onLoadGroups} disabled={pending || !data.configured}>
                  {busy === "groups" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                  Trocar grupo
                </Button>
              </div>
              {groups && groups.length > 0 && (
                <NativeSelect
                  aria-label="Escolher grupo"
                  value={groupJid ?? ""}
                  onChange={(e) => {
                    const g = groups.find((x) => x.id === e.target.value);
                    setGroupJid(g?.id ?? null);
                    setGroupName(g?.subject ?? null);
                  }}
                >
                  <option value="">Escolha o grupo…</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.subject}
                      {g.size ? ` (${g.size} pessoas)` : ""}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </div>
            <CheckRow id="bot-enabled" checked={enabled} onChange={setEnabled}>
              <strong>Ligar o aviso diário automático</strong>
            </CheckRow>
            <CheckRow id="bot-all-clear" checked={allClear} onChange={setAllClear}>
              Mandar &quot;✅ Tudo em dia&quot; quando não houver pendências
            </CheckRow>
            <div className="flex flex-wrap gap-2">
              {dirty && (
                <Button onClick={onSave} disabled={pending}>
                  {busy === "save" && <Loader2 className="size-4 animate-spin" />}
                  Salvar
                </Button>
              )}
              <Button variant="outline" onClick={() => onSend("test")} disabled={pending || !s.digest_group_jid}>
                {busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                Mensagem de teste
              </Button>
              <Button variant="success" onClick={() => onSend("digest")} disabled={pending || !s.digest_group_jid}>
                {busy === "digest" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                Enviar aviso agora
              </Button>
            </div>
            {dirty && <p className="text-xs text-muted-foreground">Salve antes de enviar: os envios usam as configurações salvas.</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Terminal className="size-4" /> Comandos no grupo
              <Badge variant={s.commands_enabled ? "success" : "default"} className="ml-auto">
                {s.commands_enabled ? "Ligados" : "Desligados"}
              </Badge>
            </CardTitle>
            <CardDescription>
              Digite no grupo {s.digest_group_name ? <strong>{s.digest_group_name}</strong> : "dos sócios"} e o bot responde. Mensagens de outros grupos são
              descartadas sem guardar nada.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button
              size="sm"
              variant={s.commands_enabled ? "outline" : "default"}
              onClick={() => onToggleCommands(!s.commands_enabled)}
              disabled={pending || !s.digest_group_jid || (!data.dryRun && (!data.configured || data.commandsMissing.length > 0))}
            >
              {busy === "commands" && <Loader2 className="size-3.5 animate-spin" />}
              {s.commands_enabled ? "Desligar comandos" : "Ligar comandos"}
            </Button>
            {!data.dryRun && data.commandsMissing.length > 0 && <Summary tone="warning">Falta configurar na Vercel: {data.commandsMissing.join(" e ")}.</Summary>}
            {!s.digest_group_jid && <p className="text-xs text-muted-foreground">Escolha e salve o grupo dos sócios primeiro.</p>}
            <ul className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
              {COMMANDS.map(([cmd, desc]) => (
                <li key={cmd} className="min-w-0">
                  <code className="font-semibold text-foreground">{cmd}</code>
                  <span className="block text-xs text-muted-foreground">{desc}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle>Prévia do aviso de hoje</CardTitle>
            <CardDescription>Mesmos dados da tela Hoje, como aparece no grupo.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.preview?.text ? (
              <ChatFrame title={s.digest_group_name || "Grupo dos sócios"} className="max-h-[560px] overflow-y-auto">
                <WhatsAppBubble direction="in" sender="TV Manager (bot)" text={data.preview.text} time="09:00" />
              </ChatFrame>
            ) : (
              <p className="text-sm text-muted-foreground">Não foi possível montar a prévia.</p>
            )}
          </CardContent>
        </Card>
        <PanelAlertCard data={data} />
      </div>
    </div>
  );
}

/* ================================================================= Histórico === */

function HistoryTab({ data }: { data: BotPageData }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="grid items-start gap-5 *:min-w-0 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>Mensagens</CardTitle>
          <CardDescription>As últimas 30. Clique para ver o texto como saiu no WhatsApp.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data.messages.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted-foreground">Nenhuma mensagem ainda.</p>
          ) : (
            <ul className="divide-y divide-border">
              {data.messages.map((m) => {
                const isOpen = open === m.id;
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => m.body && setOpen(isOpen ? null : m.id)}
                      disabled={!m.body}
                      className="flex w-full cursor-pointer flex-wrap items-center gap-2 px-5 py-2.5 text-left text-sm hover:bg-white/[0.03] disabled:cursor-default"
                    >
                      <span className="w-24 shrink-0 text-muted-foreground tabular-nums">{dateTime.format(new Date(m.created_at))}</span>
                      <span className="font-medium">{messageLabel(m)}</span>
                      <Badge variant={STATUS[m.status].variant}>{STATUS[m.status].label}</Badge>
                      {m.body && <ChevronRight className={cn("ml-auto size-4 text-subtle-foreground transition-transform", isOpen && "rotate-90")} />}
                      {m.error && <span className="basis-full text-xs text-destructive">{m.error}</span>}
                    </button>
                    {isOpen && m.body && (
                      <div className="px-5 pb-3">
                        <ChatFrame>
                          <WhatsAppBubble
                            direction={bubbleSide(m)}
                            sender={bubbleSide(m) === "in" ? "TV Manager (bot)" : undefined}
                            text={m.body}
                            time={timeOnly.format(new Date(m.created_at))}
                          />
                        </ChatFrame>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Avisos diários</CardTitle>
          <CardDescription>Execuções do aviso das 9h e dos envios manuais.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma execução ainda.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {data.runs.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="w-24 shrink-0 text-muted-foreground tabular-nums">{dateTime.format(new Date(r.started_at))}</span>
                  <Badge variant="outline">{r.trigger === "cron" ? "Automático" : "Manual"}</Badge>
                  {r.outcome ? <Badge variant={OUTCOME[r.outcome].variant}>{OUTCOME[r.outcome].label}</Badge> : <Badge variant="warning">Em andamento</Badge>}
                  {r.detail && <span className="min-w-0 basis-full text-xs text-muted-foreground">{r.detail}</span>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
