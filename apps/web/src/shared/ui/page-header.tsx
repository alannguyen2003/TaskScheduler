import { ChevronRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/shared/lib/utils";

export interface Crumb {
  readonly to?: string | undefined;
  readonly label: string;
}

/**
 * "All schedules › Current page". Links never read "Schedules": that name belongs to the sidebar
 * item alone (I-2).
 */
export function Breadcrumb({
  items,
  className,
}: {
  items: readonly Crumb[];
  className?: string | undefined;
}) {
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <Fragment key={`${item.label}-${index}`}>
              <li className="min-w-0">
                {last || item.to === undefined ? (
                  <span
                    {...(last ? { "aria-current": "page" as const } : {})}
                    className={cn("break-words", last && "font-medium text-foreground")}
                  >
                    {item.label}
                  </span>
                ) : (
                  <Link
                    to={item.to}
                    className="rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {item.label}
                  </Link>
                )}
              </li>
              {!last && (
                <li aria-hidden className="flex items-center">
                  <ChevronRight className="size-3.5" aria-hidden />
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

export interface PageHeaderProps {
  readonly title: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly actions?: ReactNode | undefined;
  readonly breadcrumb?: readonly Crumb[] | undefined;
}

/** The top of every screen (FR-023): optional breadcrumb, the `h1`, one sentence and actions. */
export function PageHeader({ title, description, actions, breadcrumb }: PageHeaderProps) {
  return (
    <div className="flex flex-col gap-3">
      {breadcrumb !== undefined && <Breadcrumb items={breadcrumb} />}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl leading-8 font-semibold text-foreground">{title}</h1>
          {description !== undefined && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions !== undefined && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}
