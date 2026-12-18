import { isInternalCustomer, isRenewMonths, RENEW_PERIOD_META } from "@/lib/business";
import { formatDateBR, getDaysRemaining } from "@/lib/date";
import { formatCurrency, formatPercent, formatPhone } from "@/lib/format";
import { cashForMonth, portfolioStats, resultForMonth, todayAlerts, type CustomerAlert, type Ledger } from "@/lib/ledger";
import { clean, customerAlertLine, dayMonth, plural, weekdayDayMonth } from "@/lib/bot/digest";
import type { Customer } from "@/lib/types";

/**
 * Comandos digitados no grupo dos sócios ("!vencendo", "!cliente joão"…).
 * Funções puras: recebem o livro já montado e devolvem o texto da resposta.
 * Sem banco e sem rede, para dar para testar e pré-visualizar.
 */

export type CommandName =
  | "ajuda"
  | "hoje"
  | "vencendo"
  | "vencidos"
  | "renovacoes"
  | "cliente"
  | "clientes"
  | "caixa"
  | "status"
  | "pausar"
  | "retomar"
  | "renovei"
  | "pendentes"
  | "resolvido";

export type ParsedCommand = { name: CommandName; arg: string } | { name: "unknown"; word: string };

const ALIASES: Record<string, CommandName> = {
  ajuda: "ajuda",
  comandos: "ajuda",
  comando: "ajuda",
  help: "ajuda",
  menu: "ajuda",
  hoje: "hoje",
  aviso: "hoje",
  resumo: "hoje",
  vencendo: "vencendo",
  vencem: "vencendo",
  avencer: "vencendo",
  vencidos: "vencidos",
  vencido: "vencidos",
  atrasados: "vencidos",
  renovacoes: "renovacoes",
  renovacao: "renovacoes",
  renovar: "renovacoes",
  renovei: "renovei",
  renovado: "renovei",
  renovou: "renovei",
  pendentes: "pendentes",
  pendente: "pendentes",
  aguardando: "pendentes",
  mensagens: "pendentes",
  resolvido: "resolvido",
  respondido: "resolvido",
  respondi: "resolvido",
  cliente: "cliente",
  buscar: "cliente",
  busca: "cliente",
  clientes: "clientes",
  carteira: "clientes",
  caixa: "caixa",
  financeiro: "caixa",
  saldo: "caixa",
  status: "status",
  pausar: "pausar",
  retomar: "retomar",
  ativar: "retomar",
};

/** Minúsculas e sem acento: "Renovações" → "renovacoes". */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export const MAX_COMMAND_LENGTH = 200;

/** "!Vencendo 15" → { name: "vencendo", arg: "15" }. Devolve null se não for comando. */
export function parseCommand(text: string): ParsedCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("!") || trimmed.length > MAX_COMMAND_LENGTH) return null;
  const body = trimmed.slice(1).trim();
  const match = body.match(/^(\S+)\s*([\s\S]*)$/);
  if (!match) return null;
  const word = normalize(match[1]);
  const name = ALIASES[word];
  if (!name) return { name: "unknown", word: match[1].slice(0, 30) };
  return { name, arg: match[2].replace(/\s+/g, " ").trim() };
}

