import { CalendarPlus, ListChecks, Send, type LucideIcon } from "lucide-react";

// The sidebar items (006 data-model §3.6). `to`, `label` and `isActive` are the 005 rules,
// unchanged (FR-021); `group` and `icon` are presentation only.

export type NavGroup = "Scheduling" | "Tools";

export interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly group: NavGroup;
  readonly icon: LucideIcon;
  readonly isActive: (path: string) => boolean;
}

export const NAV: readonly NavItem[] = [
  // Schedules covers the list and every detail screen, but not the create form.
  {
    to: "/schedules",
    label: "Schedules",
    group: "Scheduling",
    icon: ListChecks,
    isActive: (path: string) => /^\/schedules(\/(?!new$)[^/]+)?\/?$/.test(path),
  },
  {
    to: "/schedules/new",
    label: "Create",
    group: "Scheduling",
    icon: CalendarPlus,
    isActive: (path: string) => path === "/schedules/new",
  },
  {
    to: "/push-simulator",
    label: "Push simulator",
    group: "Tools",
    icon: Send,
    isActive: (path: string) => path === "/push-simulator",
  },
];

/** The groups in display order. */
export const NAV_GROUPS: readonly NavGroup[] = ["Scheduling", "Tools"];
