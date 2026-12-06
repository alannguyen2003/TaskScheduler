// 005 T035 — per-type result layouts (spec US2-AS3), the Raw toggle, unparseable results.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { SAMPLE_RESULTS } from "@/test/fixtures";
import { ResultViewer } from "./ResultViewer";

describe("ResultViewer", () => {
  it("file read: path, size, content type, line count, fingerprint and preview", () => {
    render(<ResultViewer type="FILE_READ" result={SAMPLE_RESULTS.FILE_READ} />);

    expect(screen.getByText("in/customers.csv")).toBeInTheDocument();
    expect(screen.getByText("1 234 bytes")).toBeInTheDocument();
    expect(screen.getByText("text/csv")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("a".repeat(64))).toBeInTheDocument();
    expect(screen.getByText(/id,name/)).toBeInTheDocument();
  });

  it("file import: totals, then each file with its outcome, rows or error", () => {
    render(<ResultViewer type="FILE_IMPORT" result={SAMPLE_RESULTS.FILE_IMPORT} />);

    expect(screen.getByText("2 files · 1 imported · 1 failed · 10 rows")).toBeInTheDocument();
    expect(screen.getByText(`upl_${"b".repeat(32)}`)).toBeInTheDocument();
    expect(screen.getByText("Imported")).toBeInTheDocument();
    expect(screen.getByText("10 rows")).toBeInTheDocument();
    expect(screen.getByText("data/broken.json")).toBeInTheDocument();
    expect(screen.getByText("PARSE_ERROR: Unexpected token")).toBeInTheDocument();
  });

  it("form fill: the filled output", () => {
    render(<ResultViewer type="FORM_FILL" result={SAMPLE_RESULTS.FORM_FILL} />);

    expect(screen.getByText(/"customer": "Ada"/)).toBeInTheDocument();
  });

  it("email: message id, accepted and rejected recipients", () => {
    render(<ResultViewer type="EMAIL" result={SAMPLE_RESULTS.EMAIL} />);

    expect(screen.getByText("<abc123@mail.test>")).toBeInTheDocument();
    expect(screen.getByText("ops@example.test")).toBeInTheDocument();
    expect(screen.getByText("bad@example.test")).toBeInTheDocument();
  });

  it("shows the raw JSON on demand", async () => {
    render(<ResultViewer type="EMAIL" result={SAMPLE_RESULTS.EMAIL} />);
    const toggle = screen.getByRole("button", { name: "Show raw" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(toggle);

    expect(screen.getByRole("button", { name: "Hide raw" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/"messageId": "<abc123@mail.test>"/)).toBeInTheDocument();
  });

  it("shows only the raw JSON for a result that does not parse", () => {
    render(<ResultViewer type="FILE_READ" result={{ unexpected: true }} />);

    expect(screen.getByText(/"unexpected": true/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /raw/ })).toBeNull();
  });
});
