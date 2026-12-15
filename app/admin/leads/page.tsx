import {
  T as FinalUiText,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { Suspense } from "react";
import { leadWeights, leadLabels } from "@/lib/lead-scoring";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { formatRfqReference } from "@/lib/rfq-reference";

type Props = { searchParams: Promise<{ q?: string; min?: string; page?: string }> };
type Lead = {
  id: string;
  name: string;
  createdAt: Date;
  referenceSeq: number;
  company_info: boolean;
  corporate_email: boolean;
  product: boolean;
  quantity: boolean;
  timeline: boolean;
  application: boolean;
  followup: boolean;
  quotation: boolean;
  score: number;
};
async function Leads({ searchParams }: Props) {
  const session = await requirePermission("inquiries.manage");
  const user = session.user;
  const p = await searchParams;
  const q = typeof p.q === "string" ? p.q.trim().slice(0, 100) : "";
  const min =
    typeof p.min === "string" && /^\d{1,3}$/.test(p.min) ? Math.min(100, Number(p.min)) : 0;
  const page =
    typeof p.page === "string" && /^\d{1,6}$/.test(p.page) ? Math.max(1, Number(p.page)) : 1;
  const roles = String(user.role ?? "")
    .split(",")
    .map((x) => x.trim());
  const scope = hasAdminPermission(user.role, "crm.manage")
    ? Prisma.sql`TRUE`
    : roles.includes("sales_manager")
      ? Prisma.sql`(c."ownerId"=${user.id} OR EXISTS(SELECT 1 FROM "user" u JOIN sales_team_members tm ON tm."memberId"=u.id WHERE u.id=c."ownerId" AND u.role='sales' AND coalesce(u.banned,false)=false AND tm."managerId"=${user.id}))`
      : roles.includes("sales")
        ? Prisma.sql`c."ownerId"=${user.id}`
        : Prisma.sql`FALSE`;
  const base = Prisma.sql`WITH factors AS (SELECT i.id,c.name,i."createdAt",i."referenceSeq",
  (length(trim(c.name))>0 AND length(trim(c.country))>0) AS company_info,
  (position('@' in ct.email)>0 AND lower(split_part(ct.email,'@',2)) NOT IN ('gmail.com','outlook.com','hotmail.com','yahoo.com','icloud.com','aol.com')) AS corporate_email,
  EXISTS(SELECT 1 FROM inquiry_items x WHERE x."inquiryId"=i.id AND (x."productId" IS NOT NULL OR (coalesce(trim(x."modelSnapshot"),'') <> '' AND lower(trim(x."modelSnapshot")) NOT IN ('custom project','not sure yet')))) AS product,
  EXISTS(SELECT 1 FROM inquiry_items x WHERE x."inquiryId"=i.id AND x.quantity>0) AS quantity,
  (coalesce(trim(i."purchaseTimeline"),'') <> '' AND lower(trim(i."purchaseTimeline")) NOT IN ('not sure','not sure yet','unknown','undecided')) AS timeline,
  (length(trim(i.application))>=10) AS application,
  EXISTS(SELECT 1 FROM inquiry_follow_ups f WHERE f."inquiryId"=i.id) AS followup,
  EXISTS(SELECT 1 FROM quotations qt WHERE qt."inquiryId"=i.id) AS quotation
  FROM inquiries i JOIN companies c ON c.id=i."companyId" JOIN contacts ct ON ct.id=i."contactId" WHERE ${scope} AND (${q}='' OR c.name ILIKE '%' || ${q} || '%')),
 scored AS (SELECT *, ((company_info::int*${leadWeights.company_info})+(corporate_email::int*${leadWeights.corporate_email})+(product::int*${leadWeights.product})+(quantity::int*${leadWeights.quantity})+(timeline::int*${leadWeights.timeline})+(application::int*${leadWeights.application})+(followup::int*${leadWeights.followup})+(quotation::int*${leadWeights.quotation}))::int AS score FROM factors)`;
  const [rows, total] = await prisma.$transaction([
    prisma.$queryRaw<
      Lead[]
    >`${base} SELECT * FROM scored WHERE score>=${min} ORDER BY score DESC,"createdAt" DESC,id LIMIT 25 OFFSET ${(page - 1) * 25}`,
    prisma.$queryRaw<
      [{ count: bigint }]
    >`${base} SELECT count(*) AS count FROM scored WHERE score>=${min}`,
  ]);
  const count = Number(total[0].count);
  const pages = Math.max(1, Math.ceil(count / 25));
  const labels = (Object.keys(leadWeights) as Array<keyof typeof leadWeights>).map(
    (key) => [key, leadLabels[key], leadWeights[key]] as const,
  );
  const href = (n: number) =>
    `/admin/leads?${new URLSearchParams({ q, min: String(min), page: String(n) })}`;
  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold">
        <AdminUiText k={"Leads & Scoring"} />
      </h1>
      <form className="mt-6 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Company"} />
          <input
            name="q"
            defaultValue={q}
            maxLength={100}
            className="rounded border bg-white p-2"
          />
        </label>
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Minimum score"} />
          <input
            name="min"
            type="number"
            min="0"
            max="100"
            defaultValue={min}
            className="w-24 rounded border bg-white p-2"
          />
        </label>
        <button className="rounded bg-blue-700 px-4 py-2 text-white">
          <AdminUiText k={"Filter"} />
        </button>
      </form>
      <ul className="mt-5 space-y-3">
        {rows.map((lead) => (
          <li key={lead.id} className="rounded-xl border bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-bold">{lead.name}</h2>
                <Link className="text-sm text-blue-700" href={`/admin/inquiries/${lead.id}`}>
                  {formatRfqReference(lead.referenceSeq, lead.createdAt)}
                </Link>
              </div>
              <strong className="text-xl">{lead.score} / 100</strong>
            </div>
            <p className="mt-3 text-sm text-slate-600">
              {!lead.product || !lead.timeline || !lead.application ? (
                <FinalUiText k={"Incomplete information"} />
              ) : (
                <FinalUiText k={"Information recorded"} />
              )}
            </p>
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer font-semibold">
                <AdminUiText k={"Score details"} />
              </summary>
              <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                {labels.map(([key, label, points]) => (
                  <li key={String(key)}>
                    {label}: {lead[key] ? points : 0} / {points}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
      {!rows.length && (
        <p className="mt-5 text-sm text-slate-600">
          <AdminUiText k={"No leads found."} />
        </p>
      )}
      {pages > 1 && (
        <FinalUiElement
          as="nav"
          i18nFields={["aria-label"]}
          aria-label="Lead pages"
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
          <AdminUiText k={"Loading leads?"} />
        </p>
      }
    >
      <Leads {...props} />
    </Suspense>
  );
}
