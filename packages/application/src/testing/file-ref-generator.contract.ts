import { isFileRef } from "@sta/domain";
import type { FileRefGenerator } from "../ports/file-ref-generator.js";
import type { TestApi } from "./test-api.js";

export interface FileRefGeneratorHarness {
  readonly make: () => FileRefGenerator;
}

/** specs/004-task-handlers/contracts/ports.md#filerefgenerator. */
export function describeFileRefGeneratorContract(
  t: TestApi,
  label: string,
  harness: FileRefGeneratorHarness,
): void {
  t.describe(`FileRefGenerator contract: ${label}`, () => {
    t.it("every reference matches FileRef, and 10 000 calls give 10 000 distinct references", () => {
      const generator = harness.make();
      const refs = Array.from({ length: 10_000 }, () => generator.next());

      t.expect(refs.filter((ref) => !isFileRef(ref))).toEqual([]);
      t.expect(new Set(refs).size).toBe(10_000);
    });
  });
}
