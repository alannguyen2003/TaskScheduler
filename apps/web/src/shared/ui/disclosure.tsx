import { ChevronDown } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

export interface DisclosureProps {
  readonly label: ReactNode;
  /** One line shown in the trigger, for example "2 active". It is part of the trigger's name. */
  readonly summary?: ReactNode | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Keeps the panel open whatever the user chose, for example while a field inside has an error. */
  readonly forceOpen?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  readonly triggerClassName?: string | undefined;
  readonly children: ReactNode;
}

/**
 * A show/hide section whose panel is always mounted (006 research R5): while closed it is hidden
 * by CSS only, so the controls inside keep their values and registrations. Not Radix Collapsible
 * and not the `hidden` attribute.
 */
export function Disclosure({
  label,
  summary,
  open,
  onOpenChange,
  forceOpen = false,
  id,
  className,
  triggerClassName,
  children,
}: DisclosureProps) {
  const generated = useId();
  const panelId = id ?? `${generated}-panel`;
  const expanded = open || forceOpen;
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => onOpenChange(!expanded)}
        className={cn(
          "flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-medium text-foreground " +
            "hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          triggerClassName,
        )}
      >
        <ChevronDown
          className={cn(
            "size-4 shrink-0 motion-safe:transition-transform",
            expanded ? "rotate-0" : "-rotate-90",
          )}
          aria-hidden
        />
        <span>{label}</span>
        {summary !== undefined && (
          <span className="min-w-0 truncate font-normal text-muted-foreground">
            <span aria-hidden>{" · "}</span>
            {summary}
          </span>
        )}
      </button>
      <div id={panelId} data-state={expanded ? "open" : "closed"} className="data-[state=closed]:hidden">
        {children}
      </div>
    </div>
  );
}
