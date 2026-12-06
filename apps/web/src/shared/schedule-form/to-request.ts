import type { PushRequestBody, ScheduleRequestBody } from "@/services/schedules.service";
import { localInputToIso } from "@/shared/lib/time";
import {
  fieldValueFromText,
  rowKeyProblem,
  type DataValue,
  type PayloadValues,
  type ScheduleFormValues,
} from "./form-values";

// Form values → contracts request body (data-model §3.1–3.2). Pure: the resolver validates the
// result with the contracts schemas, so a value that cannot be converted is passed on as it is
// and the schema reports it on its field.

/** A number input's text as a number; empty is left out; text that is not a number stays text. */
function numberOrText(text: string): number | string | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : trimmed;
}

const isEmptyValue = (value: DataValue | undefined) => value === null || value === undefined || value === "";

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function formFillPayload(payload: PayloadValues): Record<string, unknown> {
  const fields = payload.fields.map((row) => ({
    key: row.key.trim(),
    type: row.type,
    required: row.required,
    ...(row.default !== "" ? { default: fieldValueFromText(row.type, row.default) } : {}),
  }));
  const data: Record<string, DataValue> = {};
  payload.fields.forEach((row, index) => {
    if (rowKeyProblem(payload.fields, index) !== null) return;
    const value = payload.data[row.rowId];
    if (!isEmptyValue(value)) data[row.key.trim()] = value ?? null;
  });
  const output = parseJson(payload.outputJson);
  return { template: { fields, ...(output.ok ? { output: output.value } : {}) }, data };
}

function payloadOf(values: ScheduleFormValues): Record<string, unknown> {
  const { payload } = values;
  switch (values.type) {
    case "FILE_READ": {
      const previewChars = numberOrText(payload.previewChars);
      return {
        path: payload.path.trim(),
        encoding: payload.encoding,
        ...(previewChars !== undefined ? { previewChars } : {}),
      };
    }
    case "FILE_IMPORT": {
      const dataset = payload.dataset.trim();
      return {
        files: payload.files.map((file) =>
          file.kind === "upload" ? { fileRef: file.fileRef } : { path: file.path.trim() },
        ),
        format: payload.format,
        ...(dataset !== "" ? { dataset } : {}),
      };
    }
    case "FORM_FILL":
      return formFillPayload(payload);
    case "EMAIL":
      return {
        to: payload.to,
        ...(payload.cc.length > 0 ? { cc: payload.cc } : {}),
        ...(payload.bcc.length > 0 ? { bcc: payload.bcc } : {}),
        subject: payload.subject,
        body: payload.body,
        isHtml: payload.isHtml,
      };
  }
}

function timingOf(
  values: ScheduleFormValues,
): Pick<ScheduleRequestBody, "scheduleAt" | "cronExpr" | "timezone"> {
  const { timing } = values;
  if (timing.kind === "cron") return { cronExpr: timing.cronExpr.trim(), timezone: timing.timezone };
  const scheduleAt = localInputToIso(timing.localDateTime);
  return scheduleAt !== null ? { scheduleAt } : {};
}

/** The `POST /api/schedules` body. */
export function toCreateRequest(values: ScheduleFormValues): ScheduleRequestBody {
  const maxAttempts = numberOrText(values.advanced.maxAttempts);
  const timeoutMs = numberOrText(values.advanced.timeoutMs);
  // Non-numeric text is passed through for the schema to refuse on its field.
  const settings = {
    ...(maxAttempts !== undefined ? { maxAttempts } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  } as Pick<ScheduleRequestBody, "maxAttempts" | "timeoutMs">;
  return { type: values.type, payload: payloadOf(values), ...timingOf(values), ...settings };
}

/** The `POST /api/schedules/push` body: the create body plus key and source. */
export function toPushRequest(values: ScheduleFormValues): PushRequestBody {
  return {
    ...toCreateRequest(values),
    idempotencyKey: values.idempotencyKey.trim(),
    source: values.source.trim(),
  };
}
