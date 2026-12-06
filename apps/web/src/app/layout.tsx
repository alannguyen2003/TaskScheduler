import { Link, Outlet, useLocation } from "react-router";
import { ReadinessIndicator } from "@/features/system-status/components/ReadinessIndicator";
import { cn } from "@/shared/lib/utils";

const NAV = [
  // Schedules covers the list and every detail screen, but not the create form.
  {
    to: "/schedules",
    label: "Schedules",
    isActive: (path: string) => /^\/schedules(\/(?!new$)[^/]+)?\/?$/.test(path),
  },
  { to: "/schedules/new", label: "Create", isActive: (path: string) => path === "/schedules/new" },
  { to: "/push-simulator", label: "Push simulator", isActive: (path: string) => path === "/push-simulator" },
] as const;

/** Application shell: navigation on every screen and API readiness (FR-001). */
export function Layout() {
  const { pathname } = useLocation();
  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-8">
            <span className="font-semibold">Schedule Task Application</span>
            <nav aria-label="Main" className="flex items-center gap-1 text-sm">
              {NAV.map((item) => {
                const active = item.isActive(pathname);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400",
                      active && "bg-neutral-100 font-medium text-neutral-900",
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          <ReadinessIndicator />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}
