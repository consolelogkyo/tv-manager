import { Fragment, type ReactNode } from "react";
import { CheckCheck } from "lucide-react";
import { cn } from "@/lib/utils";

/*
 * Mostra um texto com a formatação do WhatsApp, para as prévias ficarem iguais
 * ao que o cliente vê:
 *   *negrito*  _itálico_  ~riscado~  `código`  ```monoespaçado```
 *   "> " citação · "- " ou "* " lista · "1. " lista numerada (no começo da linha)
 * Sem HTML: tudo vira elementos React, então nenhum texto é interpretado como código.
 */

type Piece = { mono: boolean; value: string };

const FENCE = /```([\s\S]+?)```/g;

/** Separa os trechos ```monoespaçados``` (que podem ocupar várias linhas) do resto. */
function splitFences(text: string): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const m of text.matchAll(FENCE)) {
    if (m.index > last) out.push({ mono: false, value: text.slice(last, m.index) });
    out.push({ mono: true, value: m[1] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ mono: false, value: text.slice(last) });
  return out;
}

/** Quebra em linhas, mantendo cada trecho monoespaçado inteiro na linha em que começa. */
function toLines(pieces: Piece[]): Piece[][] {
  const lines: Piece[][] = [[]];
  for (const p of pieces) {
    if (p.mono) {
      lines[lines.length - 1].push(p);
      continue;
    }
    p.value.split("\n").forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ mono: false, value: part });
    });
  }
  return lines;
}

const MARKERS: { char: string; render: (children: ReactNode, key: string) => ReactNode; nested: boolean }[] = [
  { char: "`", nested: false, render: (c, k) => <code key={k} className="rounded bg-black/25 px-1 font-mono text-[0.92em]">{c}</code> },
  { char: "*", nested: true, render: (c, k) => <strong key={k} className="font-semibold">{c}</strong> },
  { char: "_", nested: true, render: (c, k) => <em key={k}>{c}</em> },
  { char: "~", nested: true, render: (c, k) => <s key={k}>{c}</s> },
];

// O marcador precisa estar "colado" no texto (*assim*, não * assim *) e ter
// espaço, pontuação ou o começo/fim da linha do lado de fora, como no WhatsApp.
const patterns = MARKERS.map((m) => {
  const c = m.char === "*" ? "\\*" : m.char; // só o * precisa de escape; no modo "u", escapar _ ~ ou ` dá erro
  return new RegExp(`(^|[\\s\\p{P}\\p{S}])${c}([^\\s${c}](?:[^${c}\\n]*?[^\\s${c}])?)${c}(?=$|[\\s\\p{P}\\p{S}])`, "u");
});

function inline(text: string, keyBase: string): ReactNode[] {
  let best: { index: number; length: number; lead: string; inner: string; marker: number } | null = null;
  patterns.forEach((re, i) => {
    const m = re.exec(text);
    if (!m) return;
    const index = m.index + m[1].length;
    if (!best || index < best.index) best = { index, length: m[0].length - m[1].length, lead: m[1], inner: m[2], marker: i };
  });
  if (!best) return text ? [text] : [];
  const b = best as { index: number; length: number; lead: string; inner: string; marker: number };
  const marker = MARKERS[b.marker];
  const inner = marker.nested ? inline(b.inner, `${keyBase}i`) : [b.inner];
  return [
    ...(b.index > 0 ? [text.slice(0, b.index)] : []),
    marker.render(inner, `${keyBase}-${b.index}`),
    ...inline(text.slice(b.index + b.length), `${keyBase}r`),
  ];
}

function renderPieces(pieces: Piece[], key: string): ReactNode[] {
  return pieces.map((p, i) =>
    p.mono ? (
      <span key={`${key}m${i}`} className="font-mono text-[0.9em] whitespace-pre-wrap">
        {p.value}
      </span>
    ) : (
      <Fragment key={`${key}t${i}`}>{inline(p.value, `${key}t${i}`)}</Fragment>
    ),
  );
}

