/**
 * The relative-path grammar of contracts/task-payloads.md §Path grammar. `packages/contracts`
 * implements the same rules; the shared catalogue in apps/api keeps the two in step.
 * Whether the file exists, and symlink escapes, are checked at execution (feature 004).
 */
export const MAX_PATH_LENGTH = 1024;

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** Why `path` is not an acceptable relative path, or `null` when it is. Never echoes the path. */
export function pathProblem(path: string): string | null {
  if (path.length === 0) return "must not be empty";
  if (path.length > MAX_PATH_LENGTH) return `must be at most ${MAX_PATH_LENGTH} characters`;
  if (hasControlCharacter(path)) return "must not contain control characters";
  // A leading separator also covers UNC (`//`, `\\`) and device (`\\?\`) prefixes.
  if (path.startsWith("/") || path.startsWith("\\")) return "must be a relative path";
  if (/^[A-Za-z]:/.test(path)) return "must not start with a drive prefix";
  const segments = path.split(/[/\\]/);
  if (segments.includes("..")) return "must not contain '..' segments";
  if (segments.some((segment) => segment === "" || segment === ".")) {
    return "must not contain empty or '.' segments";
  }
  return null;
}

export function isValidRelativePath(path: string): boolean {
  return pathProblem(path) === null;
}
