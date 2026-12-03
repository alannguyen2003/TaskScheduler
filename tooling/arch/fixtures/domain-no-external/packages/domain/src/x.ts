import { z } from "zod";
import { readFileSync } from "node:fs";
// Resolvable (to node_modules/.pnpm/…/vitest/dist/…): only test files may import the test runner.
import { expect } from "vitest";

export const x = [z, readFileSync, expect];
