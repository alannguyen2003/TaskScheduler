import { useCallback, useState } from "react";
import { Link } from "react-router";
import { AdvancedFields } from "@/shared/schedule-form/components/AdvancedFields";
import { TaskTypeFields } from "@/shared/schedule-form/components/TaskTypeFields";
import { TimingFields } from "@/shared/schedule-form/components/TimingFields";
import { emptyFormValues, type ScheduleFormValues } from "@/shared/schedule-form/form-values";
import { toPushRequest } from "@/shared/schedule-form/to-request";
import { ScheduleFormProvider, useScheduleForm } from "@/shared/schedule-form/use-schedule-form";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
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

/** The push simulator (US4; FR-050–FR-056, contracts/web-ui.md §5.4). */
export function PushSimulatorPage() {
  const [defaultValues] = useState(prefill);
  const { form, signals } = useScheduleForm({ mode: "push", defaultValues });
  const [count, setCount] = useState(DEFAULT_COUNT);
  const [mode, setMode] = useState<SendMode>("sequential");
  const { setValue } = form;
  const setKey = useCallback(
    (key: string) => setValue("idempotencyKey", key, { shouldDirty: true, shouldValidate: true }),
    [setValue],
  );
  const simulation = usePushSimulation(setKey);
  const busy = simulation.pending || form.formState.isSubmitting;

  function onValid(values: ScheduleFormValues) {
    simulation.send({ body: toPushRequest(values), count, mode });
  }

  return (
    <div className="mx-auto grid max-w-4xl gap-4">
      <PageHeader
        title="Push simulator"
        description="Sends the same push several times with one idempotency key. The system must create one schedule and answer every repeat with that same schedule."
        actions={
          <Link to="/schedules/new" className={buttonVariants({ variant: "outline", size: "sm" })}>
            New schedule
          </Link>
        }
      />
      <ScheduleFormProvider form={form} signals={signals}>
        <form
          noValidate
          aria-label="Push simulator"
          className="grid gap-4"
          onSubmit={(event) => void form.handleSubmit(onValid)(event)}
        >
          <Card>
            <CardContent className="grid gap-6 pt-6">
              <SimulatorControls
                count={count}
                onCount={setCount}
                mode={mode}
                onMode={setMode}
                onNewKey={simulation.newKey}
                busy={busy}
              />
              <hr className="border-neutral-200" />
              <TaskTypeFields />
              <hr className="border-neutral-200" />
              <TimingFields />
              <hr className="border-neutral-200" />
              <AdvancedFields />
            </CardContent>
          </Card>
          <div className="flex justify-end">
            <Button type="submit" disabled={busy}>
              {busy ? "Sending…" : "Send"}
            </Button>
          </div>
        </form>
      </ScheduleFormProvider>

      {simulation.answers.length > 0 && (
        <Card>
          <CardContent className="grid gap-3 pt-6">
            <SimulationSummary summary={simulation.summary} pending={simulation.pending} />
            <ResultsTable answers={simulation.answers} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
