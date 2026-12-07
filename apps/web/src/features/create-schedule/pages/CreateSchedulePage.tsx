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
import { Alert } from "@/shared/ui/alert";
import { ErrorState } from "@/shared/ui/error-state";
import { PageHeader } from "@/shared/ui/page-header";
import { toast } from "@/shared/ui/sonner";
import { FormSection } from "../components/FormSection";
import { LeaveFormDialog } from "../components/LeaveFormDialog";
import { ScheduleSummary } from "../components/ScheduleSummary";
import { useCreateSchedule } from "../hooks/use-create-schedule";
import { useLeaveGuard } from "../hooks/use-leave-guard";

const isConflict = (error: unknown) => error instanceof ApiError && error.code === "IDEMPOTENCY_KEY_CONFLICT";

/** The create form (US3; FR-030–FR-040, contracts/web-ui.md §5.3). */
export function CreateSchedulePage() {
  const navigate = useNavigate();
  const [defaultValues] = useState(() => emptyFormValues());
  const { form, signals, askedRule } = useScheduleForm({ mode: "create", defaultValues });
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
    <div className="flex flex-col gap-6 max-xl:pb-24">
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
          aria-label="Create schedule"
        >
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="flex min-w-0 flex-col gap-6">
              <FormSection number={1} title="Task type" description="What the schedule will do.">
                <TaskTypeFields part="choice" />
              </FormSection>
              <FormSection number={2} title="Task details" description="What the chosen task needs.">
                <TaskTypeFields part="fields" />
              </FormSection>
              <FormSection
                number={3}
                title="Timing"
                description="Once at a set time, or on a repeating rule."
              >
                <TimingFields />
              </FormSection>
              <FormSection
                number={4}
                title="Advanced"
                description="Optional; empty uses the system defaults."
              >
                <AdvancedFields />
              </FormSection>
            </div>
            <div className="self-start xl:sticky xl:top-6">
              <ScheduleSummary
                askedRule={askedRule}
                busy={busy}
                alerts={
                  <>
                    {errors.root?.message !== undefined && (
                      <Alert tone="error" role="alert">
                        The system refused part of the request: {errors.root.message}
                      </Alert>
                    )}
                    {conflict !== null && (
                      <Alert
                        tone="warning"
                        role="alert"
                        action={
                          <Button variant="outline" size="sm" onClick={startNewForm}>
                            Start a new form
                          </Button>
                        }
                      >
                        {describeError(conflict).message}.
                      </Alert>
                    )}
                    {failure !== null && <ErrorState error={failure} />}
                  </>
                }
              />
            </div>
          </div>
        </form>
      </ScheduleFormProvider>
      <LeaveFormDialog open={guard.open} onStay={guard.stay} onLeave={guard.leave} />
    </div>
  );
}
