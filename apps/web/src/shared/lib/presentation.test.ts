// 006 T006 — task type presentation and field help (data-model §2).
import { describe, expect, it } from "vitest";
import { taskTypeLabel } from "./labels";
import { FIELD_HELP, taskTypePresentation } from "./presentation";

describe("taskTypePresentation", () => {
  it.each(["FILE_READ", "FILE_IMPORT", "FORM_FILL", "EMAIL"] as const)(
    "gives %s a name, an icon and a description",
    (type) => {
      const presentation = taskTypePresentation(type);
      expect(presentation.name).toBe(taskTypeLabel(type));
      expect(presentation.icon).toBeDefined();
      expect(presentation.description).not.toBe("");
    },
  );

  it("shows an unknown type as its raw value", () => {
    const presentation = taskTypePresentation("UNKNOWN_X");
    expect(presentation.name).toBe("UNKNOWN_X");
    expect(presentation.description).toBe("");
    expect(presentation.icon).toBeDefined();
  });
});

describe("FIELD_HELP", () => {
  it.each([
    ["idempotencyKey", "idempotency key"],
    ["source", "source"],
    ["rule", "rule"],
    ["timezone", "timezone"],
    ["maxAttempts", "max attempts"],
    ["timeoutMs", "timeout"],
  ] as const)("explains %s under the term %s", (key, term) => {
    const entry = FIELD_HELP[key];
    expect(entry.term).toBe(term);
    expect(entry.text).not.toBe("");
  });

  it("says what the idempotency key does", () => {
    expect(FIELD_HELP.idempotencyKey.text).toContain("same key");
  });
});
