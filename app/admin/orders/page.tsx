import {
  LocalizedElement as FinalUiElement,
  LocalizedOption as FinalUiOption,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { Suspense } from "react";
import { Prisma } from "@/generated/prisma/client";
import { OrderStatus } from "@/generated/prisma/enums";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { companyScope } from "@/lib/company-scope";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { readSnapshot, subtotalLabel } from "@/lib/quotation-snapshot";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const pageSize = 10;

async function Orders({ searchParams }: Props) {
  const session = await requirePermission("orders.read");
  const showMoney = hasAdminPermission(session.user.role, "sales.manage");
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const status = Object.values(OrderStatus).find((value) => value === params.status);
  const requested =
    typeof params.page === "string" && /^\d{1,9}$/.test(params.page) ? Number(params.page) : 1;
  const where: Prisma.SalesOrderWhereInput = {
    status,
    revision: { quotation: { inquiry: { company: { is: companyScope(session.user) } } } },
  };
  if (q) {
    const id = /^(?:SO-)?(\d{1,10})$/i.exec(q)?.[1];
    where.OR = [
      { purchaseReference: { contains: q, mode: "insensitive" } },
      ...["companyName", "quotationNumber"].map((key) => ({
        revision: { snapshot: { path: [key], string_contains: q, mode: "insensitive" as const } },
      })),
    ];
    if (id && Number(id) <= 2147483647) where.OR.push({ id: Number(id) });
  }
  const result = await prisma
    .$transaction(
      async (tx) => {
        const count = await tx.salesOrder.count({ where });
        const pages = Math.max(1, Math.ceil(count / pageSize));
        const page = Math.max(1, Math.min(requested, pages));
        const orders = await tx.salesOrder.findMany({
          where,
          orderBy: { id: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            purchaseReference: true,
            status: true,
            revision: { select: { snapshot: true } },
          },
        });
        return { pages, page, orders };
      },
      { isolationLevel: "RepeatableRead" },
    )
    .catch((error) => {
      if (error.code === "P2021") return null;
      throw error;
    });
  function pageUrl(page: number) {
    const p = new URLSearchParams({ page: String(page) });
    if (q) p.set("q", q);
    if (status) p.set("status", status);
    return "/admin/orders?" + p;
  }
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-5 py-9 text-[#102A43]">
      <Link href="/admin" className="text-sm text-blue-700">
        <T k="Dashboard" />
      </Link>
      <h1 className="text-3xl font-bold">
        <T k="Orders" />
      </h1>
      <form className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1">
          <AdminUiText k={"Search"} />
          <FinalUiElement
            as="input"
            i18nFields={["placeholder"]}
            name="q"
            defaultValue={q}
            maxLength={120}
            placeholder="Order, PO, customer or quotation"
            className="block w-full min-w-48 rounded border p-2"
          />
        </label>
        <div>
          <label htmlFor="order-status">
            <T k="Status" />
          </label>
          <select
            id="order-status"
            name="status"
            defaultValue={status ?? ""}
            className="block rounded border p-2"
          >
            <FinalUiOption value="" labelText={"All statuses"} />
            {Object.values(OrderStatus).map((s) => (
              <FinalUiOption key={s} value={s} labelText={s} />
            ))}
          </select>
        </div>
        <button className="rounded bg-blue-700 px-5 py-2 text-white">
          <T k="Search orders" />
        </button>
      </form>
      {!result ? (
        <p role="status">
          <T k="Orders unavailable." />
        </p>
      ) : (
        <>
          <ul className="divide-y rounded-lg border bg-white">
            {result.orders.map((order) => {
              const snapshot = readSnapshot(order.revision.snapshot);
              return (
                <li
                  key={order.id}
                  className="grid gap-2 break-words p-4 sm:grid-cols-[1fr_2fr_1fr_1fr]"
                >
                  <Link className="font-semibold text-blue-700" href={"/admin/orders/" + order.id}>
                    SO-{order.id}
                  </Link>
                  <div>
                    {snapshot.companyName}
                    <p className="text-sm text-slate-600">PO {order.purchaseReference}</p>
                  </div>
                  {showMoney && <span>{subtotalLabel(snapshot)}</span>}
                  <span>
                    <Label value={order.status} />
                  </span>
                </li>
              );
            })}
          </ul>
          {!result.orders.length && (
            <p>
              <T k="No matching orders." />
            </p>
          )}
          {result.pages > 1 && (
            <FinalUiElement
              as="nav"
              i18nFields={["aria-label"]}
              aria-label="Order pages"
              className="flex items-center justify-between gap-4"
            >
              {result.page > 1 && (
                <Link href={pageUrl(result.page - 1)}>
                  <T k="Previous" />
                </Link>
              )}
              <span>
                <AdminUiText k={"Page"} /> {result.page} <AdminUiText k={"of"} /> {result.pages}
              </span>
              {result.page < result.pages && (
                <Link href={pageUrl(result.page + 1)}>
                  <T k="Next" />
                </Link>
              )}
            </FinalUiElement>
          )}
        </>
      )}
    </main>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense
      fallback={
        <p role="status">
          <T k="Loading orders…" />
        </p>
      }
    >
      <Orders {...props} />
    </Suspense>
  );
}
