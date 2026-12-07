import { CalendarClock, Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { ReadinessIndicator } from "@/features/system-status/components/ReadinessIndicator";
import { cn } from "@/shared/lib/utils";
import { NAV, NAV_GROUPS } from "./navigation";

const PRODUCT = "Schedule Task Application";

/**
 * Application shell (FR-020–FR-022, 006 research R3): one sidebar holding the Main nav and the
 * readiness indicator. At `md` and wider it is a sticky column; below, the same element is an
 * off-canvas overlay opened from the top bar.
 */
export function Layout() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const currentLink = useRef<HTMLAnchorElement>(null);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) menuButton.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    currentLink.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <div className="min-h-screen bg-background text-foreground md:flex">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 text-sm font-medium shadow-overlay focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-2 focus:ring-ring focus:outline-none"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-surface px-2 md:hidden">
        <button
          ref={menuButton}
          type="button"
          aria-controls="sidebar"
          aria-expanded={open}
          aria-label={open ? "Close navigation" : "Open navigation"}
          onClick={() => setOpen((value) => !value)}
          className="flex size-10 items-center justify-center rounded-md hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
        </button>
        <span className="truncate text-sm font-semibold">{PRODUCT}</span>
      </header>

      <aside
        id="sidebar"
        className={cn(
          "flex flex-col border-r border-border bg-surface",
          "md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0",
          "max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-72 max-md:max-w-[85vw]",
          "motion-safe:transition-[transform,visibility] motion-safe:duration-150 motion-safe:ease-out",
          open
            ? "max-md:visible max-md:translate-x-0 max-md:shadow-overlay"
            : "max-md:invisible max-md:-translate-x-full",
        )}
      >
        <div className="flex items-start gap-2 border-b border-border px-4 py-4">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <CalendarClock className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-sm leading-5 font-semibold">{PRODUCT}</p>
            <p className="text-xs text-muted-foreground">Plan, run and follow tasks</p>
          </div>
        </div>

        <nav aria-label="Main" className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group} className="flex flex-col gap-1">
              <p className="px-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {group}
              </p>
              {NAV.filter((item) => item.group === group).map((item) => {
                const active = item.isActive(pathname);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    ref={active ? currentLink : undefined}
                    to={item.to}
                    aria-current={active ? "page" : undefined}
                    onClick={() => close(false)}
                    className={cn(
                      "relative flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground",
                      "hover:bg-surface-muted hover:text-foreground",
                      "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      active &&
                        "bg-surface-muted font-semibold text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-primary",
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <footer className="flex flex-col gap-2 border-t border-border px-4 py-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">System</p>
          <ReadinessIndicator />
        </footer>
      </aside>

      {open && (
        <div
          aria-hidden
          data-testid="sidebar-backdrop"
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          onClick={() => close(true)}
        />
      )}

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-7xl min-w-0 px-4 py-6 focus:outline-none md:px-6 xl:px-8"
      >
        <Outlet />
      </main>
    </div>
  );
}
