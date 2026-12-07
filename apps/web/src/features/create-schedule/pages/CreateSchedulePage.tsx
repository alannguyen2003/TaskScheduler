import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ApiError } from "@/services/api-error";
import { describeError } from "@/shared/lib/error-message";
import { AdvancedFields } from "@/shared/schedule-form/components/AdvancedFields";
import { TaskTypeFields } from "@/shared/schedule-form/components/TaskTypeFields";
import { TimingFields } from "@/shared/schedule-form/components/TimingFields";
import { emptyFormValues, type ScheduleFormValues } from "@/shared/schedule-form/form-values";
import { applyServerErrors } from "@/shared/schedule-form/resolver";
import { toCreateRequest } from "@/shared/schedule-form/to-request";
import { ScheduleFormProvider, useScheduleForm } from "@/shared/schedule-form/use-schedule-form";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { ErrorState } from "@/shared/ui/error-state";
import { PageHeader } from "@/shared/ui/page-header";
import { toast } from "@/shared/ui/sonner";
import { LeaveFormDialog } from "../components/LeaveFormDialog";
import { useCreateSchedule } from "../hooks/use-create-schedule";
import { useLeaveGuard } from "../hooks/use-leave-guard";

const isConflict = (error: unknown) => error instanceof ApiError && error.code === "IDEMPOTENCY_KEY_CONFLICT";

/** The create form (US3; FR-030–FR-040, contracts/web-ui.md §5.3). */
export function CreateSchedulePage() {
  const navigate = useNavigate();
  const [defaultValues] = useState(() => emptyFormValues());
  const { form, signals } = useScheduleForm({ mode: "create", defaultValues });
  const { mutation, resetKey } = useCreateSchedule();
  const [failure, setFailure] = useState<unknown>(null);
  const [conflict, setConflict] = useState<ApiError | null>(null);
  const inFlight = useRef(false);
  const { isDirty, isSubmitting, errors } = form.formState;
  const guard = useLeaveGuard(isDirty);
  const busy = isSubmitting || mutation.isPending;

  async function onValid(values: ScheduleFormValues) {
    // A second click that slipped in before the button was disabled sends nothing (FR-007).
    if (inFlight.current) return;
    inFlight.current = true;
    setFailure(null);
    setConflict(null);
    try {
      const { schedule, replayed } = await mutation.mutateAsync(toCreateRequest(values));
      guard.release();
      toast.success(replayed ? "Already created" : "Schedule created", {
        action: { label: "Create another", onClick: () => void navigate("/schedules/new") },
      });
      await navigate(`/schedules/${schedule.id}`);
    } catch (error) {
      if (isConflict(error)) setConflict(error as ApiError);
      else if (!(
        error instanceof ApiError &&
        error.status === 400 &&
        applyServerErrors(form.setError, error, values)
      )) {
        setFailure(error);
      }
    } finally {
      inFlight.current = false;
    }
  }

  function startNewForm() {
    resetKey();
    setConflict(null);
  }

  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <PageHeader
        breadcrumb={[{ to: "/schedules", label: "All schedules" }, { label: "New schedule" }]}
        title="Create schedule"
        description="Choose what to run and when; the summary shows what will be created."
      />
      <ScheduleFormProvider form={form} signals={signals}>
        <form
          noValidate
          // handleSubmit is built inside the handler, so onValid (which uses a ref) never runs in render.
          onSubmit={(event) => void form.handleSubmit(onValid)(event)}
          className="grid gap-4"
          aria-label="Create schedule"
        >
          <Card>
            <CardContent className="grid gap-6 pt-6">
              <TaskTypeFields />
              <hr className="border-neutral-200" />
              <TimingFields />
              <hr className="border-neutral-200" />
              <AdvancedFields />
            </CardContent>
          </Card>

          {errors.root?.message !== undefined && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              The system refused part of the request: {errors.root.message}
            </div>
          )}
          {conflict !== null && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
            >
              <span>{describeError(conflict).message}.</span>
              <Button variant="outline" size="sm" onClick={startNewForm}>
                Start a new form
              </Button>
            </div>
          )}
          {failure !== null && <ErrorState error={failure} />}

          <div className="flex justify-end">
            <Button type="submit" disabled={busy}>
              {busy ? "Creating…" : "Create schedule"}
            </Button>
          </div>
        </form>
      </ScheduleFormProvider>
      <LeaveFormDialog open={guard.open} onStay={guard.stay} onLeave={guard.leave} />
    </div>
  );
}
