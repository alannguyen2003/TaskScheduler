// T055 (analysis M4) — in-flight requests finish during shutdown; new connections are refused.
import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import { Controller, Get } from "@nestjs/common";
import { InMemoryLogger } from "@sta/application/testing";
import { SystemClock } from "@sta/infrastructure";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installApiShutdown } from "../src/lifecycle/install-api-shutdown.js";
import { createTestApp, type TestApp } from "./support/create-test-app.js";

/** Test-only route, registered only in this file. */
@Controller("api/__test__")
class SlowController {
  @Get("slow")
  async slow() {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { ok: true };
  }
}

let testApp: TestApp | undefined;
afterEach(async () => {
  await testApp?.close().catch(() => undefined);
  testApp = undefined;
});

describe("graceful shutdown of the api (FR-031)", () => {
  it("lets an in-flight request finish, refuses new connections, and exits 0", async () => {
    testApp = await createTestApp({ controllers: [SlowController] });
    const server = await testApp.app.listen(0, "127.0.0.1");
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    const logger = new InMemoryLogger();
    const exit = vi.fn<(code: number) => void>();
    const { shutdown } = installApiShutdown(testApp.app, {
      logger,
      clock: new SystemClock(),
      graceMs: 5000,
      exit,
      processLike: new EventEmitter(),
    });

    const inFlight = fetch(`${base}/api/__test__/slow`);
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the request reach the handler
    const stopping = shutdown("SIGTERM");

    const response = await inFlight;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });

    await stopping;
    await expect(fetch(`${base}/health`)).rejects.toThrow();
    expect(logger.byEvent("app.shutdown_completed")[0]?.fields).toMatchObject({ forced: false });
    expect(exit).toHaveBeenCalledWith(0);
  });
});
