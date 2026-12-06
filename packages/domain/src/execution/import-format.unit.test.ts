import { describe, expect, it } from "vitest";
import { resolveImportFormat } from "./import-format.js";

// 004 T059: FILE_IMPORT format detection (FR-019, US4 scenario 9, data-model §1.3).

describe("resolveImportFormat", () => {
  it("a requested csv or json wins over the extension and the content", () => {
    expect(resolveImportFormat("csv", "data.json", "[1]")).toBe("csv");
    expect(resolveImportFormat("json", "data.csv", "a,b")).toBe("json");
  });

  it.each([
    ["customers.csv", "csv"],
    ["CUSTOMERS.CSV", "csv"],
    ["orders.json", "json"],
    ["Orders.JSON", "json"],
    ["imports/2026/orders.json", "json"],
  ] as const)("auto: %s → %s by extension, whatever the content", (name, expected) => {
    expect(resolveImportFormat("auto", name, expected === "csv" ? "[not json" : "a,b")).toBe(expected);
  });

  it.each([
    ['[{"a":1}]', "json"],
    ["  \n\t[ ]", "json"],
    ["\uFEFF[]", "json"],
    ["a,b\n1,2", "csv"],
    ['{"a":1}', "csv"],
    ["", "csv"],
    ["   ", "csv"],
  ] as const)("auto without a known extension: %j → %s", (text, expected) => {
    expect(resolveImportFormat("auto", "notes.txt", text)).toBe(expected);
    expect(resolveImportFormat("auto", "noextension", text)).toBe(expected);
  });
});
