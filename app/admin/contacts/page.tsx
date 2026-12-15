import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { companyScope } from "@/lib/company-scope";
import { requirePermission } from "@/lib/require-admin";

type Props = { searchParams: Promise<{ q?: string; position?: string; page?: string }> };
async function Contacts({ searchParams }: Props) {
  const session = await requirePermission("crm.read");
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const position = typeof params.position === "string" ? params.position.trim().slice(0, 120) : "";
  const requested =
    typeof params.page === "string" && /^\d{1,7}$/.test(params.page)
      ? Math.max(1, Number(params.page))
      : 1;
  const where = {
    company: { is: companyScope(session.user) },
    ...(position ? { position: { contains: position, mode: "insensitive" as const } } : {}),
    ...(q
      ? {
          OR: [
            { fullName: { contains: q, mode: "insensitive" as const } },
            { position: { contains: q, mode: "insensitive" as const } },
            { email: { contains: q, mode: "insensitive" as const } },
            { company: { is: { name: { contains: q, mode: "insensitive" as const } } } },
          ],
        }
      : {}),
  };
  const count = await prisma.contact.count({ where });
  const pages = Math.max(1, Math.ceil(count / 25));
  const page = Math.min(requested, pages);
  const contacts = await prisma.contact.findMany({
    where,
    skip: (page - 1) * 25,
    take: 25,
    orderBy: [{ fullName: "asc" }, { id: "asc" }],
    select: {
      id: true,
      fullName: true,
      position: true,
      email: true,
      phone: true,
      company: { select: { id: true, name: true } },
    },
  });
  const href = (n: number) =>
    `/admin/contacts?${new URLSearchParams({ q, position, page: String(n) })}`;
  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold text-slate-900">
        <AdminUiText k={"Contacts"} />
      </h1>
      <form className="mt-6 flex flex-wrap gap-3">
        <FinalUiElement
          as="input"
          i18nFields={["aria-label", "placeholder"]}
          aria-label="Search contacts"
          name="q"
          defaultValue={q}
          maxLength={100}
          placeholder="Name, company or email"
          className="min-w-0 flex-1 rounded border bg-white p-2"
        />
        <FinalUiElement
          as="input"
          i18nFields={["aria-label", "placeholder"]}
          aria-label="Filter by position"
          name="position"
          defaultValue={position}
          maxLength={120}
          placeholder="Position"
          className="rounded border bg-white p-2"
        />
        <button className="rounded bg-blue-700 px-4 py-2 text-white">
          <AdminUiText k={"Search"} />
        </button>
      </form>
      <div className="mt-5 overflow-x-auto rounded-xl border bg-white">
        <table className="w-full min-w-[42rem] text-left text-sm">
          <thead>
            <tr>
              {["Name", "Position", "Company", "Email", "Phone"].map((x) => (
                <th key={x} className="p-3">
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {contacts.map((c) => (
              <tr className="border-t" key={c.id}>
                <td className="p-3">{c.fullName}</td>
                <td className="p-3">{c.position ?? "—"}</td>
                <td className="p-3">
                  <Link
                    className="font-semibold text-blue-700"
                    href={`/admin/customers/${c.company.id}`}
                  >
                    {c.company.name}
                  </Link>
                </td>
                <td className="break-all p-3">{c.email}</td>
                <td className="p-3">{c.phone ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!contacts.length && (
          <p className="p-5 text-sm text-slate-600">
            <AdminUiText k={"No contacts found."} />
          </p>
        )}
      </div>
      {pages > 1 && (
        <FinalUiElement
          as="nav"
          i18nFields={["aria-label"]}
          aria-label="Contact pages"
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
          <AdminUiText k={"Loading contacts…"} />
        </p>
      }
    >
      <Contacts {...props} />
    </Suspense>
  );
}
