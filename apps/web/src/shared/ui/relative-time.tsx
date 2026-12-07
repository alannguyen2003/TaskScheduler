import { formatInstant, formatRelative } from "@/shared/lib/time";
import { cn } from "@/shared/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export interface RelativeTimeProps {
  readonly iso: string;
  /** From one `useNow` per table or screen, not one timer per cell. */
  readonly now: Date;
  readonly className?: string | undefined;
}

/** "in 5 min", with the exact time in the browser zone on hover or focus (FR-033). */
export function RelativeTime({ iso, now, className }: RelativeTimeProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time
          dateTime={iso}
          tabIndex={0}
          className={cn(
            "rounded-sm whitespace-nowrap tabular-nums underline decoration-border-strong decoration-dotted underline-offset-4 " +
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            className,
          )}
        >
          {formatRelative(iso, now)}
        </time>
      </TooltipTrigger>
      <TooltipContent>{formatInstant(iso)}</TooltipContent>
    </Tooltip>
  );
}
