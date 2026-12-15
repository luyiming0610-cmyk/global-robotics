import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { siteOrigin } from "@/lib/site-seo";
import SeoAudit from "./SeoAudit";

async function Configuration({ searchParams }: { searchParams?: Promise<{ page?: string }> }) {
  await (searchParams ?? Promise.resolve({}));
  await requirePermission("marketing.manage");
  const origin = siteOrigin();
  const published = { isPublished: true, isDemo: false };
  const [total, missingDescription, missingImage] = await Promise.all([
    prisma.product.count({ where: published }),
    prisma.product.count({
      where: { ...published, OR: [{ shortDescription: null }, { shortDescription: "" }] },
    }),
    prisma.product.count({ where: { ...published, OR: [{ imageUrl: null }, { imageUrl: "" }] } }),
  ]);
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold text-slate-900">
        <T k="SEO Configuration" />
      </h1>
      <div className="mt-6 overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              <th className="p-4">
                <T k="Check" />
              </th>
              <th className="p-4">
                <T k="Status" />
              </th>
              <th className="p-4">
                <T k="Action" />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            <tr>
              <th className="p-4">
                <T k="Public origin" />
              </th>
              <td className="p-4">
                <Label value={origin ? "Configured" : "Not configured"} />
              </td>
              <td className="p-4">
                <T k="Deployment settings" />
              </td>
            </tr>
            <tr>
              <th className="p-4">
                <T k="Indexing" />
              </th>
              <td className="p-4">
                <Label
                  value={origin ? "Enabled by site configuration" : "Blocked by site configuration"}
                />
              </td>
              <td className="p-4">
                <Link href="/robots.txt" target="_blank" className="text-blue-700">
                  <AdminUiText k={"Robots.txt ↗"} />
                </Link>
              </td>
            </tr>
            <tr>
              <th className="p-4">
                <T k="Sitemap" />
              </th>
              <td className="p-4">
                <Label value={origin ? "Configured" : "Unavailable without public origin"} />
              </td>
              <td className="p-4">
                <Link href="/sitemap.xml" target="_blank" className="text-blue-700">
                  <AdminUiText k={"Sitemap ↗"} />
                </Link>
              </td>
            </tr>
            <tr>
              <th className="p-4">
                <T k="Published products" />
              </th>
              <td className="p-4">{total}</td>
              <td className="p-4">
                <Link href="/admin/products" className="text-blue-700">
                  <AdminUiText k={"Products →"} />
                </Link>
              </td>
            </tr>
            <tr>
              <th className="p-4">
                <T k="Products missing descriptions" />
              </th>
              <td className="p-4">{missingDescription}</td>
              <td className="p-4">
                <Link href="/admin/products" className="text-blue-700">
                  <AdminUiText k={"Products →"} />
                </Link>
              </td>
            </tr>
            <tr>
              <th className="p-4">
                <T k="Products missing images" />
              </th>
              <td className="p-4">{missingImage}</td>
              <td className="p-4">
                <Link href="/admin/products" className="text-blue-700">
                  <AdminUiText k={"Products →"} />
                </Link>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <SeoAudit origin={origin} />
    </main>
  );
}

export default function SeoConfigurationPage({
  searchParams,
}: { searchParams?: Promise<{ page?: string }> } = {}) {
  return (
    <Suspense
      fallback={
        <div role="status" className="p-8">
          <AdminUiText k={"Loading?"} />
        </div>
      }
    >
      <Configuration searchParams={searchParams} />
    </Suspense>
  );
}
