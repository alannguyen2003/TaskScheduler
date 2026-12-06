import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ScheduleDetail, ScheduleSummary } from "@sta/contracts";
import { useRef } from "react";
import { scheduleKeys } from "@/services/query-keys";
import {
  cancelSchedule,
  pauseSchedule,
  resumeSchedule,
  type LifecycleAction,
} from "@/services/schedules.service";
import { describeError } from "@/shared/lib/error-message";
import { toast } from "@/shared/ui/sonner";

const CALLS: Record<LifecycleAction, (id: string) => Promise<ScheduleSummary>> = {
  pause: pauseSchedule,
  resume: resumeSchedule,
  cancel: cancelSchedule,
};

const DONE: Record<LifecycleAction, string> = {
  pause: "Schedule paused",
  resume: "Schedule resumed",
  cancel: "Schedule cancelled",
};

function useAction(id: string, action: LifecycleAction) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => CALLS[action](id),
    onSuccess: (summary) => {
      client.setQueryData<ScheduleDetail>(scheduleKeys.detail(id), (old) =>
        old ? { ...old, ...summary } : old,
      );
      toast.success(DONE[action]);
    },
    // A refusal (409) or a vanished schedule (404) is shown, never retried (spec edge cases).
    onError: (error) => {
      toast.error(describeError(error).message);
    },
    // Success or refusal: show the true state. Only this schedule and the lists (FR-008).
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: scheduleKeys.detail(id) }),
        client.invalidateQueries({ queryKey: scheduleKeys.lists() }),
      ]),
  });
}

/** Pause, Resume and Cancel. One request per click: busy while any is in flight (FR-007). */
export function useLifecycleActions(id: string) {
  const mutations = {
    pause: useAction(id, "pause"),
    resume: useAction(id, "resume"),
    cancel: useAction(id, "cancel"),
  };
  // Guards the gap between a click and the re-render that disables the buttons.
  const inFlight = useRef(false);
  const pending = Object.values(mutations).some((mutation) => mutation.isPending);

  const run = (action: LifecycleAction) => {
    if (inFlight.current) return;
    inFlight.current = true;
    for (const mutation of Object.values(mutations)) mutation.reset();
    mutations[action].mutate(undefined, {
      onSettled: () => {
        inFlight.current = false;
      },
    });
  };

  const failed = Object.values(mutations).find((mutation) => mutation.isError);
  return { run, pending, error: failed?.error ?? null };
}
