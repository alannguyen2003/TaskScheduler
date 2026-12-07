import type { AttemptOutcome, RunStatus, ScheduleStatus } from "@sta/contracts";
import { CircleCheck, CircleDot, CircleMinus, CirclePause, CircleX, type LucideIcon } from "lucide-react";
import {
  attemptOutcomeLabel,
  runStatusLabel,
  scheduleStatusLabel,
  type StatusLabel,
  type Tone,
} from "@/shared/lib/labels";
import { Badge } from "./badge";

type StatusBadgeProps =
  | { readonly kind: "schedule"; readonly status: ScheduleStatus }
  | { readonly kind: "run"; readonly status: RunStatus }
  | { readonly kind: "attempt"; readonly status: AttemptOutcome };

/** One icon per tone (006 data-model §1.3): a second cue beside the text, never instead of it. */
const TONE_ICON: Record<Tone, LucideIcon> = {
  success: CircleCheck,
  warning: CirclePause,
  destructive: CircleX,
  info: CircleDot,
  outline: CircleMinus,
};

function labelOf(props: StatusBadgeProps): StatusLabel {
  // The lookups are typed total, but a status the client does not know yet (a newer API) would
  // give `undefined`; it then shows as its raw value (spec edge case).
  let label: StatusLabel | undefined;
  switch (props.kind) {
    case "schedule":
      label = scheduleStatusLabel(props.status);
      break;
    case "run":
      label = runStatusLabel(props.status);
      break;
    case "attempt":
      label = attemptOutcomeLabel(props.status);
      break;
  }
  return label ?? { text: String(props.status), tone: "outline" };
}

/** A status as text plus a tone and icon; colour is only a second cue (FR-006, FR-014). */
export function StatusBadge(props: StatusBadgeProps) {
  const { text, tone } = labelOf(props);
  const Icon = TONE_ICON[tone];
  return (
    <Badge variant={tone}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {text}
    </Badge>
  );
}
