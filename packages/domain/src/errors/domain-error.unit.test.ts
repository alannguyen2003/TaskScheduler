import { describe, expect, it } from "vitest";
import { DomainError, isDomainError } from "./domain-error.js";

class WidgetNotFound extends DomainError {
  readonly code = "WIDGET_NOT_FOUND";
}

describe("DomainError", () => {
  it("exposes a stable code and the message", () => {
    const error = new WidgetNotFound("Widget 42 not found");

    expect(error.code).toBe("WIDGET_NOT_FOUND");
    expect(error.message).toBe("Widget 42 not found");
  });

  it("carries optional field-level details and a cause", () => {
    const cause = new Error("root cause");
    const error = new WidgetNotFound("bad", {
      details: [{ path: "payload.id", message: "unknown id" }],
      cause,
    });

    expect(error.details).toEqual([{ path: "payload.id", message: "unknown id" }]);
    expect(error.cause).toBe(cause);
  });

  it("leaves details and cause undefined when not given", () => {
    const error = new WidgetNotFound("bad");

    expect(error.details).toBeUndefined();
    expect(error.cause).toBeUndefined();
  });

  it("is an Error and a DomainError, named after the subclass", () => {
    const error = new WidgetNotFound("bad");

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(DomainError);
    expect(error.name).toBe("WidgetNotFound");
  });

  it("is recognised by isDomainError, and plain errors are not", () => {
    expect(isDomainError(new WidgetNotFound("bad"))).toBe(true);
    expect(isDomainError(new Error("plain"))).toBe(false);
    expect(isDomainError({ code: "FAKE", message: "duck-typed" })).toBe(false);
    expect(isDomainError(undefined)).toBe(false);
  });
});
