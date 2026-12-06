// 002 T040 — SC-002: every invalid payload of the shared catalogue is refused by the contracts
// schema with all its violations, and by the domain exactly when marked; valid examples pass both.
import {
  createScheduleRequestSchemas,
  matchesFieldType as contractsMatches,
  RunErrorCode,
} from "@sta/contracts";
import {
  FORM_FIELD_TYPES,
  InvalidPayloadError,
  matchesFieldType as domainMatches,
  TASK_ERROR_CODES,
  TASK_TYPES,
  TaskPayload,
} from "@sta/domain";
import { describe, expect, it } from "vitest";
import { FORM_VALUE_SAMPLES, INVALID_PAYLOADS, VALID_PAYLOADS } from "./invalid-payloads.fixture.js";

const schemas = createScheduleRequestSchemas({ maxImportFiles: 20 });
const limits = { maxImportFiles: 20 };

/** The envelope's path format, as AllExceptionsFilter writes it: `payload.to[1]`. */
function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((joined, key) => {
    if (typeof key === "number") return `${joined}[${key}]`;
    return joined === "" ? String(key) : `${joined}.${String(key)}`;
  }, "");
}

const request = (type: string, payload: unknown) => ({ type, payload, scheduleAt: "2030-01-01T00:00:00Z" });

describe("shared invalid-payload catalogue (SC-002)", () => {
  it("has at least 10 cases per task type", () => {
    for (const type of TASK_TYPES) {
      expect(INVALID_PAYLOADS.filter((c) => c.type === type).length, type).toBeGreaterThanOrEqual(10);
    }
  });

  describe.each(INVALID_PAYLOADS)("$type: $name", (testCase) => {
    it("contracts reports exactly the expected violations, all at once", () => {
      const result = schemas.createByType[testCase.type].safeParse(request(testCase.type, testCase.payload));

      expect(result.success).toBe(false);
      const paths = (result.error?.issues ?? []).map((issue) => formatPath(issue.path));
      expect([...paths].sort()).toEqual([...testCase.expectedPaths].sort());
      for (const issue of result.error?.issues ?? []) expect(issue.message.length).toBeLessThanOrEqual(120);
    });

    it(testCase.domainRejects ? "the domain refuses it too" : "the domain leaves it to contracts", () => {
      const run = () => TaskPayload.of(testCase.type, testCase.payload, limits);
      if (testCase.domainRejects) expect(run).toThrow(InvalidPayloadError);
      else expect(run).not.toThrow();
    });
  });

  describe.each(TASK_TYPES)("valid %s examples", (type) => {
    it.each(VALID_PAYLOADS[type])("pass contracts and the domain: %j", (payload) => {
      const parsed = schemas.createByType[type].safeParse(request(type, payload));
      expect(parsed.error?.issues ?? []).toEqual([]);
      expect(() => TaskPayload.of(type, parsed.data?.payload, limits)).not.toThrow();
    });
  });
});

// 004 T020: contracts may not import domain, so the two run error catalogues meet here (FR-005).
describe("run error catalogue", () => {
  it("contracts RunErrorCode lists exactly the domain TASK_ERROR_CODES", () => {
    expect([...RunErrorCode.options].sort()).toEqual(Object.keys(TASK_ERROR_CODES).sort());
  });
});

// 004 T042: the domain's form type rule duplicates the contracts' one without zod (research R10).
describe("form field type rule", () => {
  /** Every data value and default in the catalogue's FORM_FILL payloads, plus the samples. */
  function formValues(): unknown[] {
    const payloads = [
      ...VALID_PAYLOADS.FORM_FILL,
      ...INVALID_PAYLOADS.filter((c) => c.type === "FORM_FILL").map((c) => c.payload),
    ];
    const values: unknown[] = [...FORM_VALUE_SAMPLES];
    for (const payload of payloads as { template?: { fields?: { default?: unknown }[] }; data?: object }[]) {
      for (const field of payload.template?.fields ?? []) if ("default" in field) values.push(field.default);
      values.push(...(Object.values(payload.data ?? {}) as unknown[]));
    }
    return values;
  }

  it("covers date edge values", () => {
    expect(
      formValues().filter((value) => typeof value === "string" && /^\d{4}-/.test(value)).length,
    ).toBeGreaterThanOrEqual(20);
  });

  it.each(FORM_FIELD_TYPES)("domain and contracts agree for type %s on every catalogue value", (type) => {
    for (const value of formValues()) {
      expect(domainMatches(type, value), `${type} ${JSON.stringify(value)}`).toBe(
        contractsMatches(type, value),
      );
    }
  });
});
