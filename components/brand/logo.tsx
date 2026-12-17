import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * Marca do TV Manager: uma tela com o "play" (a TV) e uma moeda no canto
 * (os créditos, que movem o negócio), sobre um quadrado cobalto com degradê.
 * `app/icon.svg` (favicon) usa o mesmo desenho.
 */
export function LogoMark({ className }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const bg = `logo-bg-${uid}`;
  const shine = `logo-shine-${uid}`;
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-8 shrink-0", className)}>
      <defs>
        <linearGradient id={bg} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#4d8bff" />
          <stop offset="100%" stopColor="#2340b3" />
        </linearGradient>
        <linearGradient id={shine} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${bg})`} />
      <rect x="0.5" y="0.5" width="31" height="15" rx="8.5" fill={`url(#${shine})`} />
      <rect x="5.5" y="7.5" width="17.5" height="13" rx="3.2" fill="#fff" fillOpacity="0.1" stroke="#fff" strokeWidth="1.8" />
      <path d="M12.4 11.3 17.9 14 12.4 16.7Z" fill="#fff" stroke="#fff" strokeWidth="1" strokeLinejoin="round" />
      <path d="M10.5 24.5h7" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="23.6" cy="22.6" r="5.4" fill="#ffc44f" stroke="#2747bd" strokeWidth="1.8" />
      <circle cx="23.6" cy="22.6" r="2.5" fill="none" stroke="#b87a10" strokeWidth="1.1" />
    </svg>
  );
}

/** Marca + nome. `tagline` mostra a linha "Assinaturas & créditos" abaixo do nome. */
export function Logo({ tagline = false, className }: { tagline?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="flex flex-col leading-none">
        <span className="text-[16px] tracking-[-0.01em]">
          <span className="font-bold text-foreground">TV</span>
          <span className="font-medium text-muted-foreground"> Manager</span>
        </span>
        {tagline && <span className="mt-1 text-[11px] text-subtle-foreground">Assinaturas &amp; créditos</span>}
      </span>
    </span>
  );
}
