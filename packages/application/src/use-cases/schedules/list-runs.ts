import { ScheduleNotFoundError } from "@sta/domain";
import type { PageRequest, ScheduleQueries } from "../../ports/schedule-queries.js";
import type { Page, RunView } from "../../read-models/schedule-views.js";

/** `GET /api/schedules/:id/runs`: runs newest planned time first, each with attempts (FR-027). */
export class ListRuns {
  constructor(private readonly queries: ScheduleQueries) {}

  async execute(input: { readonly scheduleId: string; readonly page: PageRequest }): Promise<Page<RunView>> {
    const result = await this.queries.runs(input.scheduleId, input.page);
    if (!result) throw new ScheduleNotFoundError(input.scheduleId);
    return { items: result.items, page: input.page.page, pageSize: input.page.pageSize, total: result.total };
  }
}
