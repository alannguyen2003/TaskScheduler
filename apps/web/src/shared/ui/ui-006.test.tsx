// 006 T007 — the new shared components (contracts/web-ui-delta.md §3).
import type { RunStatus } from "@sta/contracts";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InboxIcon } from "lucide-react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/services/api-error";
import { formatInstant } from "@/shared/lib/time";
import { renderRoutes } from "@/test/render";
import { Alert } from "./alert";
import { Button } from "./button";
import { Disclosure } from "./disclosure";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { HelpTip } from "./help-tip";
import { PageHeader } from "./page-header";
import { RelativeTime } from "./relative-time";
import { Stat } from "./stat";
import { StatusBadge } from "./status-badge";

describe("StatusBadge", () => {
  it("keeps the label as the badge's own text and hides the icon", () => {
    render(<StatusBadge kind="schedule" status="paused" />);
    const badge = screen.getByText("Paused");
    expect(badge.tagName).toBe("SPAN");
    const svg = badge.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute("aria-hidden", "true");
  });

  it("shows an unknown status as its raw value", () => {
    render(<StatusBadge kind="run" status={"weird" as RunStatus} />);
    expect(screen.getByText("weird")).toBeInTheDocument();
  });
});

describe("Alert", () => {
  it("renders the title and body with the role it was given, once", () => {
    render(
      <Alert tone="error" title="Problem" role="alert">
        Something broke
      </Alert>,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Problem");
    expect(screen.getByRole("alert")).toHaveTextContent("Something broke");
  });

  it("sets no role when none is passed", () => {
    render(<Alert tone="error">Quiet</Alert>);
    expect(screen.getByText("Quiet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("ErrorState", () => {
  it("keeps the message, code, reference and Retry in exactly one alert", () => {
    render(
      <ErrorState error={new ApiError(0, "NETWORK_ERROR", "x", undefined, "c-42")} onRetry={() => {}} />,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Cannot reach the system");
    expect(alert).toHaveTextContent("Code NETWORK_ERROR");
    expect(alert).toHaveTextContent("Reference c-42");
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("EmptyState", () => {
  it("keeps the title and the action in one container", () => {
    render(
      <EmptyState
        icon={InboxIcon}
        title="Nothing here"
        description="Add one."
        action={<Button>Add</Button>}
      />,
    );
    const title = screen.getByText("Nothing here");
    expect(
      within(title.parentElement as HTMLElement).getByRole("button", { name: "Add" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Add one.")).toBeInTheDocument();
  });
});

describe("PageHeader", () => {
  it("renders the title, description, actions and breadcrumb", () => {
    renderRoutes(
      [
        {
          path: "/",
          element: (
            <PageHeader
              title="Create schedule"
              description="Choose what to run."
              actions={<Button>Act</Button>}
              breadcrumb={[{ to: "/schedules", label: "All schedules" }, { label: "New schedule" }]}
            />
          ),
        },
      ],
      "/",
    );
    expect(screen.getByRole("heading", { level: 1, name: "Create schedule" })).toBeInTheDocument();
    expect(screen.getByText("Choose what to run.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Act" })).toBeInTheDocument();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "All schedules" })).toHaveAttribute("href", "/schedules");
    const items = within(crumbs).getAllByRole("listitem");
    const last = items[items.length - 1] as HTMLElement;
    expect(within(last).getByText("New schedule")).toHaveAttribute("aria-current", "page");
  });
});

function ControlledDisclosure({ forceOpen }: { forceOpen?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Disclosure label="More filters" open={open} onOpenChange={setOpen} forceOpen={forceOpen}>
      <p>Panel content</p>
    </Disclosure>
  );
}

describe("Disclosure", () => {
  it("keeps the panel mounted while closed and toggles on click", async () => {
    render(<ControlledDisclosure />);
    const trigger = screen.getByRole("button", { name: /More filters/ });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const panelId = trigger.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId as string) as HTMLElement;
    expect(panel).toHaveAttribute("data-state", "closed");
    expect(within(panel).getByText("Panel content")).toBeInTheDocument();

    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(panel).toHaveAttribute("data-state", "open");

    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("stays open while forced", async () => {
    render(<ControlledDisclosure forceOpen />);
    const trigger = screen.getByRole("button", { name: /More filters/ });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });
});

describe("HelpTip", () => {
  it("opens its text on click and closes on Escape", async () => {
    const user = userEvent.setup();
    render(<HelpTip term="idempotency key">Sending the same key again returns the same schedule.</HelpTip>);
    const button = screen.getByRole("button", { name: "About idempotency key" });

    await user.click(button);
    expect(
      await screen.findByText("Sending the same key again returns the same schedule."),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByText("Sending the same key again returns the same schedule.")).toBeNull();
  });
});

describe("RelativeTime", () => {
  it("shows the relative time and the exact time on focus", async () => {
    const iso = "2027-03-04T09:55:00.000Z";
    render(<RelativeTime iso={iso} now={new Date("2027-03-04T10:00:00Z")} />);
    const time = screen.getByText("5 min ago");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("dateTime", iso);
    expect(time).toHaveAttribute("tabIndex", "0");

    act(() => time.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(formatInstant(iso));
  });
});

describe("Stat", () => {
  it("shows its label and value", () => {
    render(<Stat label="Sent" value={5} />);
    expect(screen.getByText("Sent")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
  });
});
