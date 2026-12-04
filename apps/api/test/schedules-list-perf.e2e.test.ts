// 002 T057 — SC-005 as the operator gets it: GET /api/schedules over HTTP with 10,000 stored
// schedules answers any filtered and sorted page of 100 in under 1 s. The measured times are printed.
// (The same seed and cases at query level: packages/infrastructure/…/prisma-schedule-queries.perf.int.test.ts.)
import { ScheduleSummaryPageSchema } from "@sta/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const SEED_10K_SQL = [
  `INSERT INTO schedules (id, type, payload, schedule_at, status, max_attempts, timeout_ms, source,
     origin_correlation_id, version, created_at, updated_at)
   SELECT (lpad(to_hex(g), 8, '0') || '-0000-7000-8000-00000000000a')::uuid,
     (ARRAY['FILE_READ','FILE_IMPORT','FORM_FILL','EMAIL'])[1 + g % 4]::task_type,
     '{}'::jsonb,
     timestamptz '2027-01-01T00:00:00Z' + g * interval '1 hour',
     (ARRAY['active','active','paused','cancelled'])[1 + (g / 4) % 4]::schedule_status,
     3, 15000,
     CASE g % 5 WHEN 0 THEN NULL ELSE (ARRAY['erp','crm','wms','hr'])[1 + g % 4] END,
     'seed', 0,
     timestamptz '2026-01-01T00:00:00Z' + g * interval '1 minute',
     timestamptz '2026-01-01T00:00:00Z' + g * interval '1 minute'
   FROM generate_series(1, 10000) AS g`,
  `INSERT INTO task_runs (id, schedule_id, scheduled_at, next_attempt_at, status, attempt_count, version,
     created_at, updated_at)
   SELECT (lpad(to_hex(g), 8, '0') || '-0000-7000-8000-00000000000b')::uuid, (lpad(to_hex(g), 8, '0') || '-0000-7000-8000-00000000000a')::uuid,
     timestamptz '2027-01-01T00:00:00Z' + g * interval '1 hour',
     timestamptz '2027-01-01T00:00:00Z' + g * interval '1 hour',
     'pending', 0, 0, now(), now()
   FROM generate_series(1, 10000) AS g`,
  `INSERT INTO task_runs (id, schedule_id, scheduled_at, next_attempt_at, status, attempt_count, version,
     created_at, updated_at)
   SELECT (lpad(to_hex(g), 8, '0') || '-0000-7000-8000-00000000000c')::uuid, (lpad(to_hex(g), 8, '0') || '-0000-7000-8000-00000000000a')::uuid,
     timestamptz '2026-06-01T00:00:00Z' + g * interval '1 minute', NULL,
     (ARRAY['success','failed'])[1 + g % 2]::run_status, 1, 2, now(), now()
   FROM generate_series(3, 10000, 3) AS g`,
  "ANALYZE",
];

const CASES: readonly { name: string; query: Record<string, string | number> }[] = [
  { name: "no filter, newest first", query: {} },
  { name: "no filter, deep page", query: { page: 50 } },
  { name: "by next run", query: { sort: "nextRunAt" } },
  { name: "by next run descending, deep page", query: { sort: "-nextRunAt", page: 40 } },
  { name: "last run failed, by next run", query: { lastRunStatus: "failed", sort: "nextRunAt" } },
  {
    name: "status + type + source",
    query: { status: "active", type: "EMAIL", source: "hr", sort: "-nextRunAt" },
  },
];

const BUDGET_MS = 1000;
let db: E2eDatabase;
let testApp: TestApp;

beforeAll(async () => {
  db = await startE2eDatabase();
  for (const statement of SEED_10K_SQL) await db.prisma.$executeRawUnsafe(statement);
  testApp = await createTestApp({ config: { databaseUrl: db.databaseUrl, logLevel: "warn" } });
  await testApp.http.get("/api/schedules").query({ pageSize: 1 }); // warm the pool
});

afterAll(async () => {
  await testApp?.close();
  await db?.stop();
});

describe("GET /api/schedules with 10,000 schedules (SC-005)", () => {
  it.each(CASES)("answers a page of 100 in under 1 s: $name", async ({ name, query }) => {
    const started = performance.now();
    const res = await testApp.http.get("/api/schedules").query({ ...query, pageSize: 100 });
    const elapsed = performance.now() - started;

    expect(res.status).toBe(200);
    const page = ScheduleSummaryPageSchema.parse(res.body);
    console.log(
      `[SC-005 http] ${name}: ${elapsed.toFixed(1)} ms (${page.items.length} items of ${page.total})`,
    );
    expect(page.items.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});
