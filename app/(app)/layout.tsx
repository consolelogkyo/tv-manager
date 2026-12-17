import { NotAuthorized } from "@/components/dashboard/not-authorized";
import { AppFrame, requirePageUser } from "@/components/shell/app-shell";

/**
 * Layout das telas autenticadas. Fica montado entre as navegações: o menu
 * lateral e a barra inferior não recarregam; só o conteúdo da tela troca
 * (com um esqueleto de carregamento na hora do clique — ver loading.tsx).
 */
export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const { user, role } = await requirePageUser();
  if (!role) return <NotAuthorized email={user.email ?? ""} />;
  return (
    <AppFrame email={user.email ?? ""} role={role}>
      {children}
    </AppFrame>
  );
}
