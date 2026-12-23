"use client";

import { useId, type Ref } from "react";
import { Tag, X } from "lucide-react";
import { formatINR } from "@/lib/money";

interface POSOfferBoxProps {
  code: string;
  onCodeChange: (code: string) => void;
  onApply: () => void;
  onRemove: () => void;
  checking: boolean;
  disabled: boolean;
  error: string | null;
  applied: { code: string; discountPaise: number; problem: string | null } | null;
  inputRef?: Ref<HTMLInputElement>;
}

export function POSOfferBox({
  code,
  onCodeChange,
  onApply,
  onRemove,
  checking,
  disabled,
  error,
  applied,
  inputRef,
}: POSOfferBoxProps) {
  const errorId = useId();

  if (applied) {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-secondary pl-2.5 text-xs">
          <span className="flex min-w-0 items-center gap-1.5 font-bold text-foreground">
            <Tag className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="truncate">{applied.code}</span>
            {!applied.problem && <span className="shrink-0 text-success">-{formatINR(applied.discountPaise)}</span>}
          </span>
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove offer ${applied.code}`}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:text-destructive"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {applied.problem && (
          <p role="alert" className="text-xs font-medium text-warning">
            {applied.problem}
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      className="space-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        onApply();
      }}
    >
      <div className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          value={code}
          onChange={(e) => onCodeChange(e.target.value.toUpperCase())}
          placeholder="Offer code"
          aria-label="Offer code"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          autoComplete="off"
          maxLength={40}
          className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-surface-secondary px-2.5 text-xs text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none"
        />
        <button
          type="submit"
          disabled={disabled || checking || !code.trim()}
          className="h-9 shrink-0 rounded-xl border border-border bg-surface-secondary px-3 text-xs font-bold text-foreground hover:bg-surface-hover disabled:opacity-50"
        >
          {checking ? "Checking..." : "Apply"}
        </button>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
