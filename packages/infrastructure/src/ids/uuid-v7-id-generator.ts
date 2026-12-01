import type { IdGenerator } from "@sta/application";
import { v7 } from "uuid";

/** Time-ordered UUID v7 ids (docs/api-contract.md: "IDs: UUID v7 strings"). */
export class UuidV7IdGenerator implements IdGenerator {
  next(): string {
    return v7();
  }
}
