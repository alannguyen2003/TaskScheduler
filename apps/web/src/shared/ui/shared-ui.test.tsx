// 005 T015 — shared UI pieces: text badges, plain-text code blocks, copy, error state.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/services/api-error";
import { CodeBlock } from "./code-block";
import { CopyButton } from "./copy-button";
import { ErrorState } from "./error-state";
import { StatusBadge } from "./status-badge";

afterEach(() => vi.restoreAllMocks());

describe("StatusBadge", () => {
  it("shows the status as visible text, not only a colour (FR-006)", () => {
    render(
      <>
        <StatusBadge kind="schedule" status="paused" />
        <StatusBadge kind="run" status="failed" />
        <StatusBadge kind="attempt" status="timeout" />
      </>,
    );

    expect(screen.getByText("Paused")).toBeVisible();
    expect(screen.getByText("Failed")).toBeVisible();
    expect(screen.getByText("Timed out")).toBeVisible();
  });
});

describe("CodeBlock", () => {
  it("renders markup as text (FR-009)", () => {
    const { container } = render(<CodeBlock text="<b>x</b>" label="HTML source" />);

    expect(screen.getByText("<b>x</b>")).toBeInTheDocument();
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText("HTML source")).toBeInTheDocument();
  });

  it("collapses long text and expands it on demand", async () => {
    render(<CodeBlock text={"x".repeat(2000)} />);
    const toggle = screen.getByRole("button", { name: "Show all" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(toggle);

    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("CopyButton", () => {
  it("copies the value and has an accessible name", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<CopyButton value="corr-123" label="correlation id" />);

    await user.click(screen.getByRole("button", { name: "Copy correlation id" }));

    expect(writeText).toHaveBeenCalledWith("corr-123");
  });
});

describe("ErrorState", () => {
  it("shows the message, code and correlation id, and retries", async () => {
    const onRetry = vi.fn();
    render(<ErrorState error={new ApiError(0, "NETWORK_ERROR", "x", undefined, "c-42")} onRetry={onRetry} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach the system");
    expect(screen.getByText("NETWORK_ERROR")).toBeInTheDocument();
    expect(screen.getByText("c-42")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
