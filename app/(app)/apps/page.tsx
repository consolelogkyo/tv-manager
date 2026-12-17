import type { Metadata } from "next";
import { getTvApps } from "@/app/actions/tv-apps";
import { Page, requirePageUser } from "@/components/shell/app-shell";
import { TvAppsCatalog } from "@/components/tv-apps/tv-apps-catalog";

export const metadata: Metadata = {
  title: "Apps & TVs",
  description: "Guia de prioridade de aplicativos por marca e sistema de TV.",
};

export default async function AppsPage() {
  await requirePageUser();
  const apps = await getTvApps();
  return (
    <Page title="Apps por TV" subtitle="Qual aplicativo instalar em cada marca/sistema">
      <TvAppsCatalog apps={apps} />
    </Page>
  );
}
