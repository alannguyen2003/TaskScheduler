import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { emptyFormValues, type FormMode, type ScheduleFormValues } from "@/shared/schedule-form/form-values";
import { ScheduleFormProvider, useScheduleForm } from "@/shared/schedule-form/use-schedule-form";
import { Toaster } from "@/shared/ui/sonner";
import { createTestQueryClient } from "./render";

/**
 * Renders schedule-form field components inside a real form (resolver included) with a Submit
 * button. `onSubmit` receives the values when the form is valid.
 */
export function renderScheduleForm(
  ui: ReactNode,
  options: { values?: ScheduleFormValues; mode?: FormMode } = {},
) {
  const onSubmit = vi.fn<(values: ScheduleFormValues) => void>();
  const defaultValues = options.values ?? emptyFormValues();
  const mode = options.mode ?? "create";
  function Harness() {
    const { form, signals } = useScheduleForm({ mode, defaultValues });
    return (
      <ScheduleFormProvider form={form} signals={signals}>
        <form noValidate onSubmit={form.handleSubmit((values) => onSubmit(values))}>
          {ui}
          <button type="submit">Submit</button>
        </form>
      </ScheduleFormProvider>
    );
  }
  const client = createTestQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <Harness />
      <Toaster />
    </QueryClientProvider>,
  );
  return { ...view, onSubmit, client };
}

/** A valid EMAIL form (one-off, 10 minutes from `now`). */
export function validEmailValues(now = new Date()): ScheduleFormValues {
  const values = emptyFormValues(now);
  return { ...values, payload: { ...values.payload, to: ["a@example.test"], subject: "Hi", body: "Hello" } };
}
