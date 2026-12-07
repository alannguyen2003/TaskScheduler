import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

export interface EmptyStateProps {
  readonly icon: LucideIcon;
  readonly title: string;
  /** "h1" when the state is the whole screen, so the page still has a top heading. */
  readonly titleAs?: "p" | "h1" | "h2" | undefined;
  readonly description?: ReactNode | undefined;
  readonly action?: ReactNode | undefined;
  readonly children?: ReactNode | undefined;
  readonly className?: string | undefined;
}

/**
 * An empty or not-found state that says what to do next. The title, description, children and
 * action are siblings in one container, so the action is found next to its title (I-3).
 */
export function EmptyState({
  icon: Icon,
  title,
  titleAs: Title = "p",
  description,
  action,
  children,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center gap-3 px-4 py-10 text-center", className)}>
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-muted text-muted-foreground">
        <Icon className="size-6" aria-hidden />
      </span>
      <div className="flex max-w-md flex-col items-center gap-2">
        <Title className="text-base font-semibold text-foreground">{title}</Title>
        {description !== undefined && <p className="text-sm text-muted-foreground">{description}</p>}
        {children}
        {action !== undefined && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
      </div>
    </div>
  );
}
