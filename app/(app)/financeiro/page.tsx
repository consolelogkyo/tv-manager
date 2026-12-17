import type { Metadata } from "next";
import { Suspense } from "react";
import { getLedgerData } from "@/app/actions/finance";
import { FinanceView } from "@/components/finance/finance-view";
import { LedgerProvider } from "@/components/finance/ledger-context";
import { Page } from "@/components/shell/app-shell";
import { requireAdminOrRedirect } from "@/lib/auth";
import { getTodayISO } from "@/lib/date";

export const metadata: Metadata = { title: "Financeiro" };

export default async function FinancePage() {
  await requireAdminOrRedirect();
  const data = await getLedgerData();
  return (
    <Page title="Financeiro" subtitle="Caixa (dinheiro real) e resultado (lucro do mês), lado a lado" wide>
      <LedgerProvider data={data} today={getTodayISO()}>
        <Suspense>
          <FinanceView />
        </Suspense>
      </LedgerProvider>
    </Page>
  );
}
