import { CalendarClock, CheckCircle2, Coins, Play, Receipt, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

/*
 * Mural animado da tela de login: colunas de "canais" (miniaturas abstratas)
 * misturadas com avisos do próprio sistema (renovação, crédito, Pix), subindo
 * devagar. Puramente decorativo (aria-hidden) e sem dados reais.
 */

type Thumb = { type: "thumb"; label: string; from: string; to: string; live?: boolean; blob: string };
type Event = { type: "event"; icon: typeof Coins; title: string; sub: string; tone: string };
type Tile = Thumb | Event;

const T = (label: string, from: string, to: string, blob: string, live = false): Thumb => ({ type: "thumb", label, from, to, blob, live });
const E = (icon: typeof Coins, title: string, sub: string, tone: string): Event => ({ type: "event", icon, title, sub, tone });

const COLUMNS: { tiles: Tile[]; duration: string; reverse?: boolean; offset: string }[] = [
  {
    duration: "70s",
    offset: "0px",
    tiles: [
      T("Esportes", "#1f4fd1", "#0b1c4d", "#5fa8ff", true),
      E(CheckCircle2, "Renovação confirmada", "Trimestral · R$ 80,00", "text-[#4ade80] bg-[#4ade80]/12"),
      T("Filmes", "#6b2bd1", "#1d0b45", "#c08bff"),
      E(Coins, "1 crédito usado", "Pós-pago · entra na fatura", "text-[#fbbf24] bg-[#fbbf24]/12"),
      T("Notícias", "#c2410c", "#3b1206", "#ffb26b", true),
    ],
  },
  {
    duration: "88s",
    reverse: true,
    offset: "-140px",
    tiles: [
      E(Wallet, "Pix recebido", "Nova assinatura · R$ 30,00", "text-[#60a5fa] bg-[#60a5fa]/12"),
      T("Séries", "#0f766e", "#042723", "#5eead4"),
      E(CalendarClock, "Vence amanhã", "Lembrete no WhatsApp", "text-[#f59e0b] bg-[#f59e0b]/12"),
      T("Infantil", "#be185d", "#3d0820", "#ff8fc6"),
      T("Música", "#1d4ed8", "#0a1640", "#93c5fd", true),
    ],
  },
  {
    duration: "64s",
    offset: "-60px",
    tiles: [
      T("Documentários", "#a16207", "#2e1c03", "#fcd34d"),
      E(Receipt, "Fatura do painel", "Pix dia 12 · 24 créditos", "text-[#a78bfa] bg-[#a78bfa]/12"),
      T("Ao vivo", "#b91c1c", "#3a0909", "#fb7185", true),
      E(CheckCircle2, "Lote de créditos", "10 créditos no estoque", "text-[#4ade80] bg-[#4ade80]/12"),
      T("Cinema", "#4338ca", "#140f3d", "#a5b4fc"),
    ],
  },
];

function ThumbTile({ t }: { t: Thumb }) {
  return (
    <div className="relative aspect-video overflow-hidden rounded-2xl ring-1 ring-white/10" style={{ background: `linear-gradient(140deg, ${t.from}, ${t.to})` }}>
      <div className="absolute -top-6 -right-4 size-28 rounded-full opacity-50 blur-2xl" style={{ background: t.blob }} />
      <div className="absolute bottom-[-30%] left-[-10%] size-32 rounded-full opacity-25 blur-2xl" style={{ background: t.blob }} />
      <div className="absolute inset-0 bg-[linear-gradient(to_top,rgb(0_0_0/0.55),transparent_60%)]" />
      {t.live && (
        <span className="absolute top-2.5 left-2.5 flex items-center gap-1 rounded-full bg-black/40 px-2 py-0.5 text-[9px] font-semibold tracking-wider text-white uppercase backdrop-blur">
          <span className="login-pulse size-1.5 rounded-full bg-[#ff4d4d]" /> Ao vivo
        </span>
      )}
      <span className="absolute top-1/2 left-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white/15 backdrop-blur-sm">
        <Play className="ml-0.5 size-4 fill-white text-white" />
      </span>
      <div className="absolute right-3 bottom-2.5 left-3">
        <p className="text-[12px] font-semibold text-white">{t.label}</p>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/20">
          <div className="h-full w-2/3 rounded-full bg-white/80" />
        </div>
      </div>
    </div>
  );
}

function EventTile({ e }: { e: Event }) {
  const Icon = e.icon;
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-3 backdrop-blur-sm">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", e.tone)}>
        <Icon className="size-[18px]" strokeWidth={2} />
      </span>
      <div className="min-w-0">
        <p className="truncate text-[13px] font-medium text-white/90">{e.title}</p>
        <p className="truncate text-[11px] text-white/50">{e.sub}</p>
      </div>
    </div>
  );
}

export function LoginShowcase() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute inset-[-20%] flex rotate-[-9deg] justify-center gap-4">
        {COLUMNS.map((col, i) => (
          <div key={i} className="w-60 shrink-0" style={{ marginTop: col.offset }}>
            <div className="login-reel flex flex-col gap-4" data-reverse={col.reverse ? "" : undefined} style={{ ["--reel-duration" as string]: col.duration }}>
              {[...col.tiles, ...col.tiles].map((t, j) => (
                <div key={j}>{t.type === "thumb" ? <ThumbTile t={t} /> : <EventTile e={t} />}</div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {/* Véus: escurece as bordas e a base para o texto ficar legível */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,#080b12_85%)]" />
      <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-[#080b12] via-[#080b12]/85 to-transparent" />
      <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-[#080b12] to-transparent" />
    </div>
  );
}
