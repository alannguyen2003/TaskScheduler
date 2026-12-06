// 005 T055 — research R6, SC-007: the form refuses what the server would refuse for a schema
// reason, on the right field, plus the UI-only checks of data-model §3.4.
import { describe, expect, it } from "vitest";
import { emptyFormValues, switchType, type ScheduleFormValues } from "./form-values";
import { onceTimeIsPast, scheduleResolver, validateScheduleForm, type ValidationContext } from "./resolver";

const NOW = new Date("2027-01-01T00:00:00.000Z");
const create: ValidationContext = {
  mode: "create",
  now: () => NOW,
  uploadsInFlight: false,
  cronRefusal: null,
};
const push: ValidationContext = { ...create, mode: "push" };

function validEmail(): ScheduleFormValues {
  const values = emptyFormValues(NOW);
  return { ...values, payload: { ...values.payload, to: ["a@example.test"], subject: "s", body: "b" } };
}

function validOf(type: ScheduleFormValues["type"]): ScheduleFormValues {
  if (type === "EMAIL") return validEmail();
  const values = switchType(validEmail(), type);
  if (type === "FILE_READ") return { ...values, payload: { ...values.payload, path: "in/a.txt" } };
  if (type === "FILE_IMPORT") {
    return { ...values, payload: { ...values.payload, files: [{ kind: "path", path: "in/a.csv" }] } };
  }
  return values; // FORM_FILL opens with a valid example
}

const patchPayload = (values: ScheduleFormValues, payload: Partial<ScheduleFormValues["payload"]>) => ({
  ...values,
  payload: { ...values.payload, ...payload },
});
const patchTiming = (values: ScheduleFormValues, timing: Partial<ScheduleFormValues["timing"]>) => ({
  ...values,
  timing: { ...values.timing, ...timing },
});
const recurring = (values: ScheduleFormValues) =>
  patchTiming(values, { kind: "cron", cronExpr: "0 8 * * 1-5", timezone: "Asia/Ho_Chi_Minh" });

const errorsOf = (values: ScheduleFormValues, context = create) => validateScheduleForm(values, context);

