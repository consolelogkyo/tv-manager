import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { InfoTip } from "@/components/ui/info-tip";
import type { GlossaryKey } from "@/lib/glossary";
import { cn } from "@/lib/utils";

/** Cartão de seção com título, ação opcional e conteúdo. */
export function Section({
  title,
  description,
  info,
  action,
  children,
  className,
  bodyClassName,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  info?: GlossaryKey;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("rounded-2xl border border-border bg-card", className)}>
      <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1 text-[15px] font-semibold">
            {title}
            {info && <InfoTip term={info} align="start" />}
          </h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </header>
      <div className={cn("px-5 pt-3 pb-5", bodyClassName)}>{children}</div>
    </section>
  );
}

/**
 * Número de destaque com rótulo, detalhe, rodapé visual opcional e link.
 * O link é "esticado" (cobre o cartão por baixo), mas o (i) e o rodapé ficam
 * por cima: clicar no (i) abre a explicação sem trocar de página, e o gráfico
 * do rodapé continua respondendo ao mouse.
 */
export function StatTile({
  label,
  value,
  detail,
  info,
  href,
  tone,
  children,
  className,
}: {
  label: string;
  value: string;
  detail?: React.ReactNode;
  info?: GlossaryKey;
  href?: string;
  tone?: "good" | "bad" | "warn";
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "group relative flex flex-col rounded-2xl border border-border bg-card px-4 pt-3.5 pb-4 transition-colors",
        href && "hover:border-white/15 hover:bg-white/[0.015] has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground">
          <span className="truncate">{label}</span>
          {info && <InfoTip term={info} align="start" />}
        </p>
        {href && (
          <Link href={href} aria-label={`Abrir: ${label}`} className="rounded-sm outline-none after:absolute after:inset-0 after:rounded-2xl">
            <ArrowUpRight className="size-3.5 text-subtle-foreground transition-colors group-hover:text-foreground" />
          </Link>
        )}
      </div>
      <p
        className={cn(
          "mt-2 text-[26px] leading-none font-semibold tracking-tight tabular-nums",
          tone === "good" && "text-success",
          tone === "bad" && "text-destructive",
          tone === "warn" && "text-warning",
        )}
      >
        {value}
      </p>
      {detail && <div className="mt-1.5 text-xs leading-4 text-muted-foreground">{detail}</div>}
      {children && <div className="relative z-10 mt-auto pt-3">{children}</div>}
    </div>
  );
}

/** Linha "rótulo ............ valor" usada em demonstrativos. */
export function LineItem({
  label,
  value,
  strong,
  muted,
  indent,
  tone,
  info,
}: {
  label: React.ReactNode;
  value: string;
  strong?: boolean;
  muted?: boolean;
  indent?: boolean;
  tone?: "good" | "bad";
  info?: GlossaryKey;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-4 py-1.5 text-sm", strong && "font-semibold", indent && "pl-4", muted && "text-muted-foreground")}>
      <span className="flex min-w-0 items-center gap-1">
        <span className="min-w-0">{label}</span>
        {info && <InfoTip term={info} align="start" />}
      </span>
      <span className={cn("shrink-0 whitespace-nowrap tabular-nums", tone === "good" && "text-success", tone === "bad" && "text-destructive")}>{value}</span>
    </div>
  );
}
