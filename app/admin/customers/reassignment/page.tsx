import {
  LocalizedOption as FinalUiOption,
  T as FinalUiText,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/require-admin";
import { reassignCompanies } from "../actions";

type Props = { searchParams: Promise<{ page?: string }> };
async function Reassignment({ searchParams }: Props) {
  await requireAdmin();
  const params = await searchParams;
  const requested =
    typeof params.page === "string" && /^\d{1,7}$/.test(params.page)
      ? Math.max(1, Number(params.page))
      : 1;
  const where = { OR: [{ ownerId: null }, { owner: { is: { banned: true } } }] };
  const total = await prisma.company.count({ where });
  const pages = Math.max(1, Math.ceil(total / 100));
  const page = Math.min(requested, pages);
  const [companies, owners] = await Promise.all([
    prisma.company.findMany({
      where,
      skip: (page - 1) * 100,
      take: 100,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, country: true, owner: { select: { name: true } } },
    }),
    prisma.user.findMany({
      where: {
        role: { in: ["admin", "sales", "sales_manager"] },
        OR: [{ banned: false }, { banned: null }],
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold">
        <AdminUiText k={"Customer Reassignment"} />
      </h1>
      <form action={reassignCompanies} className="mt-6 rounded-xl border bg-white p-5">
        <label className="grid max-w-sm gap-1 text-sm font-semibold">
          <AdminUiText k={"New owner"} />
          <select required name="ownerId" className="rounded border p-2">
            <FinalUiOption value="" labelText={"Select owner"} />
            {owners.map((owner) => (
              <option value={owner.id} key={owner.id}>
                {owner.name}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-4 divide-y">
          {companies.map((company) => (
            <label key={company.id} className="flex items-center gap-3 py-3">
              <input type="checkbox" name="companyId" value={company.id} />
              <span className="min-w-0 flex-1 break-words font-semibold">{company.name}</span>
              <span className="text-sm text-slate-600">
                {company.owner?.name ?? <FinalUiText k={"Unassigned"} />}
              </span>
            </label>
          ))}
        </div>
        {companies.length ? (
          <button className="mt-4 rounded bg-blue-700 px-4 py-2 font-semibold text-white">
            <AdminUiText k={"Reassign selected"} />
          </button>
        ) : (
          <p className="mt-4 text-sm text-slate-600">
            <AdminUiText k={"No customers need reassignment."} />
          </p>
        )}
      </form>
      {pages > 1 && (
        <FinalUiElement
          as="nav"
          i18nFields={["aria-label"]}
          aria-label="Reassignment pages"
          className="mt-4 flex justify-between"
        >
          {page > 1 && (
            <Link href={`/admin/customers/reassignment?page=${page - 1}`}>
              <AdminUiText k={"Previous"} />
            </Link>
          )}
          <span>
            <AdminUiText k={"Page"} /> {page} <AdminUiText k={"of"} /> {pages}
          </span>
          {page < pages && (
            <Link href={`/admin/customers/reassignment?page=${page + 1}`}>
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
          <AdminUiText k={"Loading customers?"} />
        </p>
      }
    >
      <Reassignment {...props} />
    </Suspense>
  );
}
