import { redirect } from "next/navigation";
import { LogOut } from "lucide-react";
import { signOut } from "@/app/actions/auth";
import { Logo } from "@/components/brand/logo";
import { BottomNav, SideNav } from "@/components/shell/nav-links";
import { getAuthContext } from "@/lib/auth";
import type { UserRole } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Autentica a página (defesa em profundidade além do middleware e do layout). */
export async function requirePageUser() {
  const ctx = await getAuthContext();
  if (!ctx.user) redirect("/login");
  return ctx;
}

function displayName(email: string): string {
  const local = email.split("@")[0] ?? "";
  const clean = local.replace(/[._-]+/g, " ").trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "Usuário";
}

function initials(email: string): string {
  const parts = (email.split("@")[0] ?? "").split(/[._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? "U").slice(0, 2);
  return letters.toUpperCase();
}

function Avatar({ email, className }: { email: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#3f7ef0] to-[#2a49b8] text-[12px] font-semibold tracking-wide text-white ring-2 ring-white/10",
        className,
      )}
    >
      {initials(email)}
    </span>
  );
}

/** Cartão do usuário logado no pé do menu: avatar, nome, cargo e botão de sair. */
function UserCard({ email, role }: { email: string; role: UserRole }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.025] p-2.5">
      <Avatar email={email} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[13px] font-medium text-foreground" title={email}>
          {displayName(email)}
        </p>
        <p className="mt-1 flex items-center gap-1.5 text-[11px] text-subtle-foreground">
          <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
          {role === "admin" ? "Sócio" : "Revendedor"}
        </p>
      </div>
      <form action={signOut}>
        <button
          type="submit"
          title="Sair"
          aria-label="Sair da conta"
          className="grid size-8 cursor-pointer place-items-center rounded-lg text-subtle-foreground transition-colors hover:bg-destructive/15 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <LogOut className="size-4" strokeWidth={1.75} />
        </button>
      </form>
    </div>
  );
}

/**
 * Moldura fixa das telas autenticadas (renderizada uma vez pelo layout):
 * barra lateral no computador, barra superior + navegação inferior no celular.
 * Trocar de tela só substitui o conteúdo; o menu não recarrega.
 */
