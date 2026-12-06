// 005 T054 — data-model §3.3: one table maps contracts and server issue paths to form fields.
import { describe, expect, it } from "vitest";
import { emptyFormValues, switchType } from "./form-values";
import { issuePathToField } from "./issue-paths";

const formFill = (() => {
  const values = switchType(emptyFormValues(), "FORM_FILL");
  return {
    ...values,
    payload: {
      ...values.payload,
      fields: [
        { rowId: "row-c", key: "customer", type: "string" as const, required: true, default: "" },
        { rowId: "row-a", key: "amount", type: "number" as const, required: true, default: "" },
      ],
    },
  };
})();
const email = emptyFormValues();

describe("issuePathToField", () => {
  it.each([
    ["payload.to[3]", "payload.to"],
    ["payload.cc[0]", "payload.cc"],
    ["payload.bcc", "payload.bcc"],
    ["payload.subject", "payload.subject"],
    ["payload.body", "payload.body"],
    ["cronExpr", "timing.cronExpr"],
    ["scheduleAt", "timing.localDateTime"],
    ["timezone", "timing.timezone"],
    ["", "timing.kind"],
    ["maxAttempts", "advanced.maxAttempts"],
    ["timeoutMs", "advanced.timeoutMs"],
    ["idempotencyKey", "idempotencyKey"],
    ["source", "source"],
    ["payload", "root"],
    ["somethingElse", "root"],
  ])("maps the server path %j to %j", (path, field) => {
    expect(issuePathToField(path, email)).toBe(field);
  });

  it("accepts zod paths (arrays) as well as server paths (strings)", () => {
    expect(issuePathToField(["payload", "to", 3], email)).toBe("payload.to");
    expect(issuePathToField([], email)).toBe("timing.kind");
  });

  it("maps form-fill paths to the template rows, the output text and the data inputs", () => {
    expect(issuePathToField("payload.template.output", formFill)).toBe("payload.outputJson");
    expect(issuePathToField("payload.template.fields[1].key", formFill)).toBe("payload.fields.1.key");
    expect(issuePathToField(["payload", "template", "fields", 0, "default"], formFill)).toBe(
      "payload.fields.0.default",
    );
    expect(issuePathToField("payload.template.fields", formFill)).toBe("payload.fields");
    expect(issuePathToField("payload.data.amount", formFill)).toBe("payload.data.row-a");
    expect(issuePathToField("payload.data.unknown", formFill)).toBe("root");
  });

  it("maps file-read and file-import paths", () => {
    const read = switchType(email, "FILE_READ");
    expect(issuePathToField("payload.path", read)).toBe("payload.path");
    expect(issuePathToField("payload.previewChars", read)).toBe("payload.previewChars");

    const files = switchType(email, "FILE_IMPORT");
    expect(issuePathToField("payload.files[2].path", files)).toBe("payload.files");
    expect(issuePathToField("payload.files", files)).toBe("payload.files");
    expect(issuePathToField("payload.dataset", files)).toBe("payload.dataset");
    expect(issuePathToField("payload.format", files)).toBe("payload.format");
  });
});