describe("validateScheduleForm", () => {
  it.each(["FILE_READ", "FILE_IMPORT", "FORM_FILL", "EMAIL"] as const)("accepts a valid %s", (type) => {
    expect(errorsOf(validOf(type))).toEqual({});
    expect(errorsOf(recurring(validOf(type)))).toEqual({});
  });

  describe("UI-only checks (data-model §3.4)", () => {
    it("blocks a one-off time that does not parse", () => {
      expect(errorsOf(patchTiming(validEmail(), { localDateTime: "" }))).toHaveProperty(
        "timing.localDateTime",
      );
      expect(errorsOf(patchTiming(validEmail(), { localDateTime: "soon" }))).toHaveProperty(
        "timing.localDateTime",
      );
    });

    it("blocks a one-off time at or before now in create mode", () => {
      const past = patchTiming(validEmail(), { localDateTime: "2026-12-31T00:00" });
      expect(errorsOf(past)["timing.localDateTime"]).toMatch(/future/);
    });

    it("blocks output-shape text that is not JSON", () => {
      const values = patchPayload(validOf("FORM_FILL"), { outputJson: "{ nope" });
      expect(errorsOf(values)["payload.outputJson"]).toMatch(/JSON/);
    });

    it("blocks empty and repeated form-fill keys, on the row", () => {
      const example = validOf("FORM_FILL");
      const [first, second] = example.payload.fields;
      const empty = patchPayload(example, { fields: [first!, { ...second!, key: "" }] });
      expect(errorsOf(empty)).toHaveProperty(["payload.fields.1.key"]);

      const repeated = patchPayload(example, { fields: [first!, { ...second!, key: first!.key }] });
      expect(errorsOf(repeated)["payload.fields.1.key"]).toMatch(/already used/);
    });

    it("blocks while an upload is in flight", () => {
      const errors = errorsOf(validOf("FILE_IMPORT"), { ...create, uploadsInFlight: true });
      expect(errors["payload.files"]).toMatch(/upload/i);
    });

    it("blocks a rule the preview refused, but not one whose preview is unavailable", () => {
      const values = recurring(validEmail());
      expect(errorsOf(values, { ...create, cronRefusal: "This rule never fires" })).toEqual({
        "timing.cronExpr": "This rule never fires",
      });
      // An unavailable preview leaves cronRefusal null (FR-034a).
      expect(errorsOf(values)).toEqual({});
    });
  });

  describe("contracts rules, on the right field", () => {
    const cases: [string, ScheduleFormValues, string][] = [
      ["required subject", patchPayload(validEmail(), { subject: "" }), "payload.subject"],
      ["subject length", patchPayload(validEmail(), { subject: "x".repeat(201) }), "payload.subject"],
      ["at least one recipient", patchPayload(validEmail(), { to: [] }), "payload.to"],
      ["email format", patchPayload(validEmail(), { to: ["a@example.test", "nope"] }), "payload.to"],
      ["cc email format", patchPayload(validEmail(), { cc: ["nope"] }), "payload.cc"],
      ["preview range", patchPayload(validOf("FILE_READ"), { previewChars: "0" }), "payload.previewChars"],
      ["relative path", patchPayload(validOf("FILE_READ"), { path: "/etc/passwd" }), "payload.path"],
      ["'..' segments", patchPayload(validOf("FILE_READ"), { path: "a/../b" }), "payload.path"],
      ["at least 1 file", patchPayload(validOf("FILE_IMPORT"), { files: [] }), "payload.files"],
      [
        "at most 20 files",
        patchPayload(validOf("FILE_IMPORT"), {
          files: Array.from({ length: 21 }, (_, i) => ({ kind: "path" as const, path: `in/${i}.csv` })),
        }),
        "payload.files",
      ],
      ["5-field cron", patchTiming(recurring(validEmail()), { cronExpr: "* * *" }), "timing.cronExpr"],
      ["IANA zone", patchTiming(recurring(validEmail()), { timezone: "Mars/Base" }), "timing.timezone"],
      [
        "maxAttempts bound",
        { ...validEmail(), advanced: { maxAttempts: "11", timeoutMs: "" } },
        "advanced.maxAttempts",
      ],
      [
        "timeoutMs bound",
        { ...validEmail(), advanced: { maxAttempts: "", timeoutMs: "999" } },
        "advanced.timeoutMs",
      ],
      [
        "unknown placeholder",
        patchPayload(validOf("FORM_FILL"), { outputJson: '{ "x": "{{nope}}" }' }),
        "payload.outputJson",
      ],
    ];

    it.each(cases)("%s", (_name, values, field) => {
      expect(errorsOf(values)).toHaveProperty([field]);
    });

    it("reports a data type mismatch and a missing required value on the row's data input", () => {
      const example = validOf("FORM_FILL");
      const amount = {
        rowId: "row-amount",
        key: "amount",
        type: "number" as const,
        required: true,
        default: "",
      };
      const fields = [...example.payload.fields, amount];

      const mismatch = patchPayload(example, {
        fields,
        data: { ...example.payload.data, "row-amount": "abc" },
      });
      expect(errorsOf(mismatch)["payload.data.row-amount"]).toMatch(/number/);

      const missing = patchPayload(example, {
        fields,
        data: { ...example.payload.data, "row-amount": null },
      });
      expect(errorsOf(missing)["payload.data.row-amount"]).toBe("Required");
    });
  });

  describe("push mode", () => {
    it("reports an invalid idempotency key and source", () => {
      const values = { ...validEmail(), idempotencyKey: "has space", source: "" };
      const errors = errorsOf(values, push);
      expect(errors).toHaveProperty(["idempotencyKey"]);
      expect(errors).toHaveProperty(["source"]);
    });

    it("lets a past one-off time through with a warning (US4-AS5); create mode blocks it", () => {
      const values = {
        ...patchTiming(validEmail(), { localDateTime: "2026-12-31T00:00" }),
        idempotencyKey: "sim-1",
        source: "dashboard-sim",
      };
      expect(errorsOf(values, push)).toEqual({});
      expect(onceTimeIsPast(values, NOW)).toBe(true);
      expect(errorsOf(values, create)).toHaveProperty(["timing.localDateTime"]);
    });
  });
});

describe("scheduleResolver", () => {
  it("returns nested errors for React Hook Form and the values when valid", async () => {
    const options = { fields: {}, shouldUseNativeValidation: false } as const;
    const bad = await scheduleResolver(patchPayload(validEmail(), { subject: "" }), create, options);
    expect(bad.errors).toMatchObject({ payload: { subject: { type: "validation" } } });

    const good = await scheduleResolver(validEmail(), create, options);
    expect(good.errors).toEqual({});
    expect(good.values).toEqual(validEmail());
  });
});
