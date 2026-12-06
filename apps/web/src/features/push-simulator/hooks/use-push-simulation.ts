import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { pushOnce, type PushRequestBody } from "@/services/schedules.service";
import { scheduleKeys } from "@/services/query-keys";
import { newSimKey, summarize, type PushAnswer, type SendMode } from "../lib/simulation";

export interface SendRequest {
  readonly body: PushRequestBody;
  readonly count: number;
  readonly mode: SendMode;
}

const byIndex = (a: PushAnswer, b: PushAnswer) => a.index - b.index;

/**
 * One batch of pushes as one mutation (research R11). Sequential mode awaits each answer before
 * the next send; concurrent mode builds every request before any answer. Answers are kept by
 * index, so they show in sending order whatever order they arrive in. `newKey` hands a fresh
 * `sim-<uuid>` to `setKey` and clears the answers (FR-055).
 */
export function usePushSimulation(setKey: (key: string) => void) {
  const client = useQueryClient();
  const [answers, setAnswers] = useState<PushAnswer[]>([]);
  const inFlight = useRef(false);

  const mutation = useMutation({
    mutationFn: async ({ body, count, mode }: SendRequest): Promise<PushAnswer[]> => {
      const record = (answer: PushAnswer) => {
        setAnswers((previous) => [...previous, answer].sort(byIndex));
        return answer;
      };
      if (mode === "sequential") {
        const all: PushAnswer[] = [];
        for (let index = 1; index <= count; index += 1) all.push(record(await pushOnce(body, index)));
        return all;
      }
      const requests = Array.from({ length: count }, (_, i) => pushOnce(body, i + 1).then(record));
      return Promise.all(requests);
    },
    onMutate: () => setAnswers([]),
    onSettled: () => {
      inFlight.current = false;
      return client.invalidateQueries({ queryKey: scheduleKeys.lists() });
    },
  });

  const { mutate } = mutation;
  const send = useCallback(
    (request: SendRequest) => {
      // A click that slipped in before the button was disabled starts no second batch (FR-007).
      if (inFlight.current) return;
      inFlight.current = true;
      mutate(request);
    },
    [mutate],
  );

  const newKey = useCallback(() => {
    setKey(newSimKey());
    setAnswers([]);
  }, [setKey]);

  const summary = useMemo(() => summarize(answers), [answers]);
  return { send, newKey, answers, summary, pending: mutation.isPending };
}
