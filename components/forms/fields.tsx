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
