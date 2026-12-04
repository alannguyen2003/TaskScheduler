import { ScheduleNotFoundError } from "@sta/domain";
import type { ScheduleQueries } from "../../ports/schedule-queries.js";
import type { ScheduleDetail } from "../../read-models/schedule-views.js";

/** `GET /api/schedules/:id`: the summary, the payload and the 5 latest runs (US3, FR-026). */
export class GetSchedule {
  constructor(private readonly queries: ScheduleQueries) {}

  async execute(input: { readonly id: string }): Promise<ScheduleDetail> {
    const detail = await this.queries.detail(input.id);
    if (!detail) throw new ScheduleNotFoundError(input.id);
    return detail;
  }
}
