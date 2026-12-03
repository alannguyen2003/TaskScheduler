import { Outlet } from "react-router";
import { ReadinessIndicator } from "@/features/system-status/components/ReadinessIndicator";

/** Application shell: header, navigation placeholder and API readiness (FR-032). */
export function Layout() {
  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-8">
            <span className="font-semibold">Schedule Task Application</span>
            {/* Navigation placeholder: feature 005 adds Schedules, Create and Push simulator. */}
            <nav aria-label="Main" className="text-sm text-neutral-400">
              Schedules · Create · Push simulator <span className="text-xs">(coming soon)</span>
            </nav>
          </div>
          <ReadinessIndicator />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}
