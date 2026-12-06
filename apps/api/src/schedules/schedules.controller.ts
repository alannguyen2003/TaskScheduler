import { Body, Controller, Get, Headers, Inject, Param, Patch, Post, Query, Res } from "@nestjs/common";
import { ApiBody, ApiHeader, ApiParam, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  CancelSchedule,
  CreateSchedule,
  GetSchedule,
  ListRuns,
  ListSchedules,
  PauseSchedule,
  PushSchedule,
  ResumeSchedule,
  type SubmitResult,
} from "@sta/application";
import {
  IDEMPOTENT_REPLAYED_HEADER,
  ListRunsQuerySchema,
  ListSchedulesQuerySchema,
  RunStatus,
  ScheduleIdParamSchema,
  ScheduleSort,
  ScheduleStatus,
  TaskType,
  type ListRunsQuery,
  type ListSchedulesQuery,
  type RunViewPage,
  type ScheduleDetail,
  type ScheduleIdParam,
  type ScheduleSummary,
  type ScheduleSummaryPage,
} from "@sta/contracts";
import type { Response } from "express";
import { API_PREFIX } from "../http/api-prefix.js";
import { RUN_ERROR_CATALOGUE_DESCRIPTION, schemaRef } from "../http/openapi-schemas.js";
import { ZodValidationPipe } from "../http/zod-validation.pipe.js";
import { presentDetail, presentPage, presentRunView, presentSummary } from "./presenters.js";
import { ScheduleRequestParser } from "./schedule-request.parser.js";

const replayHeaders = {
  "Idempotent-Replayed": {
    description: "'true' for a replay of an earlier request, else 'false'.",
    schema: { type: "string" as const, enum: ["true", "false"] },
  },
};

const requestErrors = {
  400: "VALIDATION_ERROR, UNSUPPORTED_TASK_TYPE, INVALID_CRON_EXPRESSION or SCHEDULE_IN_PAST (one code per response).",
  409: "IDEMPOTENCY_KEY_CONFLICT: the key is bound to a different request.",
  413: "PAYLOAD_TOO_LARGE.",
} as const;

const lifecycleConflict =
  "INVALID_STATE_TRANSITION: the action is not allowed from the current status (details name both); nothing changed.";

/**
 * The Schedule API (research R9). Controllers only parse with contracts schemas, call one use case
 * and present the result (Constitution II).
 */
@ApiTags("schedules")
@Controller(`${API_PREFIX}/schedules`)
export class SchedulesController {
  constructor(
    @Inject(ScheduleRequestParser) private readonly parser: ScheduleRequestParser,
    @Inject(CreateSchedule) private readonly createSchedule: CreateSchedule,
    @Inject(PushSchedule) private readonly pushSchedule: PushSchedule,
    @Inject(ListSchedules) private readonly listSchedules: ListSchedules,
    @Inject(GetSchedule) private readonly getSchedule: GetSchedule,
    @Inject(ListRuns) private readonly listRuns: ListRuns,
    @Inject(PauseSchedule) private readonly pauseSchedule: PauseSchedule,
    @Inject(ResumeSchedule) private readonly resumeSchedule: ResumeSchedule,
    @Inject(CancelSchedule) private readonly cancelSchedule: CancelSchedule,
  ) {}