/** Número do argumento, com limites: "15" → 15; vazio ou inválido → padrão. */
export function parseDays(arg: string, fallback: number, max: number): number {
  const n = Number.parseInt(arg, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

const MAX_TEXT = 3800;

/** Junta as linhas sem passar do limite do WhatsApp; corta com "… e mais N". */
export function fit(header: string[], items: string[], footer: string[] = []): string {
  const base = [...header, ...footer].join("\n").length;
  const out: string[] = [];
  let size = base;
  for (let i = 0; i < items.length; i++) {
    const line = items[i];
    if (size + line.length + 1 > MAX_TEXT - 40) {
      out.push(`… e mais ${items.length - i}`);
      break;
    }
    out.push(line);
    size += line.length + 1;
  }
  return [...header, ...out, ...footer].join("\n");
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export function panelNameOf(ledger: Ledger, c: Customer): string | null {
  return c.panel_id ? (ledger.panelById.get(c.panel_id)?.name ?? null) : null;
}

function liveCustomers(ledger: Ledger): Customer[] {
  return ledger.data.customers.filter((c) => !c.canceled_at);
}

/* ------------------------------------------------------------------ !ajuda --- */

export function helpText(): string {
  return [
    "🤖 *Comandos do TV Manager*",
    "",
    "*!hoje* — aviso do dia, atualizado agora",
    "*!vencendo* — vencem nos próximos 7 dias (ou *!vencendo 15*)",
    "*!vencidos* — vencidos nos últimos 30 dias (ou *!vencidos 60*)",
    "*!renovacoes* — tudo que precisa renovar",
    "*!cliente nome* — ficha de um cliente (também por telefone)",
    "*!clientes* — resumo da carteira (*!clientes todos* ou *!clientes painel*)",
    "*!caixa* — caixa e resultado do mês",
    "",
    "*!renovei nome* — registra a renovação no painel (1 mês, gasta o crédito)",
    "*!renovei nome > painel* — renova em outro painel e move o cliente",
    "*!pendentes* — clientes esperando resposta no WhatsApp",
    "*!resolvido nome* — tira um cliente da lista de espera sem responder",
    "Para responder um cliente: *responda citando* o aviso dele aqui no grupo.",
    "",
    "*!status* — situação do bot",
    "*!pausar* / *!retomar* — desliga ou liga o aviso das 9h",
    "*!ajuda* — esta lista",
    "",
    "Pode digitar com ou sem acento.",
  ].join("\n");
}

export function unknownText(word: string): string {
  return `🤷 Não conheço o comando *!${clean(word)}*. Digite *!ajuda* para ver a lista.`;
}

/* --------------------------------------------------------------- !vencendo --- */

export function expiringText(ledger: Ledger, days: number): string {
  const { today } = ledger;
  const list: CustomerAlert[] = liveCustomers(ledger)
    .map((c) => ({ customer: c, days: getDaysRemaining(c.expires_at, today), panelName: panelNameOf(ledger, c) }))
    .filter((a) => a.days >= 0 && a.days <= days)
    .sort((a, b) => a.days - b.days || a.customer.name.localeCompare(b.customer.name, "pt-BR"));
  if (list.length === 0) return `✅ Ninguém vence nos próximos ${plural(days, "dia", "dias")}.`;
  return fit([`⏰ *Vencem nos próximos ${plural(days, "dia", "dias")}* (${list.length})`, ""], list.map(customerAlertLine));
}

/* ---------------------------------------------------------------- !vencidos --- */

export function overdueText(ledger: Ledger, days: number): string {
  const { today } = ledger;
  const list: CustomerAlert[] = liveCustomers(ledger)
    .map((c) => ({ customer: c, days: getDaysRemaining(c.expires_at, today), panelName: panelNameOf(ledger, c) }))
    .filter((a) => a.days < 0 && a.days >= -days)
    .sort((a, b) => b.days - a.days);
  if (list.length === 0) return `✅ Nenhum cliente vencido nos últimos ${plural(days, "dia", "dias")}.`;
  return fit([`🔴 *Vencidos nos últimos ${plural(days, "dia", "dias")}* (${list.length})`, ""], list.map(customerAlertLine), [
    "",
    "Para ver um cliente: *!cliente nome*",
  ]);
}

/* -------------------------------------------------------------- !renovacoes --- */

export function renewalsText(ledger: Ledger): string {
  const { today } = ledger;
  const alerts = todayAlerts(ledger);
  const all = liveCustomers(ledger).map((c) => ({ customer: c, days: getDaysRemaining(c.expires_at, today), panelName: panelNameOf(ledger, c) }));
  const soon = all.filter((a) => a.days >= 0 && a.days <= 7).sort((a, b) => a.days - b.days);
  const late = all.filter((a) => a.days < 0 && a.days >= -30).sort((a, b) => b.days - a.days);
  const panel = alerts.panelRenewals;

  if (soon.length + late.length + panel.length === 0) {
    return "✅ *Nada para renovar.* Ninguém vence nos próximos 7 dias, nenhum vencido nos últimos 30 e nada para renovar no painel.";
  }
  const items: string[] = [];
  const section = (title: string, lines: string[]) => {
    if (lines.length === 0) return;
    if (items.length > 0) items.push("");
    items.push(title, ...lines);
  };
  section(`⏰ *Vencem em até 7 dias* (${soon.length})`, soon.map(customerAlertLine));
  section(`🔴 *Vencidos, últimos 30 dias* (${late.length})`, late.map(customerAlertLine));
  section(
    `🔁 *Renovar no painel* (${panel.length})`,
    panel.map(({ customer: c, days, panelName, paidUntil }) =>
      [`• ${clean(c.name)}`, `painel vence ${days === 0 ? "hoje" : days < 0 ? `há ${-days} dias` : dayMonth(c.panel_expires_at ?? paidUntil)}`, `pago até ${dayMonth(paidUntil)}`, panelName ? clean(panelName) : null]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  return fit([`🔄 *Renovações pendentes* · ${weekdayDayMonth(today)}`, ""], items);
}

/* ----------------------------------------------------------------- !cliente --- */

function statusLine(c: Customer, today: string): string {
  if (c.canceled_at) return `⛔ cancelado em ${formatDateBR(c.canceled_at.slice(0, 10))}`;
  const days = getDaysRemaining(c.expires_at, today);
  const date = weekdayDayMonth(c.expires_at);
  if (days < 0) return `🔴 vencido há ${plural(-days, "dia", "dias")} (${date})`;
  if (days === 0) return `⚠️ vence *hoje* (${date})`;
  if (days === 1) return `⚠️ vence *amanhã* (${date})`;
  if (days <= 3) return `⚠️ vence em ${days} dias (${date})`;
  return `✅ ativo · vence ${date} (em ${days} dias)`;
}

function planLine(c: Customer): string {
  if (isInternalCustomer(c)) return `família / uso próprio · ${plural(c.screens, "tela", "telas")}`;
  const period = isRenewMonths(c.plan_months) ? RENEW_PERIOD_META[c.plan_months].label.toLowerCase() : `${c.plan_months} meses`;
  const parts = [formatCurrency(c.plan_value), period, plural(c.screens, "tela", "telas")];
  if (c.is_reseller) parts.push("revendedor");
  return parts.join(" · ");
}

function customerCard(ledger: Ledger, c: Customer): string {
  const panel = panelNameOf(ledger, c);
  const lastSale = ledger.data.sales
    .filter((s) => s.customer_id === c.id)
    .sort((a, b) => b.paid_at.localeCompare(a.paid_at) || b.created_at.localeCompare(a.created_at))[0];
  const lines = [`👤 *${clean(c.name)}*`, "", `Situação: ${statusLine(c, ledger.today)}`, `Plano: ${planLine(c)}`];
  if (panel || c.panel_expires_at) {
    lines.push(`Painel: ${panel ? clean(panel) : "—"}${c.panel_expires_at ? ` · no painel até ${formatDateBR(c.panel_expires_at)}` : ""}`);
  }
  if (c.app_name) lines.push(`App: ${clean(c.app_name)}`);
  lines.push(`WhatsApp: ${c.phone ? formatPhone(c.phone) : "sem número ⚠️"}`);
  if (c.mac_address) lines.push(`MAC: ${c.mac_address}`);
  if (lastSale) {
    lines.push(
      `Último pagamento: ${formatDateBR(lastSale.paid_at)} · ${formatCurrency(lastSale.gross_amount)} (${lastSale.kind === "new" ? "entrada" : "renovação"})`,
    );
  }
  if (c.notes) lines.push(`Obs.: ${clean(c.notes).slice(0, 150)}`);
  return lines.join("\n");
}

/**
 * Busca por nome (todas as palavras), telefone (4+ dígitos) ou MAC.
 * Ativos primeiro; dentro disso, ordem alfabética.
 */
export function findCustomers(customers: Customer[], query: string): Customer[] {
  const q = normalize(query);
  if (q.length < 2) return [];
  const digits = q.replace(/\D/g, "");
  const mac = q.replace(/[^0-9a-f]/g, "");
  const tokens = q.split(/\s+/).filter(Boolean);

  let matches: Customer[];
  if (digits.length >= 4 && digits.length === q.replace(/[\s()+-]/g, "").length) {
    matches = customers.filter((c) => (c.phone ?? "").includes(digits));
  } else if (/^([0-9a-f]{2}[:-]?){3,5}[0-9a-f]{0,2}$/.test(q) && mac.length >= 6) {
    matches = customers.filter((c) => c.mac_address.toLowerCase().replace(/[^0-9a-f]/g, "").includes(mac));
  } else {
    matches = customers.filter((c) => {
      const name = normalize(c.name);
      return tokens.every((t) => name.includes(t));
    });
  }
  matches.sort((a, b) => Number(Boolean(a.canceled_at)) - Number(Boolean(b.canceled_at)) || a.name.localeCompare(b.name, "pt-BR"));
  const exact = matches.filter((c) => normalize(c.name) === q);
  return exact.length === 1 ? exact : matches;
}

export function customerText(ledger: Ledger, query: string): string {
  if (normalize(query).length < 2) return "Digite o nome (ou parte dele) depois do comando. Exemplo: *!cliente joão*";
  const matches = findCustomers(ledger.data.customers, query);

  if (matches.length === 0) return `🔎 Nenhum cliente encontrado para "${clean(query).slice(0, 40)}".`;
  if (matches.length === 1) return customerCard(ledger, matches[0]);

  const shown = matches.slice(0, 10).map((c) => {
    const panel = panelNameOf(ledger, c);
    const status = c.canceled_at ? "cancelado" : `vence ${dayMonth(c.expires_at)}`;
    return [`• ${clean(c.name)}`, status, panel ? clean(panel) : null].filter(Boolean).join(" · ");
  });
  return [
    `🔎 *${matches.length} clientes* encontrados para "${clean(query).slice(0, 40)}":`,
    "",
    ...shown,
    ...(matches.length > 10 ? [`… e mais ${matches.length - 10}`] : []),
    "",
    "Digite um nome mais completo para ver a ficha.",
  ].join("\n");
}

/* ---------------------------------------------------------------- !clientes --- */

export function customersText(ledger: Ledger, arg: string): string {
  const { today } = ledger;
  const filter = normalize(arg);
  const active = liveCustomers(ledger).filter((c) => c.expires_at >= today);

  if (!filter) {
    const stats = portfolioStats(ledger.data.customers, ledger.data.panels, today);
    const alerts = todayAlerts(ledger);
    return [
      `👥 *Clientes* · ${weekdayDayMonth(today)}`,
      "",
      `Ativos: *${stats.active}* (${stats.paying} pagantes · ${stats.free} família)`,
      `Receita mensal (MRR): ${formatCurrency(stats.mrr)}`,
      "",
      "*Por painel:*",
      ...stats.byPanel.map((p) => `• ${clean(p.name)}: ${p.count}`),
      "",
      `Vencem em até 3 dias: ${alerts.expiring.length} · Vencidos (30 dias): ${alerts.overdue.length}`,
      "",
      "Lista: *!clientes todos* ou *!clientes* + nome do painel",
    ].join("\n");
  }

  let list = active;
  let title = "Clientes ativos";
  if (filter !== "todos" && filter !== "todas" && filter !== "lista") {
    const panels = ledger.data.panels.filter((p) => normalize(p.name).includes(filter));
    if (panels.length === 0) {
      const names = ledger.data.panels.map((p) => clean(p.name)).join(", ");
      return `Não achei o painel "${clean(arg).slice(0, 30)}". Painéis: ${names || "nenhum"}.\nPara buscar uma pessoa: *!cliente nome*`;
    }
    const ids = new Set(panels.map((p) => p.id));
    list = active.filter((c) => c.panel_id && ids.has(c.panel_id));
    title = `Clientes ativos · ${panels.map((p) => clean(p.name)).join(", ")}`;
  }
  if (list.length === 0) return `${title}: nenhum.`;
  const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return fit(
    [`👥 *${title}* (${sorted.length})`, ""],
    sorted.map((c) => {
      const panel = panelNameOf(ledger, c);
      return [`• ${clean(c.name)}`, `vence ${dayMonth(c.expires_at)}`, filter === "todos" && panel ? clean(panel) : null, isInternalCustomer(c) ? "família" : null]
        .filter(Boolean)
        .join(" · ");
    }),
  );
}

/* ------------------------------------------------------------------- !caixa --- */

export function cashText(ledger: Ledger): string {
  const month = ledger.today.slice(0, 7);
  const cash = cashForMonth(ledger, month);
  const result = resultForMonth(ledger, month);
  const label = `${MONTHS[Number(month.slice(5, 7)) - 1]}/${month.slice(0, 4)}`;
  return [
    `💰 *Caixa de ${label}*`,
    ledger.bank ? `Conta: ${clean(ledger.bank.name)}` : "Nenhuma conta bancária cadastrada.",
    "",
    `Saldo no início do mês: ${formatCurrency(cash.opening)}`,
    `Entradas: ${formatCurrency(cash.inflow)}`,
    `Saídas: ${formatCurrency(Math.abs(cash.outflow))}`,
    `*Saldo agora: ${formatCurrency(cash.closing)}*`,
    "",
    "📊 *Resultado do mês* (competência)",
    `Receita: ${formatCurrency(result.revenue)}`,
    `Custos: ${formatCurrency(result.costs)}`,
    `*Lucro: ${formatCurrency(result.profit)}*${result.margin !== null ? ` (margem ${formatPercent(result.margin)})` : ""}`,
    `Por sócio: ${formatCurrency(result.perPartner)}`,
  ].join("\n");
}
