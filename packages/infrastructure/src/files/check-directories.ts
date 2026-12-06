import { accessSync, constants, statSync } from "node:fs";
import type { ConfigIssue } from "../config/load-config.js";

/** A directory a service needs at startup, named by the variable that configures it. */
export interface DirectoryEntry {
  readonly variable: string;
  readonly path: string;
  /** The service writes into it (the api's upload area). */
  readonly writable?: boolean;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isWritable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks the file areas after the configuration is loaded (research R13), so a missing or
 * read-only directory fails startup with exit 78 instead of failing every run. Returns one issue
 * per failing variable, with a fixed reason that never echoes the path (FR-013).
 */
export function checkDirectories(entries: readonly DirectoryEntry[]): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  for (const { variable, path, writable = false } of entries) {
    if (!isDirectory(path)) issues.push({ variable, reason: "directory does not exist" });
    else if (writable && !isWritable(path)) issues.push({ variable, reason: "directory is not writable" });
  }
  return issues;
}
