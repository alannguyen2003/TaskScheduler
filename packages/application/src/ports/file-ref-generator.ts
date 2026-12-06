/** New upload references: `upl_` + 32 lowercase hex characters, 128 random bits (FR-016, R12). */
export interface FileRefGenerator {
  next(): string;
}

export const FILE_REF_GENERATOR = Symbol("FILE_REF_GENERATOR");
