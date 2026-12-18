"use client";

import { CurrencyPrefix } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { maskCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Campo de valor em reais com máscara "1.234,56". */
export function MoneyInput({
  id,
  value,
  onChange,
  invalid,
  disabled,
  placeholder = "0,00",
  className,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <CurrencyPrefix />
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        className="pl-9 tabular-nums"
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        aria-invalid={invalid}
        onChange={(e) => onChange(maskCurrency(e.target.value))}
      />
    </div>
  );
}

/** Grupo de opções em pílulas (escolha única). */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  name,
  className,
  size = "md",
}: {
  options: { value: T; label: React.ReactNode; hint?: React.ReactNode; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  name: string;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={name} className={cn("flex flex-wrap gap-1.5", className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "flex cursor-pointer flex-col items-start rounded-lg border text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm",
              active ? "border-primary/60 bg-primary/15 text-foreground" : "border-border bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="font-medium">{o.label}</span>
            {o.hint && <span className="text-[11px] leading-tight text-subtle-foreground">{o.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Caixa de seleção com texto clicável. */
export function CheckRow({
  id,
  checked,
  onChange,
  children,
  tone = "default",
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
  tone?: "default" | "warning";
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors",
        checked
          ? tone === "warning"
            ? "border-warning/35 bg-warning/10 text-foreground"
            : "border-primary/40 bg-primary/10 text-foreground"
          : "border-border bg-background text-muted-foreground hover:text-foreground",
      )}
    >
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary" />
      <span className="leading-snug">{children}</span>
    </label>
  );
}

/** Caixinha de resumo dentro de formulários. */
export function Summary({ children, tone = "default", className }: { children: React.ReactNode; tone?: "default" | "warning" | "accent"; className?: string }) {
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2.5 text-[13px] leading-relaxed",
        tone === "warning" && "border-warning/30 bg-warning/10",
        tone === "accent" && "border-primary/30 bg-primary/10",
        tone === "default" && "border-border bg-background",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Mostra a primeira mensagem de erro de um campo vindo do servidor. */
export function fieldError(errors: Record<string, string[] | undefined> | undefined, key: string): string | undefined {
  return errors?.[key]?.[0];
}

/** Interruptor liga/desliga com rótulo e descrição opcional. */
export function SwitchRow({
  id,
  checked,
  onChange,
  label,
  description,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <label htmlFor={id} className="min-w-0 cursor-pointer text-sm">
        <span className="font-medium">{label}</span>
        {description && <span className="block text-xs text-muted-foreground">{description}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
          checked ? "border-primary bg-primary" : "border-input bg-muted",
        )}
      >
        <span className={cn("inline-block size-3.5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-[18px]" : "translate-x-[2px]")} />
      </button>
    </div>
  );
}

/** Etapa de formulário: número, título e conteúdo recuado. */
export function FormStep({ step, title, aside, children }: { step: number; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <header className="flex items-center gap-2.5">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary-ink tabular-nums">{step}</span>
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside && <div className="ml-auto text-xs text-muted-foreground">{aside}</div>}
      </header>
      <div className="space-y-4 sm:pl-[34px]">{children}</div>
    </section>
  );
}
