import { PageSkeleton } from "@/components/shell/app-shell";

export default function Loading() {
  return <PageSkeleton variant="finance" title="Financeiro" subtitle="Caixa (dinheiro real) e resultado (lucro do mês), lado a lado" wide />;
}