  /** Declared before any `:id` route (research R9). */
  @Post("push")
  @ApiBody({ schema: schemaRef("PushScheduleRequest") })
  @ApiResponse({
    status: 202,
    description: "Accepted: the work is planned, not done.",
    schema: schemaRef("ScheduleSummary"),
    headers: replayHeaders,
  })
  @ApiResponse({
    status: 200,
    description: "Replay: the existing schedule in its current state; nothing new was created.",
    schema: schemaRef("ScheduleSummary"),
    headers: replayHeaders,
  })
  @ApiResponse({ status: 400, description: requestErrors[400], schema: schemaRef("ErrorEnvelope") })
  @ApiResponse({ status: 409, description: requestErrors[409], schema: schemaRef("ErrorEnvelope") })
  @ApiResponse({ status: 413, description: requestErrors[413], schema: schemaRef("ErrorEnvelope") })
  async push(@Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ScheduleSummary> {
    const request = this.parser.body(body);
    const envelope = this.parser.pushEnvelope(request);
    const result = await this.pushSchedule.execute({
      ...envelope,
      parseDraft: () => this.parser.pushDraft(request),
    });
    return this.answer(res, result, 202);
  }

  @Post()
  @ApiBody({ schema: schemaRef("CreateScheduleRequest") })
  @ApiHeader({
    name: "Idempotency-Key",
    required: false,
    description: "Optional. Repeats with the same key and content are replays.",
  })
  @ApiResponse({
    status: 201,
    description: "Created; the first run is pending and handed to the scheduler.",
    schema: schemaRef("ScheduleSummary"),
    headers: replayHeaders,
  })
  @ApiResponse({
    status: 200,
    description: "Replay of an earlier request with the same key and content.",
    schema: schemaRef("ScheduleSummary"),
    headers: replayHeaders,
  })
  @ApiResponse({ status: 400, description: requestErrors[400], schema: schemaRef("ErrorEnvelope") })
  @ApiResponse({ status: 409, description: requestErrors[409], schema: schemaRef("ErrorEnvelope") })
  @ApiResponse({ status: 413, description: requestErrors[413], schema: schemaRef("ErrorEnvelope") })
  async create(
    @Body() body: unknown,
    @Headers("idempotency-key") idempotencyKeyHeader: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ScheduleSummary> {
    const request = this.parser.body(body);
    const idempotencyKey = this.parser.idempotencyKeyHeader(idempotencyKeyHeader);
    const result = await this.createSchedule.execute({
      idempotencyKey,
      rawRequest: request,
      parseDraft: () => this.parser.createDraft(request),
    });
    return this.answer(res, result, 201);
  }

  @Get()
  @ApiQuery({ name: "status", required: false, enum: ScheduleStatus.options })
  @ApiQuery({ name: "type", required: false, enum: TaskType.options })
  @ApiQuery({ name: "source", required: false, type: String })
  @ApiQuery({ name: "lastRunStatus", required: false, enum: RunStatus.options })
  @ApiQuery({
    name: "sort",
    required: false,
    enum: ScheduleSort.options,
    description: "Default -createdAt. A leading '-' is descending; no next run sorts last.",
  })
  @ApiQuery({ name: "page", required: false, type: Number, description: "1 or more; default 1." })
  @ApiQuery({ name: "pageSize", required: false, type: Number, description: "1–100; default 20." })
  @ApiResponse({
    status: 200,
    description: "One page with the total.",
    schema: schemaRef("ScheduleSummaryPage"),
  })
  @ApiResponse({
    status: 400,
    description: "VALIDATION_ERROR (unknown parameter or value).",
    schema: schemaRef("ErrorEnvelope"),
  })
  async list(
    @Query(new ZodValidationPipe(ListSchedulesQuerySchema)) query: ListSchedulesQuery,
  ): Promise<ScheduleSummaryPage> {
    const page = await this.listSchedules.execute({
      filter: {
        status: query.status,
        type: query.type,
        source: query.source,
        lastRunStatus: query.lastRunStatus,
      },
      sort: query.sort,
      page: { page: query.page, pageSize: query.pageSize },
    });
    return presentPage(page, presentSummary);
  }

  @Get(":id")
  @ApiParam({ name: "id", format: "uuid" })
  @ApiResponse({
    status: 200,
    description: "Detail with payload and the 5 latest runs.",
    schema: schemaRef("ScheduleDetail"),
  })
  @ApiResponse({
    status: 400,
    description: "VALIDATION_ERROR (malformed id).",
    schema: schemaRef("ErrorEnvelope"),
  })
  @ApiResponse({ status: 404, description: "SCHEDULE_NOT_FOUND.", schema: schemaRef("ErrorEnvelope") })
  async get(
    @Param(new ZodValidationPipe(ScheduleIdParamSchema)) params: ScheduleIdParam,
  ): Promise<ScheduleDetail> {
    return presentDetail(await this.getSchedule.execute({ id: params.id }));
  }

  @Get(":id/runs")
  @ApiParam({ name: "id", format: "uuid" })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "pageSize", required: false, type: Number })
  @ApiResponse({
    status: 200,
    description: `Runs, newest planned time first, with attempts. ${RUN_ERROR_CATALOGUE_DESCRIPTION}`,
    schema: schemaRef("RunViewPage"),
  })
  @ApiResponse({ status: 400, description: "VALIDATION_ERROR.", schema: schemaRef("ErrorEnvelope") })
  @ApiResponse({ status: 404, description: "SCHEDULE_NOT_FOUND.", schema: schemaRef("ErrorEnvelope") })
  async runs(
    @Param(new ZodValidationPipe(ScheduleIdParamSchema)) params: ScheduleIdParam,
    @Query(new ZodValidationPipe(ListRunsQuerySchema)) query: ListRunsQuery,
  ): Promise<RunViewPage> {
    const page = await this.listRuns.execute({
      scheduleId: params.id,
      page: { page: query.page, pageSize: query.pageSize },
    });
    return presentPage(page, presentRunView);
  }

