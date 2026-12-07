// 006 T008 — Field's help button sits beside the label, never inside it (research R7, I-8).
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderScheduleForm } from "@/test/schedule-form-harness";
import { Input } from "@/shared/ui/input";
import { Field } from "./field";

function SourceField() {
  return (
    <Field
      name="source"
      label="Source"
      hint="Who asked"
      help={{ term: "source", text: "Which system asked." }}
    >
      {(control) => <Input {...control} />}
    </Field>
  );
}

describe("Field help", () => {
  it("keeps the label for the input and puts the help button outside it", () => {
    renderScheduleForm(<SourceField />);

    const input = screen.getByLabelText("Source");
    expect(input.tagName).toBe("INPUT");
    const help = screen.getByRole("button", { name: "About source" });
    expect(help.closest("label")).toBeNull();
    expect(screen.getByText("Who asked")).toBeInTheDocument();
  });
});
