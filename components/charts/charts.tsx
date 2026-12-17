"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Gráficos em SVG puro, no padrão do sistema:
 * barras finas com ponta arredondada, 2px de respiro entre marcas, grade
 * discreta, legenda quando há 2+ séries e dica (tooltip) ao passar o mouse/tocar.
 * Cores: tokens --chart-1..3 (paleta validada para daltonismo sobre o card).
 */

export const CHART_COLORS = {
  blue: "var(--chart-1)",
  orange: "var(--chart-2)",
  aqua: "var(--chart-3)",
  gray: "#6b7280",
} as const;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Escala "bonita" para o eixo: 0 até um teto redondo, com 3–4 linhas de grade. */
function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 100) / 100);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

const compactBRL = (v: number) =>
  Math.abs(v) >= 1000 ? `R$ ${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : `R$ ${Math.round(v)}`;

export type Series = { key: string; name: string; color: string };

export function Legend({ series, className }: { series: Series[]; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {series.map((s) => (
        <li key={s.key} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px]" style={{ background: s.color }} aria-hidden="true" />
          {s.name}
        </li>
      ))}
    </ul>
  );
}

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: React.ReactNode }) {
  const left = Math.min(Math.max(x, 80), Math.max(80, width - 80));
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 min-w-36 -translate-x-1/2 -translate-y-full rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl shadow-black/40"
      style={{ left, top: y - 8 }}
    >
      {children}
    </div>
  );
}

function TooltipRow({ color, label, value, strong }: { color?: string; label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-4", strong ? "mt-1 border-t border-border pt-1 font-medium text-foreground" : "text-muted-foreground")}>
      <span className="inline-flex items-center gap-1.5">
        {color && <span className="size-2 rounded-[2px]" style={{ background: color }} aria-hidden="true" />}
        {label}
      </span>
      <span className="text-foreground tabular-nums">{value}</span>
    </div>
  );
}

/* ================================================================ Barras === */

export type BarDatum = { label: string; values: Record<string, number>; extra?: { label: string; value: string }[] };

/** Barras agrupadas por período (ex.: receita × custos por mês). Valores ≥ 0. */
export function GroupedBars({
  data,
  series,
  height = 220,
  format = compactBRL,
  formatFull,
}: {
  data: BarDatum[];
  series: Series[];
  height?: number;
  format?: (v: number) => string;
  formatFull: (v: number) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 56;
  const padB = 24;
  const padT = 8;
  const plotW = Math.max(0, width - padL);
  const plotH = height - padB - padT;
  const max = Math.max(0, ...data.flatMap((d) => series.map((s) => d.values[s.key] ?? 0)));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const groupW = data.length > 0 ? plotW / data.length : 0;
  const barW = Math.max(4, Math.min(22, (groupW * 0.62 - (series.length - 1) * 2) / series.length));
  const y = (v: number) => padT + plotH - (v / top) * plotH;

  return (
    <div className="space-y-3">
      {series.length > 1 && <Legend series={series} />}
      <div ref={ref} className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label="Gráfico de barras por período">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={width} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
                <text x={padL - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-subtle-foreground text-[10px] tabular-nums">
                  {format(t)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const gx = padL + i * groupW;
              const inner = series.length * barW + (series.length - 1) * 2;
              const start = gx + (groupW - inner) / 2;
              return (
                <g key={d.label}>
                  {hover === i && <rect x={gx + 2} y={padT} width={groupW - 4} height={plotH} rx={6} fill="rgb(255 255 255 / 0.04)" />}
                  {series.map((s, si) => {
                    const v = d.values[s.key] ?? 0;
                    const h = Math.max(0, y(0) - y(v));
                    const x = start + si * (barW + 2);
                    const r = Math.min(4, barW / 2, h);
                    return h > 0 ? (
                      <path
                        key={s.key}
                        d={`M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + barW - r} Q${x + barW},${y(v)} ${x + barW},${y(v) + r} V${y(0)} Z`}
                        fill={s.color}
                        opacity={hover === null || hover === i ? 1 : 0.45}
                      />
                    ) : null;
                  })}
                  <text x={gx + groupW / 2} y={height - 6} textAnchor="middle" className={cn("text-[11px]", hover === i ? "fill-foreground" : "fill-subtle-foreground")}>
                    {d.label}
                  </text>
                  <rect
                    x={gx}
                    y={0}
                    width={groupW}
                    height={height}
                    fill="transparent"
                    onMouseEnter={() => setHover(i)}
                    onClick={() => setHover(hover === i ? null : i)}
                  />
                </g>
              );
            })}
          </svg>
        )}
        {hover !== null && data[hover] && (
          <Tooltip x={padL + hover * groupW + groupW / 2} y={padT + 10} width={width}>
            <p className="mb-1 font-medium text-foreground">{data[hover].label}</p>
            {series.map((s) => (
              <TooltipRow key={s.key} color={s.color} label={s.name} value={formatFull(data[hover].values[s.key] ?? 0)} />
            ))}
            {data[hover].extra?.map((e, idx) => (
              <TooltipRow key={e.label} label={e.label} value={e.value} strong={idx === 0} />
            ))}
          </Tooltip>
        )}
      </div>
    </div>
  );
}

/* ================================================================= Linha === */

export type LinePoint = { label: string; value: number };

/** Linha com área (ex.: saldo da conta ao fim de cada mês), com cruz de leitura. */
export function AreaLine({
  data,
  height = 180,
  color = CHART_COLORS.aqua,
  formatFull,
  compact = false,
  name,
}: {
  data: LinePoint[];
  height?: number;
  color?: string;
  formatFull: (v: number) => string;
  compact?: boolean;
  name: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = compact ? 2 : 56;
  const padR = compact ? 2 : 26;
  const padB = compact ? 2 : 24;
  const padT = compact ? 4 : 10;
  const plotW = Math.max(0, width - padL - padR);
  const plotH = height - padT - padB;
  const values = data.map((d) => d.value);
  const minV = Math.min(0, ...values);
  const maxV = Math.max(0, ...values);
  const ticks = compact ? [] : niceTicks(maxV - minV).map((t) => t + minV);
  const top = compact ? maxV : (ticks[ticks.length - 1] ?? maxV);
  const range = top - minV || 1;
  const x = (i: number) => padL + (data.length > 1 ? (i / (data.length - 1)) * plotW : plotW / 2);
  const y = (v: number) => padT + plotH - ((v - minV) / range) * plotH;
  const line = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(d.value)}`).join(" ");
  const area = data.length > 0 ? `${line} L${x(data.length - 1)},${y(Math.max(minV, 0))} L${x(0)},${y(Math.max(minV, 0))} Z` : "";
  const gradId = useMemo(() => `g${Math.random().toString(36).slice(2, 8)}`, []);

  function onMove(e: React.MouseEvent<HTMLDivElement>) {
    if (data.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = e.clientX - rect.left - padL;
    const i = data.length > 1 ? Math.round((rel / plotW) * (data.length - 1)) : 0;
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  }

  return (
    <div ref={ref} className="relative" style={{ height }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={name}>
          <defs>
            <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
              <text x={padL - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-subtle-foreground text-[10px] tabular-nums">
                {compactBRL(t)}
              </text>
            </g>
          ))}
          <path d={area} fill={`url(#${gradId})`} />
          <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {!compact &&
            data.map((d, i) => (
              <text key={d.label} x={x(i)} y={height - 6} textAnchor="middle" className={cn("text-[11px]", hover === i ? "fill-foreground" : "fill-subtle-foreground")}>
                {d.label}
              </text>
            ))}
          {hover !== null && data[hover] && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + plotH} stroke="rgb(255 255 255 / 0.25)" strokeDasharray="3 3" />
              <circle cx={x(hover)} cy={y(data[hover].value)} r={4.5} fill={color} stroke="var(--card)" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}
      {hover !== null && data[hover] && (
        <Tooltip x={x(hover)} y={compact ? 0 : y(data[hover].value)} width={width}>
          <TooltipRow color={color} label={data[hover].label} value={formatFull(data[hover].value)} />
        </Tooltip>
      )}
    </div>
  );
}

