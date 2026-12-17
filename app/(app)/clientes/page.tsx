import type { Metadata } from "next";
import { getCustomers } from "@/app/actions/customers";
import { getLedgerData } from "@/app/actions/finance";
import { getTvApps } from "@/app/actions/tv-apps";
import { CustomersView } from "@/components/customers/customers-view";
import { LedgerProvider } from "@/components/finance/ledger-context";
import { Page, requirePageUser } from "@/components/shell/app-shell";
import { toPanelOption } from "@/lib/action-utils";
import { formatDateBR, getTodayISO } from "@/lib/date";
import { buildAppSuggestions } from "@/lib/tv-apps";

export const metadata: Metadata = { title: "Clientes" };

export default async function CustomersPage() {
  const { role } = await requirePageUser();
  if (!role) return null;
  const today = getTodayISO();
  const page = { title: role === "admin" ? "Clientes" : "Meus clientes", subtitle: `Hoje é ${formatDateBR(today)}` };

  if (role === "admin") {
    const [apps, data] = await Promise.all([getTvApps().catch(() => []), getLedgerData()]);
    return (
      <Page {...page}>
        <LedgerProvider data={data} today={today}>
          <CustomersView customers={data.customers} panels={data.panels.map(toPanelOption)} userRole={role} today={today} appSuggestions={buildAppSuggestions(apps)} />
        </LedgerProvider>
      </Page>
    );
  }

  const [apps, customers] = await Promise.all([getTvApps().catch(() => []), getCustomers()]);
  return (
    <Page {...page}>
      <CustomersView customers={customers} panels={[]} userRole={role} today={today} appSuggestions={buildAppSuggestions(apps)} />
    </Page>
  );
}
