import { redirect } from "next/navigation";
import { getLedgerData } from "@/app/actions/finance";
import { LedgerProvider } from "@/components/finance/ledger-context";
import { Page, requirePageUser } from "@/components/shell/app-shell";
import { GreetingArt, type DayPeriod } from "@/components/today/greeting-art";
import { TodayView } from "@/components/today/today-view";
import { getTodayISO } from "@/lib/date";

function dayPeriod(): DayPeriod {
  const hour = Number(new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hour12: false, timeZone: "America/Sao_Paulo" }).format(new Date()));
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "night";
}

const GREETING: Record<DayPeriod, string> = { morning: "Bom dia", afternoon: "Boa tarde", night: "Boa noite" };

export default async function HomePage() {
  const { role } = await requirePageUser();
  // O revendedor vai direto para os próprios clientes.
  if (role !== "admin") redirect("/clientes");

  const today = getTodayISO();
  const data = await getLedgerData();
  const period = dayPeriod();
  const longDate = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Sao_Paulo" }).format(new Date());
  const subtitle = longDate.charAt(0).toUpperCase() + longDate.slice(1);

  return (
    <Page title={GREETING[period]} subtitle={subtitle} leading={<GreetingArt period={period} />} wide>
      <LedgerProvider data={data} today={today}>
        <TodayView />
      </LedgerProvider>
    </Page>
  );
}
