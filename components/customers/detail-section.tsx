import { cn } from "@/lib/utils";

/** Bloco da ficha: título com ícone, ação opcional à direita e conteúdo. */
export function DetailSection({
  title,
  icon: Icon,
  aside,
  children,
  className,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  aside?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border border-border bg-white/[0.02]", className)}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
        <Icon className="size-4 text-subtle-foreground" strokeWidth={1.75} />
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside && <div className="ml-auto">{aside}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}
