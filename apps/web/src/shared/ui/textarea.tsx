import type { ComponentProps } from "react";
import { cn } from "@/shared/lib/utils";

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "flex min-h-20 w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm shadow-xs " +
          "placeholder:text-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 " +
          "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-red-400",
        className,
      )}
      {...props}
    />
  );
}