/* ================================================================ Rosca === */

export type Slice = { key: string; label: string; value: number; color: string; hint?: string };

/** Rosca com legenda ao lado (ex.: clientes por painel). */
export function Donut({
  data,
  centerLabel,
  centerValue,
  formatValue = (v) => String(v),
  size = 148,
}: {
  data: Slice[];
  centerLabel: string;
  centerValue: string;
  formatValue?: (v: number) => string;
  size?: number;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const total = data.reduce((s, d) => s + d.value, 0);
  const r = size / 2 - 10;
  const circ = 2 * Math.PI * r;
  const gap = data.filter((d) => d.value > 0).length > 1 ? 3 : 0;
  let offset = 0;
  const active = data.find((d) => d.key === hover);

  return (
    <div className="flex flex-wrap items-center gap-5">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={centerLabel} className="shrink-0">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--chart-track)" strokeWidth={14} />
        {total > 0 &&
          data.map((d) => {
            if (d.value <= 0) return null;
            const len = (d.value / total) * circ;
            const el = (
              <circle
                key={d.key}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={d.color}
                strokeWidth={hover === d.key ? 18 : 14}
                strokeDasharray={`${Math.max(0, len - gap)} ${circ}`}
                strokeDashoffset={-offset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                opacity={hover === null || hover === d.key ? 1 : 0.4}
                onMouseEnter={() => setHover(d.key)}
                onMouseLeave={() => setHover(null)}
                className="cursor-default transition-[stroke-width,opacity]"
              />
            );
            offset += len;
            return el;
          })}
        <text x="50%" y="47%" textAnchor="middle" className="fill-foreground text-[22px] font-semibold tabular-nums">
          {active ? formatValue(active.value) : centerValue}
        </text>
        <text x="50%" y="60%" textAnchor="middle" className="fill-subtle-foreground text-[10px]">
          {active ? active.label : centerLabel}
        </text>
      </svg>
      <ul className="min-w-40 flex-1 space-y-2 text-sm">
        {data.map((d) => (
          <li
            key={d.key}
            className={cn("flex items-center gap-2 rounded-md px-1.5 py-1 transition-colors", hover === d.key && "bg-white/[0.04]")}
            onMouseEnter={() => setHover(d.key)}
            onMouseLeave={() => setHover(null)}
          >
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: d.color }} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {d.label}
              {d.hint && <span className="block text-[11px] text-subtle-foreground">{d.hint}</span>}
            </span>
            <span className="font-medium tabular-nums">{formatValue(d.value)}</span>
            <span className="w-10 text-right text-xs text-subtle-foreground tabular-nums">{total > 0 ? Math.round((d.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ============================================================ Composição === */

/** Barra horizontal empilhada: "para onde foi cada R$ 100 de receita". */
export function StackBar({ data, formatFull }: { data: Slice[]; formatFull: (v: number) => string }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0);
  const visible = data.filter((d) => d.value > 0);
  return (
    <div className="space-y-3">
      <div className="flex h-3.5 w-full gap-[2px] overflow-hidden rounded-full bg-chart-track">
        {total > 0 &&
          visible.map((d) => (
            <div
              key={d.key}
              title={`${d.label}: ${formatFull(d.value)}`}
              onMouseEnter={() => setHover(d.key)}
              onMouseLeave={() => setHover(null)}
              className="h-full transition-opacity first:rounded-l-full last:rounded-r-full"
              style={{ width: `${(d.value / total) * 100}%`, background: d.color, opacity: hover === null || hover === d.key ? 1 : 0.4 }}
            />
          ))}
      </div>
      <ul className="grid gap-y-1.5 text-sm">
        {data.map((d) => (
          <li key={d.key} className={cn("flex items-center gap-2 rounded px-1 transition-colors", hover === d.key && "bg-white/[0.04]")} onMouseEnter={() => setHover(d.key)} onMouseLeave={() => setHover(null)}>
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: d.color }} aria-hidden="true" />
            <span className="flex-1 text-muted-foreground">{d.label}</span>
            <span className="tabular-nums">{formatFull(d.value)}</span>
            <span className="w-10 text-right text-xs text-subtle-foreground tabular-nums">{total > 0 ? Math.round((d.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ================================================================ Medidor === */

/** Medidor simples (ex.: estoque de créditos do lote). */
export function Meter({ value, max, tone = "blue", className }: { value: number; max: number; tone?: "blue" | "warning" | "critical"; className?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  const color = tone === "critical" ? "var(--status-critical)" : tone === "warning" ? "var(--status-warning)" : "var(--chart-1)";
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-chart-track", className)} role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <div className="h-full rounded-full transition-[width]" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

/* ======================================================= Mini (cartões) === */

/**
 * Barra dividida compacta com legenda de uma linha, para o rodapé dos cartões
 * de número. Cada segmento tem dica com o valor; a legenda nomeia todos.
 */
export function MiniSplit({ data, formatFull }: { data: Slice[]; formatFull: (v: number) => string }) {
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0);
  return (
    <div className="flex min-h-10 flex-col justify-end gap-2">
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-chart-track">
        {total > 0 &&
          data
            .filter((d) => d.value > 0)
            .map((d) => (
              <div
                key={d.key}
                title={`${d.label}: ${formatFull(d.value)}`}
                className="h-full first:rounded-l-full last:rounded-r-full"
                style={{ width: `${(d.value / total) * 100}%`, background: d.color }}
              />
            ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
        {data.map((d) => (
          <li key={d.key} className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="size-2 shrink-0 rounded-[2px]" style={{ background: d.color }} aria-hidden="true" />
            {d.label} <span className="text-foreground tabular-nums">{formatFull(d.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Barrinhas mensais (ex.: lucro dos últimos meses) com o mês atual destacado.
 * Valores negativos descem a partir da linha de base.
 */
export function MiniBars({ data, formatFull }: { data: { label: string; value: number }[]; formatFull: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => Math.abs(d.value)));
  const shown = hover ?? data.length - 1;
  return (
    <div className="flex h-10 items-end gap-3">
      <div className="flex h-full flex-1 items-end gap-[3px]" onMouseLeave={() => setHover(null)}>
        {data.map((d, i) => {
          const h = Math.max(3, (Math.abs(d.value) / max) * 40);
          const last = i === data.length - 1;
          return (
            <div key={d.label} className="flex h-full flex-1 cursor-default items-end" onMouseEnter={() => setHover(i)} title={`${d.label}: ${formatFull(d.value)}`}>
              <div
                className="w-full rounded-t-[4px] transition-opacity"
                style={{
                  height: h,
                  background: d.value < 0 ? "var(--status-critical)" : "var(--chart-1)",
                  opacity: hover === null ? (last ? 1 : 0.45) : hover === i ? 1 : 0.3,
                }}
              />
            </div>
          );
        })}
      </div>
      <p className="w-16 shrink-0 text-right text-[11px] leading-4 text-muted-foreground">
        {data[shown]?.label}
        <span className="block text-foreground tabular-nums">{data[shown] ? formatFull(data[shown].value) : ""}</span>
      </p>
    </div>
  );
}
