-- Migration 0002_execution (feature 003; specs/003-scheduler-engine/data-model.md §3).
-- Generated with `prisma migrate diff --from-schema <0001 schema> --to-schema prisma/schema.prisma
-- --script`, then the CHECK constraints and partial unique indexes at the end were added by hand
-- before the first apply. Never edit this file once applied (CLAUDE.md guardrails): ship a new migration.

-- CreateTable
CREATE TABLE "scheduler_jobs" (
    "id" UUID NOT NULL,
    "run_id" TEXT NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "locked_by" TEXT,
    "locked_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "scheduler_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scheduler_jobs_due_at_idx" ON "scheduler_jobs"("due_at");

-- CreateIndex
CREATE UNIQUE INDEX "scheduler_jobs_run_id_attempt_no_key" ON "scheduler_jobs"("run_id", "attempt_no");

-- ---------------------------------------------------------------------------------------------
-- Hand-added constraints (Prisma cannot model them; data-model §3.1, §3.2).
-- ---------------------------------------------------------------------------------------------

-- Attempt numbers start at 1.
ALTER TABLE "scheduler_jobs" ADD CONSTRAINT "scheduler_jobs_attempt_no_check"
    CHECK ("attempt_no" >= 1);

-- A lease has both an owner and an end, or neither.
ALTER TABLE "scheduler_jobs" ADD CONSTRAINT "scheduler_jobs_lock_pair_check"
    CHECK (("locked_by" IS NULL) = ("locked_until" IS NULL));

-- At most one run of a schedule executes at a time (FR-009, invariant I1).
CREATE UNIQUE INDEX "task_runs_one_running_per_schedule" ON "task_runs" ("schedule_id")
    WHERE "status" = 'running';

-- At most one pending run per schedule: cron materialisation never doubles up (FR-024).
CREATE UNIQUE INDEX "task_runs_one_pending_per_schedule" ON "task_runs" ("schedule_id")
    WHERE "status" = 'pending';
