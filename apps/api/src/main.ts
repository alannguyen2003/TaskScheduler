// Composition root entry point. The only api module (with check-config.ts) that reads process.env.
import "reflect-metadata";
import { readFileSync } from "node:fs";
import { apiSchema } from "@sta/infrastructure/config";
import { apiDirectories, loadConfigOrExit } from "./config/load-or-exit.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

// Exits 78 on invalid configuration (US4). Validation runs before Nest and the app modules are
// even loaded, so failing fast stays fast.
const config = loadConfigOrExit("api", apiSchema, process.env, apiDirectories);

const { startApi } = await import("./start-api.js");
await startApi(config, version);
