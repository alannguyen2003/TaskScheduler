// 002 T010 — placeholder extraction for FORM_FILL templates.
import { describe, expect, it } from "vitest";
import { placeholdersIn } from "./placeholders.js";

describe("placeholdersIn", () => {
  it("finds placeholders in nested string values, once each, in order", () => {
    const output = {
      title: "Invoice {{number}}",
      lines: [{ text: "{{customer}} owes {{amount}}" }, "{{number}}"],
      meta: { deep: { deeper: "{{due_date}}" } },
      count: 3,
      flag: true,
      none: null,
    };

    expect(placeholdersIn(output)).toEqual(["number", "customer", "amount", "due_date"]);
  });

  it("ignores placeholders with inner whitespace or an invalid key", () => {
    expect(placeholdersIn("{{ name }} {{1bad}} {{ok_1}} {name}")).toEqual(["ok_1"]);
  });

  it("does not scan object keys", () => {
    expect(placeholdersIn({ "{{key}}": "plain" })).toEqual([]);
  });

  it("returns nothing for a value without strings", () => {
    expect(placeholdersIn([1, 2, null, false])).toEqual([]);
  });
});
