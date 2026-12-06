import type { AttemptOutcome, RunStatus, ScheduleStatus } from "@sta/contracts";
import {
  attemptOutcomeLabel,
  runStatusLabel,
  scheduleStatusLabel,
  type StatusLabel,
} from "@/shared/lib/labels";
import { Badge } from "./badge";

type StatusBadgeProps =
  | { readonly kind: "schedule"; readonly status: ScheduleStatus }
  | { readonly kind: "run"; readonly status: RunStatus }
  | { readonly kind: "attempt"; readonly status: AttemptOutcome };

function labelOf(props: StatusBadgeProps): StatusLabel {
  switch (props.kind) {
    case "schedule":
      return scheduleStatusLabel(props.status);
    case "run":
      return runStatusLabel(props.status);
    case "attempt":
      return attemptOutcomeLabel(props.status);
  }
}

/** A status as text plus a tone; colour is only a second cue (FR-006). */
export function StatusBadge(props: StatusBadgeProps) {
  const { text, tone } = labelOf(props);
  return <Badge variant={tone}>{text}</Badge>;
}
