import type { ScheduleStatus } from "@sta/contracts";

export interface AvailableActions {
  readonly pause: boolean;
  readonly resume: boolean;
  readonly cancel: boolean;
}

const TABLE: Record<ScheduleStatus, AvailableActions> = {
  active: { pause: true, resume: false, cancel: true },
  paused: { pause: false, resume: true, cancel: true },
  cancelled: { pause: false, resume: false, cancel: false },
  completed: { pause: false, resume: false, cancel: false },
};

/** Which lifecycle actions to offer (data-model §6). Display only: the server's 409 is final. */
export const actionsFor = (status: ScheduleStatus): AvailableActions => TABLE[status];
