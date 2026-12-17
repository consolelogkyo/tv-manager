"use client";

import { createContext, useContext, useMemo } from "react";
import { buildLedger, type Ledger } from "@/lib/ledger";
import type { LedgerData } from "@/lib/types";

const LedgerContext = createContext<Ledger | null>(null);

/** Disponibiliza o livro-caixa calculado para os componentes dos sócios. */
export function LedgerProvider({ data, today, children }: { data: LedgerData; today: string; children: React.ReactNode }) {
  const ledger = useMemo(() => buildLedger(data, today), [data, today]);
  return <LedgerContext.Provider value={ledger}>{children}</LedgerContext.Provider>;
}

export function useLedger(): Ledger {
  const ledger = useContext(LedgerContext);
  if (!ledger) throw new Error("useLedger fora do LedgerProvider");
  return ledger;
}

/** Versão opcional (revendedor não tem livro-caixa). */
export function useOptionalLedger(): Ledger | null {
  return useContext(LedgerContext);
}
