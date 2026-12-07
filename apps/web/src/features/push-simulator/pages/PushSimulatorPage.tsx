import { Send } from "lucide-react";
import { useCallback, useState } from "react";
import { useWatch } from "react-hook-form";
import { Link } from "react-router";
import { useNow } from "@/shared/hooks/use-now";
import { taskTypeLabel } from "@/shared/lib/labels";
import { formatRelative, localInputToIso } from "@/shared/lib/time";
import { AdvancedFields } from "@/shared/schedule-form/components/AdvancedFields";
import { TaskTypeFields } from "@/shared/schedule-form/components/TaskTypeFields";
import { TimingFields } from "@/shared/schedule-form/components/TimingFields";
import { emptyFormValues, type ScheduleFormValues } from "@/shared/schedule-form/form-values";
import { onceTimeIsPast } from "@/shared/schedule-form/resolver";
import { toPushRequest } from "@/shared/schedule-form/to-request";
import {
  ScheduleFormProvider,
  useScheduleForm,
  type ScheduleForm,
} from "@/shared/schedule-form/use-schedule-form";
import { Alert } from "@/shared/ui/alert";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Disclosure } from "@/shared/ui/disclosure";
import { EmptyState } from "@/shared/ui/empty-state";
import { PageHeader } from "@/shared/ui/page-header";
import { ResultsTable } from "../components/ResultsTable";
import { SimulationSummary } from "../components/SimulationSummary";
import { SimulatorControls } from "../components/SimulatorControls";
import { usePushSimulation } from "../hooks/use-push-simulation";
import { DEFAULT_COUNT, newSimKey, type SendMode } from "../lib/simulation";

/** The prefilled push (research R11): an email to the Mailpit-captured demo address, in 10 minutes. */
function prefill(): ScheduleFormValues {
  const values = emptyFormValues(new Date(), "EMAIL");
  return {
    ...values,
    payload: {
      ...values.payload,
      to: ["demo@example.test"],
      subject: "Push simulator demo",
      body: "Sent by the dashboard push simulator.",
    },
    idempotencyKey: newSimKey(),
    source: "dashboard-sim",
  };
}

/** A one-line restatement of step 2 for its collapsed trigger: "Email · once, in 10 min". */
function usePayloadSummary(form: ScheduleForm): string {
  const [type, timing] = useWatch({ control: form.control, name: ["type", "timing"] });
  const now = useNow();
  if (timing.kind === "cron") {
    const rule = timing.cronExpr.trim();
    return `${taskTypeLabel(type)} · ${rule === "" ? "recurring, no rule yet" : `${rule} (${timing.timezone})`}`;
  }
  if (onceTimeIsPast({ timing }, now)) return `${taskTypeLabel(type)} · once, time has passed`;
  const iso = localInputToIso(timing.localDateTime);
  return `${taskTypeLabel(type)} · once${iso === null ? "" : `, ${formatRelative(iso, now)}`}`;
}

/** The push simulator (US4; FR-050–FR-056, FR-060–FR-062, contracts/web-ui.md §5.4). */
export function PushSimulatorPage() {
  const [defaultValues] = useState(prefill);
  const { form, signals } = useScheduleForm({ mode: "push", defaultValues });
  const [count, setCount] = useState(DEFAULT_COUNT);
  const [mode, setMode] = useState<SendMode>("sequential");
  const [payloadOpen, setPayloadOpen] = useState(false);
  const { setValue } = form;
  const setKey = useCallback(
    (key: string) => setValue("idempotencyKey", key, { shouldDirty: true, shouldValidate: true }),
    [setValue],
  );
  const simulation = usePushSimulation(setKey);
  const busy = simulation.pending || form.formState.isSubmitting;
  const payloadSummary = usePayloadSummary(form);
  const { errors } = form.formState;
  // A problem inside step 2 must never stay hidden behind its collapsed trigger (FR-061).
  const payloadHasError =
    errors.type !== undefined ||
    errors.payload !== undefined ||
    errors.timing !== undefined ||
    errors.advanced !== undefined;

  function onValid(values: ScheduleFormValues) {
    simulation.send({ body: toPushRequest(values), count, mode });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Push simulator"
        description="Sends the same push several times with one idempotency key. The system must create one schedule and answer every repeat with that same schedule."
        actions={
          <Link to="/schedules/new" className={buttonVariants({ variant: "outline", size: "sm" })}>
            New schedule
          </Link>
        }
      />
      <Alert tone="info" role="status" title="Idempotent push">
        <p>
          Several pushes that share one key must create one schedule; every repeat answers with that same
          schedule.
        </p>
      </Alert>

      <div className="grid gap-6 xl:grid-cols-2">
        <ScheduleFormProvider form={form} signals={signals}>
          <form
            noValidate
            aria-label="Push simulator"
            className="min-w-0"
            onSubmit={(event) => void form.handleSubmit(onValid)(event)}
          >
            <Card>
              <CardContent className="flex flex-col gap-6 pt-6">
                <SimulatorControls
                  count={count}
                  onCount={setCount}
                  mode={mode}
                  onMode={setMode}
                  onNewKey={simulation.newKey}
                  busy={busy}
                />
                <div className="border-t border-border pt-4">
                  <Disclosure
                    label={
                      <span className="flex items-center gap-3">
                        <span
                          aria-hidden
                          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
                        >
                          2
                        </span>
                        <span className="text-base font-semibold">Payload and timing</span>
                      </span>
                    }
                    summary={payloadSummary}
                    open={payloadOpen}
                    onOpenChange={setPayloadOpen}
                    forceOpen={payloadHasError}
                    triggerClassName="-mx-2 w-[calc(100%+1rem)]"
                  >
                    <div className="flex flex-col gap-6 pt-2">
                      <TaskTypeFields />
                      <hr className="border-border" />
                      <TimingFields />
                      <hr className="border-border" />
                      <AdvancedFields />
                    </div>
                  </Disclosure>
                </div>
                <div className="flex justify-end border-t border-border pt-4">
                  <Button type="submit" disabled={busy}>
                    {busy ? "Sending…" : "Send"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </form>
        </ScheduleFormProvider>

        <Card className="min-w-0 self-start">
          <CardHeader>
            <CardTitle>Results</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {simulation.answers.length === 0 ? (
              <EmptyState
                icon={Send}
                title="No pushes sent yet"
                description="Results appear here as answers arrive."
              />
            ) : (
              <>
                <SimulationSummary summary={simulation.summary} pending={simulation.pending} />
                <ResultsTable answers={simulation.answers} />
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
