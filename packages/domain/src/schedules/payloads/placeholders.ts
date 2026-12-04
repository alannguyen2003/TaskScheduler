import type { JsonValue } from "../../shared/canonical-json.js";

/** `{{key}}` with no inner whitespace; the key grammar of a form field (task-payloads.md). */
export const PLACEHOLDER_PATTERN = /\{\{([A-Za-z_][A-Za-z0-9_]{0,63})\}\}/g;

/** The distinct placeholder names in every string value of `value`, in order of first use. */
export function placeholdersIn(value: JsonValue): string[] {
  const found = new Set<string>();
  const visit = (node: JsonValue): void => {
    if (typeof node === "string") {
      for (const match of node.matchAll(PLACEHOLDER_PATTERN)) {
        if (match[1] !== undefined) found.add(match[1]);
      }
    } else if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (node !== null && typeof node === "object") {
      Object.values(node).forEach(visit);
    }
  };
  visit(value);
  return [...found];
}
