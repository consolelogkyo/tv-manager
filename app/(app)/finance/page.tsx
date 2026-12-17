import { redirect } from "next/navigation";

/** Endereço antigo: o financeiro agora mora em /financeiro. */
export default function LegacyFinancePage() {
  redirect("/financeiro");
}
