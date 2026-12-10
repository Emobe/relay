import type { FailureReason, JobService, JobStatus } from "@relay/shared/jobs";
import { and, asc, desc, eq, gt, ilike, inArray, lt, or, type SQL } from "drizzle-orm";
import type { Database } from "./client.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { driver, job } from "./schema/index.ts";
import { leedsDay } from "./seed/leeds-time.ts";
import { orgNow } from "./sim/clock.ts";

// The organisation's jobs, filtered and a page at a time (roadmap 5.1). Every
// query is scoped by the org id from the session (ADR 0003, invariant 2).

// The day filter's value for the org's simulated today in Leeds (ADR 0005, C1).
export const TODAY = "today";

export interface JobFilters {
  statuses?: readonly JobStatus[] | undefined;
  driverId?: string | undefined;
  // A "YYYY-MM-DD" date in Leeds, or TODAY.
  day?: string | undefined;
  // Part of a reference, postcode or customer name, in any case.
  search?: string | undefined;
}

// Where a page ends: the last job's place in the order.
export interface JobKey {
  day: string;
  windowStartsAt: Date;
  id: string;
}

export interface JobPage {
  after?: JobKey | undefined;
  limit: number;
}

// A job as a list shows it: no org id, tracking token or proof.
export interface JobSummary {
  id: string;
  reference: string;
  customerName: string;
  address: string;
  postcode: string;
  service: JobService;
  day: string;
  windowStartsAt: Date;
  windowEndsAt: Date;
  status: JobStatus;
  failureReason: FailureReason | null;
  scheduledStopAt: Date | null;
  driver: { id: string; name: string } | null;
}

export type JobList =
  | { found: true; jobs: JobSummary[]; next: JobKey | undefined }
  // The driver filter names no driver of the organisation.
  | { found: false };

// The columns of a JobSummary, from job left joined to driver on driverOfJob.
export const summaryFields = {
  id: job.id,
  reference: job.reference,
  customerName: job.customerName,
  address: job.address,
  postcode: job.postcode,
  service: job.service,
  day: job.day,
  windowStartsAt: job.windowStartsAt,
  windowEndsAt: job.windowEndsAt,
  status: job.status,
  failureReason: job.failureReason,
  scheduledStopAt: job.scheduledStopAt,
  driverId: job.driverId,
  driverName: driver.name,
};

export const driverOfJob = and(eq(driver.orgId, job.orgId), eq(driver.id, job.driverId));

type SummaryRow = Omit<JobSummary, "driver"> & {
  driverId: string | null;
  driverName: string | null;
};

export const toSummary = ({ driverId: id, driverName: name, ...rest }: SummaryRow): JobSummary => ({
  ...rest,
  driver: id === null || name === null ? null : { id, name },
});

// LIKE's wildcards and its escape character, matched as themselves.
const contains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// Jobs after the key in the list's order: newest day first, then by window
// start, then by id.
function afterKey({ day, windowStartsAt, id }: JobKey): SQL | undefined {
  return or(
    lt(job.day, day),
    and(
      eq(job.day, day),
      or(
        gt(job.windowStartsAt, windowStartsAt),
        and(eq(job.windowStartsAt, windowStartsAt), gt(job.id, id)),
      ),
    ),
  );
}

export async function hasDriver(db: Database, orgId: OrgId, driverId: string): Promise<boolean> {
  const rows = await db
    .select({ id: driver.id })
    .from(driver)
    .where(inOrg(driver.orgId, orgId, eq(driver.id, driverId)));
  return rows.length > 0;
}

export async function listJobs(
  db: Database,
  orgId: OrgId,
  filters: JobFilters,
  { after, limit }: JobPage,
  wallNow = new Date(),
): Promise<JobList> {
  const { statuses, driverId, search } = filters;
  if (driverId !== undefined && !(await hasDriver(db, orgId, driverId))) return { found: false };
  const day = filters.day === TODAY ? leedsDay(await orgNow(db, orgId, wallNow)) : filters.day;
  const pattern = search === undefined ? undefined : contains(search);

  const rows = await db
    .select(summaryFields)
    .from(job)
    .leftJoin(driver, driverOfJob)
    .where(
      inOrg(
        job.orgId,
        orgId,
        statuses === undefined || statuses.length === 0 ? undefined : inArray(job.status, statuses),
        driverId === undefined ? undefined : eq(job.driverId, driverId),
        day === undefined ? undefined : eq(job.day, day),
        pattern === undefined
          ? undefined
          : or(
              ilike(job.reference, pattern),
              ilike(job.postcode, pattern),
              ilike(job.customerName, pattern),
            ),
        after === undefined ? undefined : afterKey(after),
      ),
    )
    .orderBy(desc(job.day), asc(job.windowStartsAt), asc(job.id))
    // One more than a page, to tell whether another page follows.
    .limit(limit + 1);

  const jobs = rows.slice(0, limit).map(toSummary);
  const last = jobs.at(-1);
  const next =
    rows.length > limit && last !== undefined
      ? { day: last.day, windowStartsAt: last.windowStartsAt, id: last.id }
      : undefined;
  return { found: true, jobs, next };
}