export function AppFrame({ email, role, children }: { email: string; role: UserRole; children: React.ReactNode }) {
  const isAdmin = role === "admin";
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[240px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border bg-[#0f131b]/80 px-3 py-5 backdrop-blur lg:flex">
        <div className="px-2 pb-7">
          <Logo />
        </div>
        <SideNav isAdmin={isAdmin} />
        <div className="mt-auto">
          <UserCard email={email} role={role} />
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-header-border bg-header px-4 pt-[env(safe-area-inset-top)] backdrop-blur-md lg:hidden">
          <Logo />
          <div className="flex items-center gap-1">
            <Avatar email={email} className="size-8 text-[11px]" />
            <form action={signOut}>
              <button type="submit" aria-label="Sair da conta" className="grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:text-foreground">
                <LogOut className="size-4" strokeWidth={1.75} />
              </button>
            </form>
          </div>
        </header>

        <main className="px-4 pt-6 pb-28 sm:px-6 lg:px-10 lg:pt-8 lg:pb-12">{children}</main>
      </div>
      <BottomNav isAdmin={isAdmin} />
    </div>
  );
}

/** Cabeçalho + largura de cada tela. */
export function Page({
  title,
  subtitle,
  actions,
  leading,
  children,
  wide = false,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  /** Elemento à esquerda do título (ex.: a animação da saudação). */
  leading?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={cn("mx-auto w-full", wide ? "max-w-[1400px]" : "max-w-6xl")}>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          {leading}
          <div className="min-w-0">
            <h1 className="text-[26px] leading-tight font-semibold tracking-tight">{title}</h1>
            {subtitle && <div className="mt-1 text-sm text-muted-foreground">{subtitle}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="animate-enter">{children}</div>
    </div>
  );
}

/* ============================================================ Esqueletos === */

export function Bone({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-md", className)} />;
}

function CardBone({ className, children }: { className?: string; children?: React.ReactNode }) {
  return <div className={cn("rounded-2xl border border-border bg-card p-5", className)}>{children}</div>;
}

function Rows({ count, className }: { count: number; className?: string }) {
  return (
    <div className={cn("space-y-3", className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="flex-1 space-y-2">
            <Bone className="h-3.5 w-2/5" />
            <Bone className="h-3 w-3/5 opacity-70" />
          </div>
          <Bone className="h-8 w-24 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function TilesBone({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <CardBone key={i} className="col-span-2 space-y-3 p-4 sm:col-span-1">
          <Bone className="h-3 w-24" />
          <Bone className="h-7 w-32" />
          <Bone className="h-3 w-40 opacity-70" />
          <Bone className="mt-2 h-8 w-full opacity-60" />
        </CardBone>
      ))}
    </div>
  );
}

export type SkeletonVariant = "today" | "list" | "finance" | "credits" | "apps";

/**
 * Tela "carregando" mostrada na hora do clique, enquanto o servidor busca os
 * dados. O título real aparece de imediato; o resto são blocos no formato da
 * tela que vai chegar, para a troca não "pular".
 */
export function PageSkeleton({ title, subtitle, variant, wide = false }: { title?: string; subtitle?: string; variant: SkeletonVariant; wide?: boolean }) {
  return (
    <div className={cn("mx-auto w-full", wide ? "max-w-[1400px]" : "max-w-6xl")} aria-busy="true" aria-label="Carregando">
      <div className="mb-6 min-h-[58px]">
        {title ? <h1 className="text-[26px] leading-tight font-semibold tracking-tight">{title}</h1> : <Bone className="h-8 w-48" />}
        {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : <Bone className="mt-2 h-4 w-64 opacity-70" />}
      </div>

      {variant === "today" && (
        <div className="space-y-6">
          <TilesBone />
          <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
            <CardBone>
              <Bone className="mb-5 h-4 w-40" />
              <Rows count={4} />
            </CardBone>
            <CardBone className="space-y-4">
              <Bone className="h-4 w-24" />
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="space-y-2">
                  <Bone className="h-3.5 w-28" />
                  <Bone className="h-2 w-full rounded-full" />
                  <Bone className="h-3 w-3/4 opacity-70" />
                </div>
              ))}
            </CardBone>
          </div>
        </div>
      )}

      {variant === "list" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Bone key={i} className="h-16 rounded-xl" />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Bone className="h-10 min-w-60 flex-1 rounded-lg" />
            <Bone className="h-10 w-36 rounded-lg" />
          </div>
          <CardBone className="p-4">
            <Rows count={7} />
          </CardBone>
        </div>
      )}

      {variant === "finance" && (
        <div className="space-y-6">
          <div className="flex gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Bone key={i} className="h-9 w-24 rounded-lg" />
            ))}
          </div>
          <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
            <CardBone className="space-y-3">
              <Bone className="h-4 w-48" />
              <Bone className="h-10 w-40" />
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex justify-between">
                  <Bone className="h-3.5 w-1/2" />
                  <Bone className="h-3.5 w-20" />
                </div>
              ))}
            </CardBone>
            <CardBone>
              <Bone className="mb-5 h-4 w-32" />
              <Rows count={3} />
            </CardBone>
          </div>
        </div>
      )}

      {variant === "credits" && (
        <div className="space-y-6">
          <div className="grid gap-4 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <CardBone key={i} className="space-y-3">
                <Bone className="h-4 w-28" />
                <Bone className="h-3 w-44 opacity-70" />
                <Bone className="h-9 w-24" />
                <Bone className="h-2 w-full rounded-full" />
                <Bone className="h-12 w-full rounded-lg opacity-70" />
              </CardBone>
            ))}
          </div>
          <CardBone>
            <Bone className="mb-4 h-4 w-48" />
            <Bone className="h-40 w-full rounded-lg opacity-60" />
          </CardBone>
        </div>
      )}

      {variant === "apps" && (
        <div className="space-y-4">
          <Bone className="h-10 w-full max-w-md rounded-lg" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <CardBone key={i} className="space-y-3">
                <Bone className="h-4 w-32" />
                <Bone className="h-3 w-full opacity-70" />
                <Bone className="h-3 w-2/3 opacity-70" />
              </CardBone>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
