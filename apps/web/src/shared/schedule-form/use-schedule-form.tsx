import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { FormProvider, useForm, type UseFormReturn } from "react-hook-form";
import type { FormMode, ScheduleFormValues } from "./form-values";
import { scheduleResolver, type ValidationContext } from "./resolver";

/**
 * What field components report back to the form: facts the resolver needs that are not form
 * values (data-model §3.4). Kept out of the values so the request mapping stays pure.
 */
export interface ScheduleFormSignals {
  readonly mode: FormMode;
  readonly setUploadsInFlight: (inFlight: boolean) => void;
  readonly setCronRefusal: (reason: string | null) => void;
  /**
   * The debounced rule the preview last asked about, so the create summary can read the same
   * cached answer without a request of its own (006 research R9). Client state, not the answer.
   */
  readonly setAskedRule: (rule: AskedRule | null) => void;
}

/** A recurring rule as the preview asked about it. */
export interface AskedRule {
  readonly cronExpr: string;
  readonly timezone: string;
}

const SignalsContext = createContext<ScheduleFormSignals>({
  mode: "create",
  setUploadsInFlight: () => undefined,
  setCronRefusal: () => undefined,
  setAskedRule: () => undefined,
});

export type ScheduleForm = UseFormReturn<ScheduleFormValues, ValidationContext>;

/** The schedule form of the create screen and the push simulator (research R6). */
export function useScheduleForm(options: { mode: FormMode; defaultValues: ScheduleFormValues }) {
  const { mode, defaultValues } = options;
  const [uploadsInFlight, setUploadsInFlight] = useState(false);
  const [cronRefusal, setCronRefusal] = useState<string | null>(null);
  const [askedRule, setAskedRule] = useState<AskedRule | null>(null);
  const context = useMemo<ValidationContext>(
    () => ({ mode, now: () => new Date(), uploadsInFlight, cronRefusal }),
    [mode, uploadsInFlight, cronRefusal],
  );
  const form: ScheduleForm = useForm<ScheduleFormValues, ValidationContext>({
    defaultValues,
    resolver: scheduleResolver,
    context,
    mode: "onSubmit",
    reValidateMode: "onChange",
  });
  const signals = useMemo<ScheduleFormSignals>(
    () => ({ mode, setUploadsInFlight, setCronRefusal, setAskedRule }),
    [mode],
  );
  return { form, signals, uploadsInFlight, askedRule };
}

/** Gives the field components the form and its signals. */
export function ScheduleFormProvider(props: {
  form: ScheduleForm;
  signals: ScheduleFormSignals;
  children: ReactNode;
}) {
  return (
    <SignalsContext value={props.signals}>
      <FormProvider {...props.form}>{props.children}</FormProvider>
    </SignalsContext>
  );
}

export const useScheduleFormSignals = () => useContext(SignalsContext);
