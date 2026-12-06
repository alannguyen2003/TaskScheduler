// 005 T057 — Clarifications Q4: data inputs generated from the template rows.
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderScheduleForm, validEmailValues } from "@/test/schedule-form-harness";
import { switchType } from "../form-values";
import { FormFillFields } from "./FormFillFields";

const formFill = () => switchType(validEmailValues(), "FORM_FILL");

async function addRow(user: ReturnType<typeof userEvent.setup>, n: number, key: string) {
  await user.click(screen.getByRole("button", { name: "Add field" }));
  await user.type(screen.getByLabelText(`Key of field ${n}`), key);
}

describe("FormFillFields", () => {
  it("opens prefilled with a working example", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderScheduleForm(<FormFillFields />, { values: formFill() });

    expect(screen.getByLabelText("customer")).toHaveValue("Ada Lovelace");
    expect(screen.getByRole("checkbox", { name: "vip" })).toBeInTheDocument();
    expect((screen.getByLabelText("Output shape (JSON)") as HTMLTextAreaElement).value).toContain(
      "{{customer}}",
    );

    await user.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  });

  it("adds a required number row with a labelled number input; empty is an error", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderScheduleForm(<FormFillFields />, { values: formFill() });

    await addRow(user, 3, "amount");
    await user.selectOptions(screen.getByLabelText("Type of field 3"), "number");
    await user.click(screen.getByRole("checkbox", { name: "Field 3 required" }));

    const amount = screen.getByLabelText("amount");
    expect(amount).toHaveAttribute("type", "number");

    await user.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(amount).toHaveAttribute("aria-invalid", "true"));
    expect(amount).toHaveAccessibleDescription(/Required/);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the value on rename and clears it on a retype it no longer fits", async () => {
    const user = userEvent.setup();
    renderScheduleForm(<FormFillFields />, { values: formFill() });

    await addRow(user, 3, "amount");
    await user.selectOptions(screen.getByLabelText("Type of field 3"), "number");
    await user.type(screen.getByLabelText("amount"), "42");

    const key = screen.getByLabelText("Key of field 3");
    await user.clear(key);
    await user.type(key, "total");
    expect(screen.queryByLabelText("amount")).not.toBeInTheDocument();
    expect(screen.getByLabelText("total")).toHaveValue(42);

    await user.selectOptions(screen.getByLabelText("Type of field 3"), "boolean");
    expect(screen.getByRole("checkbox", { name: "total" })).not.toBeChecked();

    await user.selectOptions(screen.getByLabelText("Type of field 3"), "string");
    expect(screen.getByLabelText("total")).toHaveValue("");
  });

  it("shows an error on a row with a repeated or empty key, with no data input", async () => {
    const user = userEvent.setup();
    renderScheduleForm(<FormFillFields />, { values: formFill() });

    await user.click(screen.getByRole("button", { name: "Add field" }));
    expect(screen.getByText("Enter a key")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Key of field 3"), "customer");
    expect(screen.getByText("This key is already used")).toBeInTheDocument();
    expect(screen.getAllByLabelText("customer")).toHaveLength(1);
  });

  it("removes a row's data input with the row", async () => {
    const user = userEvent.setup();
    renderScheduleForm(<FormFillFields />, { values: formFill() });

    await user.click(screen.getByRole("button", { name: "Remove field 2" }));

    expect(screen.queryByRole("checkbox", { name: "vip" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Key of field 2")).not.toBeInTheDocument();
  });

  it("reorders rows", async () => {
    const user = userEvent.setup();
    renderScheduleForm(<FormFillFields />, { values: formFill() });

    await user.click(screen.getByRole("button", { name: "Move field 2 up" }));

    expect(screen.getByLabelText("Key of field 1")).toHaveValue("vip");
    expect(screen.getByLabelText("Key of field 2")).toHaveValue("customer");
  });

  it("refuses output-shape text that is not JSON", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderScheduleForm(<FormFillFields />, { values: formFill() });

    const output = screen.getByLabelText("Output shape (JSON)");
    await user.clear(output);
    await user.type(output, "{{ nope");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText("The output shape is not valid JSON")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
