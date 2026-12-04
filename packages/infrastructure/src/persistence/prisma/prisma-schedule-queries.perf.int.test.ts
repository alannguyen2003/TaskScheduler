// 002 T057 — SC-005 at query level: with 10,000 schedules (runs in mixed states), any filtered and
// sorted page of 100 is answered in under 1 s. The measured times are printed.
import type { ScheduleFilter, ScheduleSort } from "@sta/application";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaScheduleQueries } from "./prisma-schedule-queries.js";
import { startTestDatabase, type TestDatabase } from "./test-database.js";

/**
 * 10,000 schedules: 4 types, statuses active/active/paused/cancelled, 4 sources plus none; each
 * with one pending run, and every third with a finished past run and one attempt.
 */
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
  `INSERT INTO run_attempts (id, run_id, attempt_no, correlation_id, due_at, started_at, finished_at,
     lag_ms, outcome)
   SELECT (lpad(to_hex(g), 8, '0') || '-0000-7000-8000-00000000000d')::uuid, (lpad(to_hex(g), 8, '0') || '-0000-7000-8000-00000000000c')::uuid, 1, 'seed',
     timestamptz '2026-06-01T00:00:00Z' + g * interval '1 minute',
     timestamptz '2026-06-01T00:00:01Z' + g * interval '1 minute',
     timestamptz '2026-06-01T00:00:05Z' + g * interval '1 minute',
     1000, (ARRAY['success','failed'])[1 + g % 2]::attempt_outcome
   FROM generate_series(3, 10000, 3) AS g`,
  "ANALYZE",
];

const PERF_CASES: readonly { name: string; filter: ScheduleFilter; sort: ScheduleSort; page: number }[] = [
  { name: "no filter, newest first", filter: {}, sort: "-createdAt", page: 1 },
  { name: "no filter, deep page", filter: {}, sort: "-createdAt", page: 50 },
  { name: "no filter, by next run", filter: {}, sort: "nextRunAt", page: 1 },
  { name: "no filter, by next run descending, deep page", filter: {}, sort: "-nextRunAt", page: 40 },
  { name: "last run failed, by next run", filter: { lastRunStatus: "failed" }, sort: "nextRunAt", page: 1 },
  {
    name: "status + type + source, by next run",
    filter: { status: "active", type: "EMAIL", source: "hr" },
    sort: "-nextRunAt",
    page: 1,
  },
  {
    name: "every filter at once",
    filter: { status: "active", type: "FORM_FILL", source: "wms", lastRunStatus: "success" },
    sort: "createdAt",
    page: 1,
  },
];

const BUDGET_MS = 1000;
let db: TestDatabase;
let queries: PrismaScheduleQueries;

beforeAll(async () => {
  db = await startTestDatabase();
  for (const statement of SEED_10K_SQL) await db.prisma.$executeRawUnsafe(statement);
  queries = new PrismaScheduleQueries(db.prisma);
  await queries.list({}, "-createdAt", { page: 1, pageSize: 1 }); // warm the pool
});

afterAll(async () => {
  await db?.stop();
});

describe("PrismaScheduleQueries with 10,000 schedules (SC-005)", () => {
  it("seeded the expected volume", async () => {
    expect(await db.prisma.schedule.count()).toBe(10_000);
  });

  it.each(PERF_CASES)("answers a page of 100 in under 1 s: $name", async ({ name, filter, sort, page }) => {
    const started = performance.now();
    const result = await queries.list(filter, sort, { page, pageSize: 100 });
    const elapsed = performance.now() - started;

    console.log(
      `[SC-005 query] ${name}: ${elapsed.toFixed(1)} ms (${result.items.length} items of ${result.total})`,
    );
    expect(result.items.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});