  // ---- lifecycle (US4). A request body, if any, is ignored (research R9). ------------------------

  @Patch(":id/pause")
  @ApiParam({ name: "id", format: "uuid" })
  @ApiResponse({
    status: 200,
    description: "Paused; the upcoming run is held and withdrawn.",
    schema: schemaRef("ScheduleSummary"),
  })
  @ApiResponse({
    status: 400,
    description: "VALIDATION_ERROR (malformed id).",
    schema: schemaRef("ErrorEnvelope"),
  })
  @ApiResponse({ status: 404, description: "SCHEDULE_NOT_FOUND.", schema: schemaRef("ErrorEnvelope") })
  @ApiResponse({ status: 409, description: lifecycleConflict, schema: schemaRef("ErrorEnvelope") })
  async pause(
    @Param(new ZodValidationPipe(ScheduleIdParamSchema)) params: ScheduleIdParam,
  ): Promise<ScheduleSummary> {
    return presentSummary(await this.pauseSchedule.execute({ id: params.id }));
  }

  @Patch(":id/resume")
  @ApiParam({ name: "id", format: "uuid" })
  @ApiResponse({
    status: 200,
    description:
      "Active again. A held run still ahead is handed off unchanged; a late one-off run is due now; " +
      "a late recurring run is cancelled (PAUSED) and the next occurrence is created.",
    schema: schemaRef("ScheduleSummary"),
  })
  @ApiResponse({
    status: 400,
    description: "VALIDATION_ERROR (malformed id).",
    schema: schemaRef("ErrorEnvelope"),
  })
  @ApiResponse({ status: 404, description: "SCHEDULE_NOT_FOUND.", schema: schemaRef("ErrorEnvelope") })
  @ApiResponse({ status: 409, description: lifecycleConflict, schema: schemaRef("ErrorEnvelope") })
  async resume(
    @Param(new ZodValidationPipe(ScheduleIdParamSchema)) params: ScheduleIdParam,
  ): Promise<ScheduleSummary> {
    return presentSummary(await this.resumeSchedule.execute({ id: params.id }));
  }

  @Patch(":id/cancel")
  @ApiParam({ name: "id", format: "uuid" })
  @ApiResponse({
    status: 200,
    description:
      "Cancelled; pending and retrying runs are cancelled (USER_CANCELLED); a running run finishes.",
    schema: schemaRef("ScheduleSummary"),
  })
  @ApiResponse({
    status: 400,
    description: "VALIDATION_ERROR (malformed id).",
    schema: schemaRef("ErrorEnvelope"),
  })
  @ApiResponse({ status: 404, description: "SCHEDULE_NOT_FOUND.", schema: schemaRef("ErrorEnvelope") })
  @ApiResponse({ status: 409, description: lifecycleConflict, schema: schemaRef("ErrorEnvelope") })
  async cancel(
    @Param(new ZodValidationPipe(ScheduleIdParamSchema)) params: ScheduleIdParam,
  ): Promise<ScheduleSummary> {
    return presentSummary(await this.cancelSchedule.execute({ id: params.id }));
  }

  private answer(res: Response, result: SubmitResult, createdStatus: 201 | 202): ScheduleSummary {
    const replayed = result.outcome === "replayed";
    res.status(replayed ? 200 : createdStatus);
    res.setHeader(IDEMPOTENT_REPLAYED_HEADER, String(replayed));
    return presentSummary(result.schedule);
  }
}
