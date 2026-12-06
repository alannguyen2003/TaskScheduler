// 005 T008 — research R15, FR-004: plain words, always with code and correlation id.
import { describe, expect, it } from "vitest";
import { ApiError } from "@/services/api-error";
import { describeError } from "./error-message";

describe("describeError", () => {
  it("explains an already-cancelled schedule", () => {
    const error = new ApiError(
      409,
      "INVALID_STATE_TRANSITION",
      "Cannot pause a cancelled schedule",
      [{ path: "status", message: "cancelled" }],
      "c-1",
    );

    expect(describeError(error)).toEqual({
      message: "This schedule is already cancelled",
      code: "INVALID_STATE_TRANSITION",
      correlationId: "c-1",
    });
  });

  it("says the system cannot be reached on NETWORK_ERROR", () => {
    expect(describeError(new ApiError(0, "NETWORK_ERROR", "x", undefined, "c-2"))).toEqual({
      message: "Cannot reach the system",
      code: "NETWORK_ERROR",
      correlationId: "c-2",
    });
  });

  it("falls back to the server message for an unknown code", () => {
    expect(describeError(new ApiError(418, "TEAPOT", "I am a teapot", undefined, "c-3"))).toMatchObject({
      message: "I am a teapot",
      code: "TEAPOT",
      correlationId: "c-3",
    });
  });

  it("always exposes code and correlationId, even for a non-ApiError", () => {
    const described = describeError(new Error("boom"));

    expect(described).toHaveProperty("code", "UNKNOWN_ERROR");
    expect(described).toHaveProperty("correlationId");
    expect(described.message).not.toContain("boom");
  });
});
