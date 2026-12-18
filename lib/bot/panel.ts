import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { logDbError, rpcErrorMessage } from "@/lib/action-utils";
import { findCustomers, normalize } from "@/lib/bot/commands";
import { clean, dayMonth, plural } from "@/lib/bot/digest";
import { creditsPerMonth } from "@/lib/business";
import { addMonthsISO, formatDateBR } from "@/lib/date";
import { todayAlerts, type Ledger } from "@/lib/ledger";

/**
 * Renovação mês a mês no painel, para quem pagou vários meses de uma vez
 * ("Só 1 mês" na renovação): aviso extra no grupo no dia em que vence no
 * painel e o comando !renovei, que registra o crédito e soma 1 mês.
 */

/** Aviso extra da tarde: quem vence no painel hoje (ou já venceu) e já pagou. */
export function panelAlertText(ledger: Ledger): string | null {
  const due = todayAlerts(ledger).panelRenewals.filter((a) => a.days <= 0);
  if (due.length === 0) return null;
  const lines = due.map(({ customer: c, days, panelName, paidUntil }) =>
    [
      `• *${clean(c.name)}*`,
      panelName ? clean(panelName) : null,
      days === 0 ? "vence no painel *hoje*" : `venceu no painel há ${plural(-days, "dia", "dias")}`,
      `pago até ${dayMonth(paidUntil)}`,
    ]
      .filter(Boolean)
      .join(" · "),
  );
  return [
    `🔁 *Renovar no painel hoje* (${due.length} · já pagaram)`,
    "",
    ...lines,
    "",
    "Depois de renovar no painel, responda *!renovei nome* (ou use o botão na tela Hoje).",
    "Para trocar de painel: *!renovei nome > painel*",
  ].join("\n");
}

/** Quantas renovações mensais ainda faltam até o fim do período pago. */
export function monthsLeft(panelUntil: string, paidUntil: string): number {
  let n = 0;
  let d = panelUntil;
  while (d < paidUntil && n < 36) {
    d = addMonthsISO(d, 1);
    n += 1;
  }
  return n;
}

export type RenewPlan =
  | { ok: false; text: string }
  | {
      ok: true;
      customerId: string;
      customerName: string;
      panelId: string;
      panelName: string;
      moving: boolean;
      credits: number;
      newPanelUntil: string;
      paidUntil: string;
    };

/** Decide o que o "!renovei" vai fazer (sem gravar). */
export function planPanelRenewal(ledger: Ledger, arg: string): RenewPlan {
  const [namePart, panelPart] = arg.split(">").map((s) => s.trim());
  if (!namePart || normalize(namePart).length < 2) {
    return { ok: false, text: "Digite o nome depois do comando. Exemplo: *!renovei joao* (ou *!renovei joao > next* para trocar de painel)." };
  }
  const live = ledger.data.customers.filter((c) => !c.canceled_at);
  const matches = findCustomers(live, namePart);
  if (matches.length === 0) return { ok: false, text: `🔎 Nenhum cliente ativo encontrado para "${clean(namePart).slice(0, 40)}".` };
  if (matches.length > 1) {
    const shown = matches.slice(0, 8).map((c) => `• ${clean(c.name)}`);
    return {
      ok: false,
      text: [`🔎 *${matches.length} clientes* para "${clean(namePart).slice(0, 40)}". Qual deles?`, "", ...shown, "", "Digite o nome mais completo."].join("\n"),
    };
  }
  const c = matches[0];
  const today = ledger.today;

  let panelId = c.panel_id;
  if (panelPart) {
    const q = normalize(panelPart);
    const found = ledger.panels.filter((p) => p.is_active && normalize(p.name).includes(q));
    if (found.length !== 1) {
      const names = ledger.panels.filter((p) => p.is_active).map((p) => clean(p.name)).join(", ");
      return { ok: false, text: `Não achei um painel único para "${clean(panelPart).slice(0, 30)}". Painéis ativos: ${names}.` };
    }
    panelId = found[0].id;
  }
  if (!panelId) return { ok: false, text: `*${clean(c.name)}* está sem painel. Escolha o painel: *!renovei ${firstWord(c.name)} > nome do painel*.` };
  const panel = ledger.panelById.get(panelId);
  if (!panel) return { ok: false, text: "Painel não encontrado." };

  const moving = panelId !== c.panel_id;
  if (c.expires_at < today) {
    return { ok: false, text: `*${clean(c.name)}* venceu em ${formatDateBR(c.expires_at)}. Primeiro registre o pagamento (renovação) no app.` };
  }
  if (!moving && c.panel_expires_at && c.panel_expires_at >= c.expires_at) {
    return {
      ok: false,
      text: `✅ *${clean(c.name)}* já está no painel até ${formatDateBR(c.panel_expires_at)} (pago até ${formatDateBR(c.expires_at)}). Nada para renovar.`,
    };
  }
  const base = !moving && c.panel_expires_at && c.panel_expires_at >= today ? c.panel_expires_at : today;
  return {
    ok: true,
    customerId: c.id,
    customerName: c.name,
    panelId,
    panelName: panel.name,
    moving,
    credits: creditsPerMonth(c.screens, panel.screens_per_credit),
    newPanelUntil: addMonthsISO(base, 1),
    paidUntil: c.expires_at,
  };
}

function firstWord(name: string): string {
  return normalize(name).split(/\s+/)[0] ?? "nome";
}

/** !renovei: registra o consumo de crédito e a nova validade no painel. */
export async function renoveiReply(admin: SupabaseClient, ledger: Ledger, arg: string): Promise<string> {
  const plan = planPanelRenewal(ledger, arg);
  if (!plan.ok) return plan.text;

  const { error } = await admin.rpc("tvm_bot_record_panel_renewal", {
    p: {
      customer_id: plan.customerId,
      panel_id: plan.moving ? plan.panelId : null,
      credits: plan.credits,
      used_at: ledger.today,
      panel_expires_at: plan.newPanelUntil,
      notes: "Registrado pelo bot (!renovei)",
    },
  });
  if (error) {
    logDbError("bot:renovei", error);
    return `❌ Não consegui registrar: ${rpcErrorMessage(error)}`;
  }

  const left = monthsLeft(plan.newPanelUntil, plan.paidUntil);
  return [
    `✅ *${clean(plan.customerName)}* renovado ${plan.moving ? "e movido para o" : "no"} *${clean(plan.panelName)}* até ${formatDateBR(plan.newPanelUntil)} · ${plural(plan.credits, "crédito", "créditos")}.`,
    `Pago até ${formatDateBR(plan.paidUntil)}${left > 0 ? ` · ${left === 1 ? "falta 1 renovação" : `faltam ${left} renovações`} no painel.` : " · último mês pago."}`,
  ].join("\n");
}
