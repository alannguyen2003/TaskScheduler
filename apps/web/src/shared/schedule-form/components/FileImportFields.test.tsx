// 005 T059 — FR-032, research R8: uploads on select, paths, and the in-flight block.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callsTo, routeFetch } from "@/test/fetch-routes";
import { envelope, jsonResponse } from "@/test/render";
import { renderScheduleForm, validEmailValues } from "@/test/schedule-form-harness";
import { switchType } from "../form-values";
import { FileImportFields } from "./FileImportFields";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const stored = (n: number, name: string, sizeBytes: number) => ({
  fileRef: `upl_${String(n).repeat(32)}`,
  originalName: name,
  sizeBytes,
  mimeType: "text/csv",
});

const fileImport = () => switchType(validEmailValues(), "FILE_IMPORT");
const files = () => [new File(["id\n1"], "a.csv"), new File(["id\n2"], "b.csv")];

function selectFiles(selection: File[]) {
  fireEvent.change(screen.getByLabelText("Upload files"), { target: { files: selection } });
}

describe("FileImportFields", () => {
  it("uploads a selection once and lists both files with their sizes", async () => {
    routeFetch(fetchMock, [
      {
        method: "POST",
        path: /^\/api\/files$/,
        handle: () => jsonResponse(201, { files: [stored(1, "a.csv", 1234), stored(2, "b.csv", 5)] }),
      },
    ]);
    renderScheduleForm(<FileImportFields />, { values: fileImport() });

    selectFiles(files());

    const list = await screen.findByRole("list", { name: "Files" });
    expect(within(list).getByText("a.csv")).toBeInTheDocument();
    expect(within(list).getByText("1 234 bytes")).toBeInTheDocument();
    expect(within(list).getByText("b.csv")).toBeInTheDocument();
    expect(callsTo(fetchMock, "POST", /^\/api\/files$/)).toHaveLength(1);
  });

  it("shows the reason for a refused upload and adds none of the files", async () => {
    routeFetch(fetchMock, [
      {
        method: "POST",
        path: /^\/api\/files$/,
        handle: () => envelope(415, "UNSUPPORTED_FILE_TYPE", "unsupported"),
      },
    ]);
    renderScheduleForm(<FileImportFields />, { values: fileImport() });

    selectFiles(files());

    expect(await screen.findByRole("alert")).toHaveTextContent("This file type is not accepted");
    expect(screen.queryByRole("list", { name: "Files" })).not.toBeInTheDocument();
  });

  it("adds a relative path row, which makes the form valid", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderScheduleForm(<FileImportFields />, { values: fileImport() });

    await user.type(screen.getByLabelText("Relative path"), "data/customers.csv");
    await user.click(screen.getByRole("button", { name: "Add path" }));

    expect(
      within(screen.getByRole("list", { name: "Files" })).getByText("data/customers.csv"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0]?.[0].payload.files).toEqual([{ kind: "path", path: "data/customers.csv" }]);
  });

  it("blocks submission while an upload is in flight", async () => {
    let finish!: (response: Response) => void;
    routeFetch(fetchMock, [
      {
        method: "POST",
        path: /^\/api\/files$/,
        handle: () => new Promise<Response>((resolve) => (finish = resolve)),
      },
    ]);
    const user = userEvent.setup();
    const { onSubmit } = renderScheduleForm(<FileImportFields />, { values: fileImport() });

    selectFiles(files());
    expect(await screen.findByText("Uploading…")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText("Wait for the upload to finish")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    finish(jsonResponse(201, { files: [stored(1, "a.csv", 4)] }));
    expect(await screen.findByText("a.csv")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  });

  it("removes a file from the list", async () => {
    routeFetch(fetchMock, [
      {
        method: "POST",
        path: /^\/api\/files$/,
        handle: () => jsonResponse(201, { files: [stored(1, "a.csv", 4), stored(2, "b.csv", 5)] }),
      },
    ]);
    const user = userEvent.setup();
    renderScheduleForm(<FileImportFields />, { values: fileImport() });

    selectFiles(files());
    await user.click(await screen.findByRole("button", { name: "Remove a.csv" }));

    const list = screen.getByRole("list", { name: "Files" });
    expect(within(list).queryByText("a.csv")).not.toBeInTheDocument();
    expect(within(list).getByText("b.csv")).toBeInTheDocument();
  });
});
