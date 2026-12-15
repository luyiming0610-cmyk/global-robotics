import Link from "next/link";
import { Suspense } from "react";
import { requireSchedulerAdmin, schedulerQueryPort } from "@/lib/scheduler-admin-server";
import {
  getSchedulerRuns,
  jobKeys,
  runStatuses,
  parseHistoryFilters,
} from "@/lib/scheduler-admin.mjs";
import { Frame, RunsTable, Unavailable, button, input, labels, panel, primary } from "../ui";
export const metadata = {
  title: "Scheduler run history | Global Robotics",
  robots: { index: false, follow: false },
};
type Props = {
  searchParams: Promise<{
    job?: string | string[];
    status?: string | string[];
    page?: string | string[];
  }>;
};
async function Content({ searchParams }: Props) {
  await requireSchedulerAdmin();
  const filters = parseHistoryFilters(await searchParams);
  if (!filters)
    return (
      <Frame title="Run history" description="Browse scheduler executions.">
        <p role="alert" className={panel}>
          Invalid filters.{" "}
          <Link className="text-blue-700 underline" href="/admin/system/jobs/runs">
            Reset filters
          </Link>
        </p>
      </Frame>
    );
  const data = await getSchedulerRuns(schedulerQueryPort(), filters).catch(() => null);
  const href = (page: number) =>
    `/admin/system/jobs/runs?${new URLSearchParams({ job: filters.jobKey ?? "", status: filters.status ?? "", page: String(page) })}`;
  return (
    <Frame
      title="Run history"
      description="Review execution duration, outcome, fencing token and worker identity."
    >
      <section className={panel}>
        <form
          method="get"
          action="/admin/system/jobs/runs"
          className="mb-5 flex flex-wrap items-end gap-3"
        >
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Task
            <select className={input} name="job" defaultValue={filters.jobKey ?? ""}>
              <option value="">All tasks</option>
              {jobKeys.map((j) => (
                <option key={j} value={j}>
                  {labels[j]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Status
            <select className={input} name="status" defaultValue={filters.status ?? ""}>
              <option value="">All statuses</option>
              {runStatuses.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={primary}>
            Apply filters
          </button>
          <Link className={button} href="/admin/system/jobs/runs">
            Reset
          </Link>
        </form>
        {data ? (
          <>
            <RunsTable runs={data.items} />
            <nav
              aria-label="History pagination"
              className="mt-5 flex flex-wrap items-center gap-3 text-sm"
            >
              <span>Page {filters.page} · up to 50 records</span>
              {filters.page > 1 && (
                <Link className={button} href={href(filters.page - 1)}>
                  Previous
                </Link>
              )}
              {data.hasNext && (
                <Link className={button} href={href(filters.page + 1)}>
                  Next
                </Link>
              )}
              {filters.page === 200 && (
                <span className="text-slate-500">Refine filters to browse additional records.</span>
              )}
            </nav>
          </>
        ) : (
          <Unavailable />
        )}
      </section>
    </Frame>
  );
}
export default function Page(props: Props) {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          Loading executions…
        </p>
      }
    >
      <Content {...props} />
    </Suspense>
  );
}
