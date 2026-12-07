import type { ComponentProps } from "react";
import { cn } from "@/shared/lib/utils";

/**
 * shadcn/ui "native select": a styled `<select>`. Chosen over the Radix popover Select because the
 * timezone list has hundreds of entries and the native control is keyboard-accessible everywhere
 * (005 research R4, R17).
 */
export function Select({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "flex h-9 w-full rounded-md border border-border-strong bg-surface text-foreground px-3 py-1 text-sm shadow-xs " +
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 " +
          "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:ring-1 aria-invalid:ring-danger",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}
