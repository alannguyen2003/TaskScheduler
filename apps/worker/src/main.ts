// Composition root entry point. The only worker module (with healthcheck.ts) that reads process.env.
import "reflect-metadata";
import { readFileSync } from "node:fs";
import { loadConfig, workerSchema } from "@sta/infrastructure";
import { createWorkerContext, startWorker } from "./bootstrap.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

const config = loadConfig(workerSchema, process.env);
const app = await createWorkerContext(config);
await startWorker(app, config, { version });
