"use client";

import { useRef, type KeyboardEvent } from "react";
import { Bold, Code, Italic, List, ListOrdered, SquareCode, Strikethrough, TextQuote, type LucideIcon } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/*
 * Caixa de texto com barra de formatação do WhatsApp. Os botões só escrevem os
 * marcadores (*, _, ~, ```, `, "> ", "- ", "1. ") no texto: é isso que o
 * WhatsApp entende. Com texto selecionado, aplica (ou tira) na seleção.
 */

type Wrap = { kind: "wrap"; marker: string };
type Line = { kind: "line"; prefix: "> " | "- " | "1. " };
type Tool = { id: string; label: string; shortcut?: string; icon: LucideIcon; action: Wrap | Line };

const TOOLS: Tool[][] = [
  [
    { id: "bold", label: "Negrito", shortcut: "Ctrl+B", icon: Bold, action: { kind: "wrap", marker: "*" } },
    { id: "italic", label: "Itálico", shortcut: "Ctrl+I", icon: Italic, action: { kind: "wrap", marker: "_" } },
    { id: "strike", label: "Riscado", shortcut: "Ctrl+Shift+X", icon: Strikethrough, action: { kind: "wrap", marker: "~" } },
  ],
  [
    { id: "mono", label: "Monoespaçado", icon: SquareCode, action: { kind: "wrap", marker: "```" } },
    { id: "code", label: "Código na linha", icon: Code, action: { kind: "wrap", marker: "`" } },
  ],
  [
    { id: "quote", label: "Citação", icon: TextQuote, action: { kind: "line", prefix: "> " } },
    { id: "bullets", label: "Lista com marcadores", icon: List, action: { kind: "line", prefix: "- " } },
    { id: "numbers", label: "Lista numerada", icon: ListOrdered, action: { kind: "line", prefix: "1. " } },
  ],
];

type Edit = { text: string; start: number; end: number };

/** Envolve a seleção com o marcador (ou tira, se já estiver envolvida). Espaços nas pontas ficam de fora, como o WhatsApp exige. */
function applyWrap(value: string, start: number, end: number, marker: string): Edit {
  const m = marker.length;
  // Já envolvido por fora da seleção: tira.
  if (value.slice(start - m, start) === marker && value.slice(end, end + m) === marker) {
    return { text: value.slice(0, start - m) + value.slice(start, end) + value.slice(end + m), start: start - m, end: end - m };
  }
  const selected = value.slice(start, end);
  // A seleção já inclui os marcadores: tira.
  if (selected.length >= m * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const inner = selected.slice(m, -m);
    return { text: value.slice(0, start) + inner + value.slice(end), start, end: start + inner.length };
  }
  if (!selected) {
    return { text: value.slice(0, start) + marker + marker + value.slice(end), start: start + m, end: start + m };
  }
  const lead = selected.length - selected.trimStart().length;
  const trail = selected.length - selected.trimEnd().length;
  const core = selected.trim();
  const s = start + lead;
  const e = end - trail;
  return { text: value.slice(0, s) + marker + core + marker + value.slice(e), start: s + m, end: s + m + core.length };
}

const LINE_RE: Record<Line["prefix"], RegExp> = { "> ": /^>\s?/, "- ": /^[-*]\s/, "1. ": /^\d{1,3}\.\s/ };

/** Põe (ou tira) o prefixo no começo de cada linha da seleção. */
function applyLine(value: string, start: number, end: number, prefix: Line["prefix"]): Edit {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const nl = value.indexOf("\n", end > start && value[end - 1] === "\n" ? end - 1 : end);
  const to = nl === -1 ? value.length : nl;
  const lines = value.slice(from, to).split("\n");
  const re = LINE_RE[prefix];
  const filled = lines.filter((l) => l.trim());
  const remove = filled.length > 0 && filled.every((l) => re.test(l));
  let n = 0;
  const next = lines.map((l) => {
    if (remove) return l.replace(re, "");
    if (!l.trim() && lines.length > 1) return l;
    const clean = l.replace(LINE_RE["> "], "").replace(LINE_RE["- "], "").replace(LINE_RE["1. "], "");
    n += 1;
    return `${prefix === "1. " ? `${n}. ` : prefix}${clean}`;
  });
  const block = next.join("\n");
  return { text: value.slice(0, from) + block + value.slice(to), start: lines.length === 1 && !remove ? from + block.length : from, end: from + block.length };
}

export function WhatsAppEditor({
  value,
  onChange,
  maxLength,
  rows = 9,
  invalid,
  placeholders,
}: {
  value: string;
  onChange: (next: string) => void;
  maxLength: number;
  rows?: number;
  invalid?: boolean;
  /** Campos automáticos ({nome}, {dias}…), inseridos onde está o cursor. */
  placeholders?: { key: string; label: string }[];
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const commit = (edit: Edit) => {
    if (edit.text.length > maxLength) return;
    onChange(edit.text);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(edit.start, edit.end);
    });
  };

  const run = (tool: Tool) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    commit(tool.action.kind === "wrap" ? applyWrap(value, start, end, tool.action.marker) : applyLine(value, start, end, tool.action.prefix));
  };

  const insert = (key: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const before = value.slice(0, start);
    const after = value.slice(end);
    const pad = before && !/[\s(]$/.test(before) ? " " : "";
    const padAfter = after && !/^[\s.,!?;:)]/.test(after) ? " " : "";
    const text = before + pad + key + padAfter + after;
    const cursor = start + pad.length + key.length;
    commit({ text, start: cursor, end: cursor });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    const id = k === "b" ? "bold" : k === "i" ? "italic" : k === "x" && e.shiftKey ? "strike" : null;
    const tool = id && TOOLS.flat().find((t) => t.id === id);
    if (!tool) return;
    e.preventDefault();
    run(tool);
  };

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border bg-background transition-[border-color] focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25",
        invalid ? "border-destructive" : "border-input",
      )}
    >
      <div role="toolbar" aria-label="Formatação do WhatsApp" className="flex flex-wrap items-center gap-0.5 border-b border-border bg-white/[0.02] px-1.5 py-1">
        {TOOLS.map((group, gi) => (
          <div key={gi} className={cn("flex items-center gap-0.5", gi > 0 && "ml-1 border-l border-border pl-1")}>
            {group.map((tool) => {
              const Icon = tool.icon;
              const title = tool.shortcut ? `${tool.label} (${tool.shortcut})` : tool.label;
              return (
                <button
                  key={tool.id}
                  type="button"
                  title={title}
                  aria-label={title}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => run(tool)}
                  className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-white/[0.07] hover:text-foreground"
                >
                  <Icon className="size-4" strokeWidth={2} />
                </button>
              );
            })}
          </div>
        ))}
        <span className="ml-auto pr-1.5 text-xs text-subtle-foreground tabular-nums">
          {value.length}/{maxLength}
        </span>
      </div>
      <Textarea
        ref={ref}
        rows={rows}
        value={value}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        aria-invalid={invalid}
        className="rounded-none border-0 focus-visible:ring-0"
      />
      {placeholders && placeholders.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border bg-white/[0.02] px-2.5 py-2">
          <span className="mr-1 text-xs text-subtle-foreground">Inserir:</span>
          {placeholders.map((p) => (
            <button
              key={p.key}
              type="button"
              title={p.label}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(p.key)}
              className="cursor-pointer rounded-md border border-border bg-background px-2 py-0.5 font-mono text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              {p.key}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
