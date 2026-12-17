import type { CustomerStatus } from "@/lib/date";
import type { Customer, PanelOption } from "@/lib/types";

/** Status exibido: o de vencimento ou "cancelado" (churn), que tem prioridade. */
export type DisplayStatus = CustomerStatus | "canceled";

export type EnrichedCustomer = Customer & {
  days: number;
  expiryStatus: CustomerStatus;
  status: DisplayStatus;
  /** Painel vinculado (somente visão dos sócios). */
  panel: PanelOption | null;
  /** Dias até vencer no painel (somente sócios; null sem validade). */
  panelDays: number | null;
  /** Pagou além da validade no painel → precisa renovar no painel sem cobrar. */
  needsPanelRenewal: boolean;
  /** Custo do(s) crédito(s) de 1 mês no painel atual (null sem painel). */
  monthlyCreditCost: number | null;
  /** Fim do mês de cortesia em andamento (último pagamento foi cortesia). */
  courtesyUntil: string | null;
};

export type StatusFilter = "all" | DisplayStatus | "panel";
