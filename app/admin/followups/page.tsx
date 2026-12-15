import {
  LocalizedOption as FinalUiOption,
  T as FinalUiText,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { companyScope } from "@/lib/company-scope";
import { requirePermission } from "@/lib/require-admin";
import { formatRfqReference } from "@/lib/rfq-reference";
import { updateFollowUp } from "./actions";

const CHANNELS = ["EMAIL", "PHONE", "WHATSAPP", "MEETING", "OTHER"] as const;
type Channel = (typeof CHANNELS)[number];

type Props = {
  searchParams: Promise<{
    view?: string;
    q?: string;
    channel?: string;
    author?: string;
    page?: string;
  }>;
};
async function Tasks({ searchParams }: Props) {
  const session = await requirePermission("inquiries.manage");
  const p = await searchParams;
  const view = ["pending", "today", "overdue", "completed"].includes(p.view ?? "")
    ? p.view!
    : "pending";
  const q = typeof p.q === "string" ? p.q.trim().slice(0, 100) : "";
  const rawChannel = typeof p.channel === "string" ? p.channel.trim().toUpperCase() : "";
  const channel = (CHANNELS as readonly string[]).includes(rawChannel)
    ? (rawChannel as Channel)
    : "";
  const author = typeof p.author === "string" ? p.author.trim().slice(0, 128) : "";
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + 86400000);
  const scope = companyScope(session.user);
  const where = {
    inquiry: {
      company: {
        is: {
          AND: [scope, ...(q ? [{ name: { contains: q, mode: "insensitive" as const } }] : [])],
        },
      },
    },
    ...(channel ? { channel } : {}),
    ...(author ? { authorId: author } : {}),
    ...(view === "completed"
      ? { completedAt: { not: null } }
      : {
          completedAt: null,
          nextFollowUpOn:
            view === "today"
              ? { gte: today, lt: tomorrow }
              : view === "overdue"
                ? { lt: today }
                : { not: null },
        }),
  };
  const requested =
    typeof p.page === "string" && /^\d{1,7}$/.test(p.page) ? Math.max(1, Number(p.page)) : 1;
  const [count, authors] = await Promise.all([
    prisma.inquiryFollowUp.count({ where }),
    prisma.user.findMany({
      where: { followUps: { some: { inquiry: { company: { is: scope } } } } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 100,
    }),
  ]);
  const pages = Math.max(1, Math.ceil(count / 25));
  const page = Math.min(requested, pages);
  const tasks = await prisma.inquiryFollowUp.findMany({
    where,
    skip: (page - 1) * 25,
    take: 25,
    orderBy:
      view === "completed"
        ? [{ completedAt: "desc" }, { id: "asc" }]
        : [{ nextFollowUpOn: "asc" }, { id: "asc" }],
    select: {
      id: true,
      channel: true,
      note: true,
      nextFollowUpOn: true,
      completedAt: true,
      author: { select: { name: true } },
      inquiry: {
        select: {
          id: true,
          createdAt: true,
          referenceSeq: true,
          company: { select: { id: true, name: true, owner: { select: { name: true } } } },
        },
      },
    },
  });
  const href = (n: number) => {
    const params = new URLSearchParams({ view, q, page: String(n) });
    if (channel) params.set("channel", channel);
    if (author) params.set("author", author);
    return `/admin/followups?${params}`;
  };
  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold">
        <AdminUiText k={"Follow-ups"} />
      </h1>
      <form className="mt-6 flex flex-wrap gap-3">
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Status"} />
          <select name="view" defaultValue={view} className="rounded border bg-white p-2">
            <FinalUiOption value="pending" labelText={"Pending"} />
            <FinalUiOption value="today" labelText={"Today"} />
            <FinalUiOption value="overdue" labelText={"Overdue"} />
            <FinalUiOption value="completed" labelText={"Completed"} />
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Channel"} />
          <select name="channel" defaultValue={channel} className="rounded border bg-white p-2">
            <FinalUiOption value="" labelText={"All channels"} />
            {CHANNELS.map((item) => (
              <FinalUiOption key={item} value={item} labelText={item} />
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Author"} />
          <select name="author" defaultValue={author} className="rounded border bg-white p-2">
            <FinalUiOption value="" labelText={"All authors"} />
            {authors.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Company"} />
          <input
            name="q"
            defaultValue={q}
            maxLength={100}
            className="rounded border bg-white p-2"
          />
        </label>
        <button className="self-end rounded bg-blue-700 px-4 py-2 text-white">
          <AdminUiText k={"Filter"} />
        </button>
      </form>
      <ul className="mt-5 space-y-3">
        {tasks.map((task) => (
          <li key={task.id} className="rounded-xl border bg-white p-4">
            <div className="flex flex-wrap justify-between gap-3">
              <div>
                <Link
                  className="font-bold text-blue-700"
                  href={`/admin/customers/${task.inquiry.company.id}`}
                >
                  {task.inquiry.company.name}
                </Link>
                <p className="text-sm text-slate-600">
                  {task.inquiry.company.owner?.name ?? <FinalUiText k={"Unassigned"} />} ·{" "}
                  {task.channel} · {task.author.name} ·{" "}
                  <Link href={`/admin/inquiries/${task.inquiry.id}`} className="text-blue-700">
                    {formatRfqReference(task.inquiry.referenceSeq, task.inquiry.createdAt)}
                  </Link>
                </p>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm">{task.note}</p>
                <p className="mt-2 text-sm">
                  {task.completedAt ? (
                    <>
                      <FinalUiText k={"Completed "} />
                      {String(task.completedAt.toISOString().slice(0, 10))}
                    </>
                  ) : (
                    task.nextFollowUpOn?.toISOString().slice(0, 10)
                  )}{" "}
                  UTC
                </p>
              </div>
              <form action={updateFollowUp} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={task.id} />
                <label className="grid gap-1 text-sm">
                  <AdminUiText k={"Next date"} />
                  <input type="date" name="date" className="rounded border p-2" />
                </label>
                <button
                  name="operation"
                  value="reschedule"
                  className="rounded border px-3 py-2 text-sm"
                >
                  <AdminUiText k={"Reschedule"} />
                </button>
                {!task.completedAt && (
                  <button
                    name="operation"
                    value="complete"
                    className="rounded bg-blue-700 px-3 py-2 text-sm text-white"
                  >
                    <AdminUiText k={"Complete"} />
                  </button>
                )}
              </form>
            </div>
          </li>
        ))}
      </ul>
      {!tasks.length && (
        <p className="mt-5 text-sm text-slate-600">
          <AdminUiText k={"No follow-ups found."} />
        </p>
      )}
      {pages > 1 && (
        <FinalUiElement
          as="nav"
          i18nFields={["aria-label"]}
          aria-label="Follow-up pages"
          className="mt-4 flex justify-between"
        >
          {page > 1 && (
            <Link href={href(page - 1)}>
              <AdminUiText k={"Previous"} />
            </Link>
          )}
          <span>
            <AdminUiText k={"Page"} /> {page} <AdminUiText k={"of"} /> {pages}
          </span>
          {page < pages && (
            <Link href={href(page + 1)}>
              <AdminUiText k={"Next"} />
            </Link>
          )}
        </FinalUiElement>
      )}
    </main>
  );
}
export default function Page(props: Props) {
  return (
    <Suspense
      fallback={
        <p role="status">
          <AdminUiText k={"Loading follow-ups…"} />
        </p>
      }
    >
      <Tasks {...props} />
    </Suspense>
  );
}
