-- Migration 0001_schedules (feature 002, research R13; specs/002-schedule-api/data-model.md §3).
-- Generated with `prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`
-- (0000_baseline is empty), then the CHECK constraints at the end were added by hand before the
-- first apply. Never edit this file once applied (CLAUDE.md guardrails): ship a new migration.

-- CreateEnum
CREATE TYPE "task_type" AS ENUM ('FILE_READ', 'FILE_IMPORT', 'FORM_FILL', 'EMAIL');

-- CreateEnum
CREATE TYPE "schedule_status" AS ENUM ('active', 'paused', 'cancelled', 'completed');

-- CreateEnum
CREATE TYPE "run_status" AS ENUM ('pending', 'running', 'retrying', 'success', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "cancel_reason" AS ENUM ('USER_CANCELLED', 'PAUSED', 'OVERLAP_SKIPPED', 'MISFIRE_SKIPPED');

-- CreateEnum
CREATE TYPE "attempt_outcome" AS ENUM ('running', 'success', 'failed', 'timeout', 'stalled');

-- CreateTable
CREATE TABLE "schedules" (
    "id" UUID NOT NULL,
    "type" "task_type" NOT NULL,
    "payload" JSONB NOT NULL,
    "schedule_at" TIMESTAMPTZ(3),
    "cron_expr" TEXT,
    "timezone" TEXT,
    "status" "schedule_status" NOT NULL,
    "max_attempts" INTEGER NOT NULL,
    "timeout_ms" INTEGER NOT NULL,
    "idempotency_key" TEXT,
    "request_fingerprint" CHAR(64),
    "source" TEXT,
    "origin_correlation_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_runs" (
    "id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(3),
    "status" "run_status" NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "result" JSONB,
    "last_error" JSONB,
    "cancel_reason" "cancel_reason",
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "task_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run_attempts" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "lag_ms" INTEGER,
    "outcome" "attempt_outcome" NOT NULL,
    "error_code" TEXT,
    "error_message" TEXT,

    CONSTRAINT "run_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "schedules_idempotency_key_key" ON "schedules"("idempotency_key");

-- CreateIndex
CREATE INDEX "schedules_created_at_id_idx" ON "schedules"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "schedules_status_idx" ON "schedules"("status");

-- CreateIndex
CREATE INDEX "schedules_type_idx" ON "schedules"("type");

-- CreateIndex
CREATE INDEX "schedules_source_idx" ON "schedules"("source");

-- CreateIndex
CREATE INDEX "task_runs_schedule_id_status_next_attempt_at_idx" ON "task_runs"("schedule_id", "status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "task_runs_schedule_id_scheduled_at_id_idx" ON "task_runs"("schedule_id", "scheduled_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "task_runs_status_next_attempt_at_idx" ON "task_runs"("status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "task_runs_schedule_id_scheduled_at_key" ON "task_runs"("schedule_id", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "run_attempts_run_id_attempt_no_key" ON "run_attempts"("run_id", "attempt_no");

-- AddForeignKey
ALTER TABLE "task_runs" ADD CONSTRAINT "task_runs_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_attempts" ADD CONSTRAINT "run_attempts_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "task_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Hand-added CHECK constraints (Prisma cannot model them; data-model §3).
-- ---------------------------------------------------------------------------------------------

-- Exactly one timing: a one-off time or a cron expression (FR-001).
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_timing_exclusive_check"
    CHECK (("schedule_at" IS NULL) <> ("cron_expr" IS NULL));

-- A timezone goes with a cron expression, and only with one (FR-003).
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_timezone_with_cron_check"
    CHECK (("cron_expr" IS NULL) = ("timezone" IS NULL));

-- An idempotency key is always stored with its request fingerprint (FR-018).
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_key_with_fingerprint_check"
    CHECK (("idempotency_key" IS NULL) = ("request_fingerprint" IS NULL));

-- Stored execution settings are always valid overrides (FR-004).
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_max_attempts_check"
    CHECK ("max_attempts" BETWEEN 1 AND 10);

ALTER TABLE "schedules" ADD CONSTRAINT "schedules_timeout_ms_check"
    CHECK ("timeout_ms" BETWEEN 1000 AND 300000);

-- A cancel reason is present if and only if the run is cancelled.
ALTER TABLE "task_runs" ADD CONSTRAINT "task_runs_cancel_reason_check"
    CHECK (("status" = 'cancelled') = ("cancel_reason" IS NOT NULL));
