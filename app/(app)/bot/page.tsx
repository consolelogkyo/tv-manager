import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBotPageData } from "@/app/actions/bot";
import { BotView } from "@/components/bot/bot-view";
import { Page, requirePageUser } from "@/components/shell/app-shell";

export const metadata: Metadata = {
  title: "Bot do WhatsApp",
  description: "Aviso diário no grupo dos sócios.",
};

export default async function BotPage() {
  const { role } = await requirePageUser();
  if (role !== "admin") redirect("/clientes");
  const data = await getBotPageData();
  return (
    <Page title="Bot do WhatsApp" subtitle="Aviso diário, comandos, mensagens de clientes e lembretes de renovação">
      <Suspense>
        <BotView data={data} />
      </Suspense>
    </Page>
  );
}
