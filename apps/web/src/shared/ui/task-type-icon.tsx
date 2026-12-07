import { taskTypePresentation } from "@/shared/lib/presentation";
import { cn } from "@/shared/lib/utils";

/** The icon of a task type; decorative, the type name is always shown beside it. */
export function TaskTypeIcon({ type, className }: { type: string; className?: string | undefined }) {
  const { icon: Icon } = taskTypePresentation(type);
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />;
}
