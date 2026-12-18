"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, MessageCircle, RefreshCw, Send, ShieldAlert, Terminal, Wifi } from "lucide-react";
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
import { BotFeatures, UpcomingReminders } from "@/components/bot/bot-features";
import { CheckRow, Summary } from "@/components/forms/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import type { ConnectionState, WhatsAppGroup } from "@/lib/bot/evolution";

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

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

const CONNECTION: Record<ConnectionState, { label: string; variant: "success" | "warning" | "danger" | "default" }> = {
  open: { label: "Conectado", variant: "success" },
  connecting: { label: "Conectando…", variant: "warning" },
  close: { label: "Desconectado", variant: "danger" },
  unknown: { label: "Desconhecido", variant: "default" },
};

export function BotView({ data }: { data: BotPageData }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [enabled, setEnabled] = useState(data.settings.digest_enabled);
  const [allClear, setAllClear] = useState(data.settings.digest_send_all_clear);
  const [groupJid, setGroupJid] = useState(data.settings.digest_group_jid);
  const [groupName, setGroupName] = useState(data.settings.digest_group_name);
  const [groups, setGroups] = useState<WhatsAppGroup[] | null>(null);
  const [connection, setConnection] = useState<ConnectionState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const dirty =
    enabled !== data.settings.digest_enabled ||
    allClear !== data.settings.digest_send_all_clear ||
    groupJid !== data.settings.digest_group_jid;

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

  const onCheck = () =>
    run("connection", async () => {
      const result = await checkBotConnection();
      if (!result.ok) toast.error(result.error);
      else setConnection(result.data?.state ?? "unknown");
    });

  const onLoadGroups = () =>
    run("groups", async () => {
      const result = await listBotGroups();
      if (!result.ok) return void toast.error(result.error);
      setGroups(result.data?.groups ?? []);
      if ((result.data?.groups ?? []).length === 0) toast.info("Nenhum grupo encontrado nesse número.");
    });

  const onSave = () =>
    run("save", async () => {
      const result = await saveBotSettings({
        digest_enabled: enabled,
        digest_send_all_clear: allClear,
        digest_group_jid: groupJid,
        digest_group_name: groupName,
      });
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

  const missing = [
    !data.configured && "variáveis EVOLUTION_API_URL / EVOLUTION_INSTANCE / EVOLUTION_API_KEY",
    !data.serviceRoleConfigured && "SUPABASE_SERVICE_ROLE_KEY",
  ].filter(Boolean) as string[];

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wifi className="size-4" /> Conexão
            </CardTitle>
            <CardDescription>Número de atendimento, vinculado como aparelho &quot;TV Manager (bot)&quot;.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {connection ? <Badge variant={CONNECTION[connection].variant}>{CONNECTION[connection].label}</Badge> : <Badge>Não verificado</Badge>}
              {data.dryRun && <Badge variant="accent">Modo simulação: nada é enviado de verdade</Badge>}
              <Button size="sm" variant="outline" onClick={onCheck} disabled={pending || !data.configured}>
                {busy === "connection" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                Verificar
              </Button>
            </div>
            {missing.length > 0 && (
              <Summary tone="warning">
                Falta configurar na Vercel: {missing.join(" e ")}. Passo a passo em <code>infra/whatsapp/README.md</code>.
              </Summary>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageCircle className="size-4" /> Aviso diário
            </CardTitle>
            <CardDescription>Todo dia entre 9h e 10h (horário de Brasília), inclusive domingo.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <div className="text-sm font-medium">Grupo dos sócios</div>
              <div className="flex items-center gap-2 text-sm">
                <span className={groupName || groupJid ? "text-foreground" : "text-muted-foreground"}>{groupName || groupJid || "Nenhum grupo escolhido"}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={onLoadGroups} disabled={pending || !data.configured}>
                  {busy === "groups" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                  Buscar grupos do número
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
              <Button onClick={onSave} disabled={pending || !dirty}>
                {busy === "save" && <Loader2 className="size-4 animate-spin" />}
                Salvar
              </Button>
              <Button variant="outline" onClick={() => onSend("test")} disabled={pending || !data.settings.digest_group_jid}>
                {busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                Mensagem de teste
              </Button>
              <Button variant="success" onClick={() => onSend("digest")} disabled={pending || !data.settings.digest_group_jid}>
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
            </CardTitle>
            <CardDescription>
              Digite no grupo {data.settings.digest_group_name ? <strong>{data.settings.digest_group_name}</strong> : "dos sócios"} e o bot responde. Só funciona nesse
              grupo; mensagens de clientes e de outros grupos são descartadas sem guardar nada.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={data.settings.commands_enabled ? "success" : "default"}>{data.settings.commands_enabled ? "Ligados" : "Desligados"}</Badge>
              <Button
                size="sm"
                variant={data.settings.commands_enabled ? "outline" : "default"}
                onClick={() => onToggleCommands(!data.settings.commands_enabled)}
                disabled={pending || !data.settings.digest_group_jid || (!data.dryRun && (!data.configured || data.commandsMissing.length > 0))}
              >
                {busy === "commands" && <Loader2 className="size-3.5 animate-spin" />}
                {data.settings.commands_enabled ? "Desligar comandos" : "Ligar comandos"}
              </Button>
            </div>
            {!data.dryRun && data.commandsMissing.length > 0 && (
              <Summary tone="warning">Falta configurar na Vercel: {data.commandsMissing.join(" e ")}.</Summary>
            )}
            {!data.settings.digest_group_jid && <p className="text-xs text-muted-foreground">Escolha e salve o grupo dos sócios primeiro.</p>}
            <ul className="grid gap-1 text-sm">
              {COMMANDS.map(([cmd, desc]) => (
                <li key={cmd} className="flex flex-wrap gap-x-2">
                  <code className="font-semibold text-foreground">{cmd}</code>
                  <span className="text-muted-foreground">{desc}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <BotFeatures data={data} />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="size-4" /> Desligar o bot
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>
              <strong className="text-foreground">Aqui no app:</strong> desmarque &quot;Ligar o aviso diário&quot; e salve. O cron continua rodando, mas não envia nada.
              Para os comandos, clique em &quot;Desligar comandos&quot;: a Evolution para de mandar mensagens ao app. Lembretes, aviso de painel e mensagens de
              clientes têm cada um sua caixa nos cards acima.
            </p>
            <p>
              <strong className="text-foreground">No celular do número:</strong> WhatsApp → Dispositivos conectados → &quot;TV Manager (bot)&quot; → Desconectar. A partir
              daí o bot não consegue enviar mais nada.
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle>Prévia do aviso de hoje</CardTitle>
            <CardDescription>Mesmos dados da tela Hoje. É exatamente o texto que vai para o grupo.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.preview?.text ? (
              <pre className="max-h-[420px] overflow-auto rounded-lg border border-border bg-background p-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap">
                {data.preview.text}
              </pre>
            ) : (
              <p className="text-sm text-muted-foreground">Não foi possível montar a prévia.</p>
            )}
          </CardContent>
        </Card>

        <UpcomingReminders data={data} />

        <Card>
          <CardHeader>
            <CardTitle>Últimas execuções</CardTitle>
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
                    {r.detail && <span className="min-w-0 basis-full text-xs text-muted-foreground sm:basis-auto">{r.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Mensagens</CardTitle>
          </CardHeader>
          <CardContent>
            {data.messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma mensagem ainda.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {data.messages.map((m) => (
                  <li key={m.id} className="space-y-1 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="w-24 shrink-0 text-muted-foreground tabular-nums">{dateTime.format(new Date(m.created_at))}</span>
                      <Badge variant="outline">{messageLabel(m)}</Badge>
                      <Badge variant={STATUS[m.status].variant}>{STATUS[m.status].label}</Badge>
                    </div>
                    {m.error && <p className="text-xs text-destructive">{m.error}</p>}
                    {m.body && (
                      <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer">Ver texto</summary>
                        <pre className="mt-1 font-sans whitespace-pre-wrap">{m.body}</pre>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <p className="text-xs text-subtle-foreground">
          A integração com o WhatsApp usa a Evolution API (evolution-api.com), software de código aberto da Evolution Foundation.
        </p>
      </div>
    </div>
  );
}
