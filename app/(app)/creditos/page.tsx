import type { Metadata } from "next";
import { getLedgerData } from "@/app/actions/finance";
import { CreditsView } from "@/components/credits/credits-view";
import { LedgerProvider } from "@/components/finance/ledger-context";
import { Page } from "@/components/shell/app-shell";
import { requireAdminOrRedirect } from "@/lib/auth";
import { getTodayISO } from "@/lib/date";

export const metadata: Metadata = { title: "Créditos" };

export default async function CreditsPage() {
  await requireAdminOrRedirect();
  const data = await getLedgerData();
  return (
    <Page title="Créditos" subtitle="Estoque dos pré-pagos, faturas dos pós-pagos e tudo que foi gasto" wide>
      <LedgerProvider data={data} today={getTodayISO()}>
        <CreditsView />
      </LedgerProvider>
    </Page>
  );
}
