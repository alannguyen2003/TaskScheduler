import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

export type StatTone = "default" | "success" | "warning" | "danger";

const TONE: Record<StatTone, string> = {
  default: "text-foreground",
  success: "text-success-fg",
  warning: "text-warning-fg",
  danger: "text-danger-fg",
};

export interface StatProps {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly caption?: ReactNode | undefined;
  readonly tone?: StatTone | undefined;
  readonly className?: string | undefined;
}

/**
 * A key figure: a label and a value. Plain `div`/`p` only, never `dl`/`dt`/`dd` or the
 * definition/term roles, so it never doubles a definition row of the same name (I-11).
 */
export function Stat({ label, value, caption, tone = "default", className }: StatProps) {
  return (
    <div
      className={cn("flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-surface p-4", className)}
    >
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className={cn("text-xl leading-7 font-semibold break-words tabular-nums", TONE[tone])}>
        {value}
      </div>
      {caption !== undefined && <p className="text-xs text-muted-foreground">{caption}</p>}
    </div>
  );
}
