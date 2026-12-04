// 002 T007 — canonicalJson is the input of the request fingerprint (research R3).
import { describe, expect, it } from "vitest";
import { canonicalJson, isJsonObject } from "./canonical-json.js";

describe("canonicalJson", () => {
  it("sorts object keys and drops whitespace", () => {
    expect(canonicalJson({ b: 1, a: "x", c: true })).toBe('{"a":"x","b":1,"c":true}');
  });

  it("is independent of the original key order, recursively", () => {
    const one = { type: "EMAIL", payload: { to: ["a@x.test"], subject: "Hi", body: "x" } };
    const two = { payload: { body: "x", subject: "Hi", to: ["a@x.test"] }, type: "EMAIL" };

    expect(canonicalJson(one)).toBe(canonicalJson(two));
  });

  it("keeps array order", () => {
    expect(canonicalJson([3, 1, 2])).toBe("[3,1,2]");
    expect(canonicalJson({ to: ["b", "a"] })).not.toBe(canonicalJson({ to: ["a", "b"] }));
  });

  it("sorts by UTF-16 code unit, not by locale", () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3, é: 4, Z: 5 })).toBe('{"B":2,"Z":5,"a":3,"b":1,"é":4}');
  });

  it("serializes strings and numbers as JSON.stringify does", () => {
    expect(canonicalJson({ s: 'quote " and \n', n: 1.5, e: 1e21, u: "日本" })).toBe(
      `{"e":1e+21,"n":1.5,"s":${JSON.stringify('quote " and \n')},"u":"日本"}`,
    );
    expect(canonicalJson(null)).toBe("null");
    expect(canonicalJson({ nested: { empty: {}, list: [] } })).toBe('{"nested":{"empty":{},"list":[]}}');
  });

  it("treats an omitted field and an explicit value as different", () => {
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: 1, isHtml: false }));
  });
});

describe("isJsonObject", () => {
  it("accepts plain objects only", () => {
    expect(isJsonObject({})).toBe(true);
    expect(isJsonObject([])).toBe(false);
    expect(isJsonObject(null)).toBe(false);
    expect(isJsonObject("x")).toBe(false);
  });
});
