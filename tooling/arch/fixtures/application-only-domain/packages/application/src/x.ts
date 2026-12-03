import { x as y } from "../../infrastructure/src/x.js";
// Type-only imports are dependencies too (tsPreCompilationDeps).
import type { Port } from "../../infrastructure/src/port.js";

export const x: Port = { y };
