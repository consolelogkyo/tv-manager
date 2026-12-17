import { cn } from "@/lib/utils";

export type DayPeriod = "morning" | "afternoon" | "night";

const TILE: Record<DayPeriod, string> = {
  night: "from-[#1b2550] to-[#0d1330] ring-[#3b4a8a]/40",
  morning: "from-[#4a3216] to-[#24170b] ring-[#a8742e]/35",
  afternoon: "from-[#173a5e] to-[#0c1f36] ring-[#3a78b5]/35",
};

/** Estrela de 4 pontas centrada em (x, y). */
function Star({ x, y, r, delay }: { x: number; y: number; r: number; delay: string }) {
  const d = `M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r}Z`;
  return <path d={d} fill="#fff6d8" className="greet-star" style={{ animationDelay: delay }} />;
}

function Night() {
  return (
    <svg viewBox="0 0 48 48" className="size-full">
      <defs>
        <radialGradient id="greet-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffe9a8" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffe9a8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="greet-moon-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fff4cf" />
          <stop offset="100%" stopColor="#f2cf7a" />
        </linearGradient>
        <mask id="greet-crescent">
          <rect width="48" height="48" fill="#fff" />
          <circle cx="31" cy="19" r="9.5" fill="#000" />
        </mask>
      </defs>
      <line x1="6" y1="9" x2="13" y2="13" stroke="#fff" strokeWidth="1" strokeLinecap="round" className="greet-shooting" />
      <circle cx="25" cy="25" r="17" fill="url(#greet-halo)" className="greet-halo" />
      <g className="greet-moon">
        <circle cx="25" cy="25" r="11" fill="url(#greet-moon-fill)" mask="url(#greet-crescent)" />
        <circle cx="19.5" cy="28" r="1.4" fill="#d9b35a" opacity="0.55" mask="url(#greet-crescent)" />
        <circle cx="23" cy="32.5" r="0.9" fill="#d9b35a" opacity="0.5" mask="url(#greet-crescent)" />
      </g>
      <Star x={36} y={30} r={2.6} delay="0s" />
      <Star x={11} y={34} r={1.8} delay="0.9s" />
      <Star x={38} y={12} r={1.6} delay="1.7s" />
    </svg>
  );
}

function Sun({ cloud }: { cloud: boolean }) {
  const rays = Array.from({ length: 8 }, (_, i) => i * 45);
  return (
    <svg viewBox="0 0 48 48" className="size-full">
      <defs>
        <radialGradient id="greet-sun-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffc861" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#ffc861" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="greet-sun-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffe08a" />
          <stop offset="100%" stopColor="#ff9f3d" />
        </linearGradient>
      </defs>
      <g transform={cloud ? "translate(-4 -4)" : undefined}>
        <circle cx="24" cy="24" r="17" fill="url(#greet-sun-halo)" className="greet-halo" />
        <g className="greet-rays">
          {rays.map((deg) => (
            <line key={deg} x1="24" y1="9.5" x2="24" y2="12.5" stroke="#ffc861" strokeWidth="2" strokeLinecap="round" transform={`rotate(${deg} 24 24)`} />
          ))}
        </g>
        <circle cx="24" cy="24" r="7.5" fill="url(#greet-sun-fill)" />
      </g>
      {cloud && (
        <g className="greet-cloud">
          <path d="M17 38h17a5.5 5.5 0 0 0 0-11 7.5 7.5 0 0 0-14.2-1.6A5.8 5.8 0 0 0 17 38Z" fill="#e8f0fb" />
          <path d="M17 38h17a5.5 5.5 0 0 0 4.9-3H13.2A5.8 5.8 0 0 0 17 38Z" fill="#c4d3e8" />
        </g>
      )}
    </svg>
  );
}

/** Enfeite animado ao lado da saudação: lua e estrelas à noite, sol de dia. */
export function GreetingArt({ period, className }: { period: DayPeriod; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("grid size-12 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br p-1 ring-1 animate-enter", TILE[period], className)}>
      {period === "night" ? <Night /> : <Sun cloud={period === "afternoon"} />}
    </span>
  );
}
