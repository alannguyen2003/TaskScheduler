import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { createSchedule, type ScheduleRequestBody } from "@/services/schedules.service";
import { scheduleKeys } from "@/services/query-keys";

/**
 * Create with this form's idempotency key (research R7): one key per form, kept across failed
 * submits, so a resend after a lost answer is a replay rather than a second schedule.
 */
export function useCreateSchedule() {
  const client = useQueryClient();
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const mutation = useMutation({
    mutationFn: (body: ScheduleRequestBody) => createSchedule(body, idempotencyKey),
    onSettled: () => client.invalidateQueries({ queryKey: scheduleKeys.lists() }),
  });
  const resetKey = useCallback(() => setIdempotencyKey(crypto.randomUUID()), []);
  return { mutation, idempotencyKey, resetKey };
}
