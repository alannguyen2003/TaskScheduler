import type {
  PageRequest,
  ScheduleFilter,
  ScheduleQueries,
  ScheduleSort,
} from "../../ports/schedule-queries.js";
import type { Page, ScheduleSummary } from "../../read-models/schedule-views.js";

export interface ListSchedulesInput {
  readonly filter: ScheduleFilter;
  readonly sort: ScheduleSort;
  readonly page: PageRequest;
}

/** `GET /api/schedules`: one filtered, sorted page with the total (US3, FR-024). */
export class ListSchedules {
  constructor(private readonly queries: ScheduleQueries) {}

  async execute(input: ListSchedulesInput): Promise<Page<ScheduleSummary>> {
    const { items, total } = await this.queries.list(input.filter, input.sort, input.page);
    return { items, page: input.page.page, pageSize: input.page.pageSize, total };
  }
}