/** Tira o prefixo de bloco ("> ", "- ", "1. ") do primeiro trecho da linha. */
function stripPrefix(line: Piece[], prefix: RegExp): { mark: string; rest: Piece[] } | null {
  const first = line[0];
  if (!first || first.mono) return null;
  const m = prefix.exec(first.value);
  if (!m) return null;
  const rest = first.value.slice(m[0].length);
  return { mark: m[1] ?? "", rest: [...(rest ? [{ mono: false, value: rest }] : []), ...line.slice(1)] };
}

export function WhatsAppText({ text, className }: { text: string; className?: string }) {
  const lines = toLines(splitFences(text));
  return (
    <div className={cn("break-words", className)}>
      {lines.map((line, i) => {
        const key = `l${i}`;
        if (line.length === 0) return <div key={key} className="h-[1.4em]" aria-hidden="true" />;
        const quote = stripPrefix(line, /^>\s?()/);
        if (quote) {
          return (
            <div key={key} className="my-0.5 border-l-[3px] border-white/35 pl-2 opacity-90">
              {renderPieces(quote.rest, key)}
            </div>
          );
        }
        const bullet = stripPrefix(line, /^[-*]\s()/);
        if (bullet) {
          return (
            <div key={key} className="flex gap-2 pl-1">
              <span aria-hidden="true">•</span>
              <span className="min-w-0">{renderPieces(bullet.rest, key)}</span>
            </div>
          );
        }
        const numbered = stripPrefix(line, /^(\d{1,3}\.)\s/);
        if (numbered) {
          return (
            <div key={key} className="flex gap-2 pl-1">
              <span className="tabular-nums">{numbered.mark}</span>
              <span className="min-w-0">{renderPieces(numbered.rest, key)}</span>
            </div>
          );
        }
        return <div key={key}>{renderPieces(line, key)}</div>;
      })}
    </div>
  );
}

/**
 * Balão de conversa do WhatsApp (tema escuro). "out" = enviada pelo número de
 * atendimento (verde, como o cliente vê no celular de vocês); "in" = recebida.
 */
export function WhatsAppBubble({
  text,
  direction = "out",
  time,
  sender,
  className,
}: {
  text: string;
  direction?: "out" | "in";
  time?: string;
  sender?: string;
  className?: string;
}) {
  const out = direction === "out";
  return (
    <div className={cn("flex", out ? "justify-end" : "justify-start", className)}>
      <div
        className={cn(
          "relative max-w-[92%] min-w-[96px] rounded-lg px-2.5 pt-1.5 pb-1 text-[13.5px] leading-[1.42] text-[#e9edef] shadow-[0_1px_0.5px_rgb(0_0_0/0.25)]",
          out ? "rounded-tr-none bg-[#005c4b]" : "rounded-tl-none bg-[#202c33]",
        )}
      >
        {sender && <div className="mb-0.5 text-[12.5px] font-medium text-[#53bdeb]">{sender}</div>}
        <WhatsAppText text={text} />
        <div className="-mb-0.5 flex items-center justify-end gap-1 pt-0.5 text-[11px] text-[#e9edef]/60">
          {time && <span className="tabular-nums">{time}</span>}
          {out && <CheckCheck className="size-3.5 text-[#53bdeb]" strokeWidth={2} />}
        </div>
      </div>
    </div>
  );
}

/** Fundo de conversa, para as prévias parecerem a tela do WhatsApp. */
export function ChatFrame({ children, className, title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-border bg-[#0b141a]", className)}>
      {title && (
        <div className="flex items-center gap-2 border-b border-white/5 bg-[#202c33] px-3 py-2 text-xs text-[#e9edef]">
          <span className="flex size-6 items-center justify-center rounded-full bg-[#00a884]/25 text-[11px] font-semibold text-[#00a884]">
            {title.slice(0, 1).toUpperCase()}
          </span>
          <span className="font-medium">{title}</span>
        </div>
      )}
      <div className="space-y-2 p-3">{children}</div>
    </div>
  );
}
