"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AppWindow, Coins, House, MessageCircle, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/", label: "Hoje", icon: House, adminOnly: true },
  { href: "/clientes", label: "Clientes", icon: Users, adminOnly: false },
  { href: "/financeiro", label: "Financeiro", icon: Wallet, adminOnly: true },
  { href: "/creditos", label: "Créditos", icon: Coins, adminOnly: true },
  { href: "/apps", label: "Apps", icon: AppWindow, adminOnly: false },
  { href: "/bot", label: "Bot", icon: MessageCircle, adminOnly: true },
] as const;

function useItems(isAdmin: boolean) {
  const pathname = usePathname();
  return ITEMS.filter((i) => isAdmin || !i.adminOnly).map((i) => ({
    ...i,
    active: i.href === "/" ? pathname === "/" : pathname === i.href || pathname.startsWith(`${i.href}/`),
  }));
}

/** Navegação lateral (computador). Itens de sócio são só UX: as rotas validam o cargo no servidor. */
export function SideNav({ isAdmin }: { isAdmin: boolean }) {
  const items = useItems(isAdmin);
  return (
    <nav aria-label="Navegação principal">
      <ul className="space-y-1">
        {items.map(({ href, label, icon: Icon, active }) => (
          <li key={href}>
            <Link
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
                active ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
              )}
            >
              <Icon className={cn("size-[18px]", active ? "text-primary-ink" : "text-subtle-foreground group-hover:text-foreground")} strokeWidth={1.75} />
              {label}
              {active && <span className="ml-auto h-4 w-1 rounded-full bg-primary-ink" aria-hidden="true" />}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Barra inferior (celular): alcançável com o polegar. */
export function BottomNav({ isAdmin }: { isAdmin: boolean }) {
  const items = useItems(isAdmin);
  return (
    <nav
      aria-label="Navegação principal"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-header-border bg-header pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <ul className="mx-auto flex max-w-lg">
        {items.map(({ href, label, icon: Icon, active }) => (
          <li key={href} className="flex-1">
            <Link
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
                active ? "text-foreground" : "text-subtle-foreground",
              )}
            >
              <span className={cn("grid h-7 w-12 place-items-center rounded-full transition-colors", active && "bg-primary/20")}>
                <Icon className={cn("size-[18px]", active && "text-primary-ink")} strokeWidth={1.75} />
              </span>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
