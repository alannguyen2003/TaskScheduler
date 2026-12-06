/**
 * An upload reference (FR-016, research R12): `upl_` followed by 32 lowercase hex characters,
 * 128 random bits. It is also the stored file's name, so it never holds a separator or `..`.
 * The contracts package checks the same pattern (`FILE_REF_PATTERN`).
 */
export const FILE_REF_PATTERN = /^upl_[0-9a-f]{32}$/;

export function isFileRef(value: unknown): value is string {
  return typeof value === "string" && FILE_REF_PATTERN.test(value);
}
