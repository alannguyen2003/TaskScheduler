import {
  CircleCheck,
  CircleExclamationPoint,
  Info,
  TriangleExclamationPoint,
  type LucideIcon,
} from "lucide-react";
import type { AriaRole, ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

export type AlertTone = "error" | "warning" | "info" | "success";

const TONE: Record<AlertTone, { icon: LucideIcon; box: string; title: string }> = {
  error: {
    icon: CircleExclamationPoint,
    box: "border-danger-border bg-danger-bg text-danger-fg",
    title: "text-danger-fg",
  },
  warning: {
    icon: TriangleExclamationPoint,
    box: "border-warning-border bg-warning-bg text-warning-fg",
    title: "text-warning-fg",
  },
  info: { icon: Info, box: "border-info-border bg-info-bg text-info-fg", title: "text-info-fg" },
  success: {
    icon: CircleCheck,
    box: "border-success-border bg-success-bg text-success-fg",
    title: "text-success-fg",
  },
};

export interface AlertProps {
  readonly tone: AlertTone;
  readonly title?: ReactNode | undefined;
  readonly children?: ReactNode | undefined;
  /**
   * The caller keeps the 005 role (`alert` for errors and refusals, `status` for notices). There
   * is no default: an alert without a role is announced by its live parent, if any (I-18).
   */
  readonly role?: AriaRole | undefined;
  readonly action?: ReactNode | undefined;
  readonly className?: string | undefined;
}

/** One alert style for every screen (FR-071): a tone icon, an optional title, the body and an action. */
export function Alert({ tone, title, children, role, action, className }: AlertProps) {
  const { icon: Icon, box, title: titleClass } = TONE[tone];
  return (
    <div
      {...(role !== undefined ? { role } : {})}
      className={cn("flex flex-wrap items-start gap-3 rounded-md border p-3 text-sm", box, className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1 break-words">
        {title !== undefined && <p className={cn("font-medium", titleClass)}>{title}</p>}
        {children}
      </div>
      {action !== undefined && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}
