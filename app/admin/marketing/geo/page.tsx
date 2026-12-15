import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import { siteConfig } from "@/config/site";
import { siteOrigin } from "@/lib/site-seo";

async function Content() {
  await requirePermission("marketing.manage");
  const [
    missingSource,
    missingAuthor,
    missingPublishedAt,
    faq,
    withoutSpecs,
    datasheets,
    publishedProducts,
    sampleIncompleteProducts,
    sampleIncompleteResources,
  ] = await Promise.all([
    prisma.resourceArticle.count({ where: { status: "PUBLISHED", source: "" } }),
    prisma.resourceArticle.count({ where: { status: "PUBLISHED", author: "" } }),
    prisma.resourceArticle.count({ where: { status: "PUBLISHED", publishedAt: null } }),
    prisma.resourceArticle.count({ where: { status: "PUBLISHED", kind: "FAQ" } }),
    prisma.$queryRaw<
      { count: bigint }[]
    >`SELECT count(*) AS count FROM products p WHERE p."isPublished" AND NOT p."isDemo" AND (p.specifications IS NULL OR p.specifications IN ('null'::jsonb, '{}'::jsonb, '[]'::jsonb)) AND (p."technicalAttributes" IS NULL OR p."technicalAttributes" IN ('null'::jsonb, '{}'::jsonb, '[]'::jsonb)) AND NOT EXISTS (SELECT 1 FROM product_metric_values m WHERE m."productId"=p.id) AND NOT EXISTS (SELECT 1 FROM product_attribute_values v JOIN product_attribute_definitions d ON d.id=v."attributeId" WHERE v."productId"=p.id AND d.category=p.category)`,
    prisma.productMedia.count({
      where: { kind: "DATASHEET", product: { isPublished: true, isDemo: false } },
    }),
    prisma.product.count({ where: { isPublished: true, isDemo: false } }),
    prisma.$queryRaw<
      { id: string; name: string; modelCode: string }[]
    >`SELECT p.id, p.name, p."modelCode" FROM products p WHERE p."isPublished" AND NOT p."isDemo" AND (p.specifications IS NULL OR p.specifications IN ('null'::jsonb, '{}'::jsonb, '[]'::jsonb)) AND (p."technicalAttributes" IS NULL OR p."technicalAttributes" IN ('null'::jsonb, '{}'::jsonb, '[]'::jsonb)) AND NOT EXISTS (SELECT 1 FROM product_metric_values m WHERE m."productId"=p.id) AND NOT EXISTS (SELECT 1 FROM product_attribute_values v JOIN product_attribute_definitions d ON d.id=v."attributeId" WHERE v."productId"=p.id AND d.category=p.category) ORDER BY p.name ASC LIMIT 10`,
    prisma.resourceArticle.findMany({
      where: { status: "PUBLISHED", OR: [{ source: "" }, { author: "" }, { publishedAt: null }] },
      select: {
        id: true,
        title: true,
        source: true,
        author: true,
        publishedAt: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take: 10,
    }),
  ]);

  const checks: [string, string, string, string][] = [
    ["Brand entity name", siteConfig.brandName, "/about", "About"],
    [
      "Public origin",
      siteOrigin() ? "Configured" : "Not configured",
      "/admin/marketing/seo",
      "SEO",
    ],
    ["Published products", String(publishedProducts), "/admin/products", "Products"],
    [
      "Products without specifications",
      withoutSpecs[0].count.toString(),
      "/admin/products",
      "Products",
    ],
    ["Public product datasheets", String(datasheets), "/admin/products", "Products"],
    [
      "Published resources without source",
      String(missingSource),
      "/admin/marketing/content",
      "Content",
    ],
    [
      "Published resources without author",
      String(missingAuthor),
      "/admin/marketing/content",
      "Content",
    ],
    [
      "Published resources without publish date",
      String(missingPublishedAt),
      "/admin/marketing/content",
      "Content",
    ],
    ["Published FAQ", String(faq), "/admin/marketing/content", "Content"],
  ];

  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold">
        <T k="GEO Checks" />
      </h1>
      <div className="mt-6 overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              <th className="p-3">
                <T k="Check" />
              </th>
              <th className="p-3">
                <T k="Result" />
              </th>
              <th className="p-3">
                <T k="Action" />
              </th>
            </tr>
          </thead>
          <tbody>
            {checks.map(([name, result, href, label]) => (
              <tr key={name} className="border-t">
                <th className="p-3">
                  <Label value={name} />
                </th>
                <td className="p-3">{result}</td>
                <td className="p-3">
                  <Link href={href} className="text-blue-700">
                    {label}
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sampleIncompleteProducts.length > 0 && (
        <section className="mt-8 rounded-xl border bg-white p-5">
          <h2 className="text-lg font-bold">
            <T k="Published Products Missing Technical Parameters" />
          </h2>
          <ul className="mt-3 divide-y text-sm">
            {sampleIncompleteProducts.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2">
                <span>
                  {p.name} ({p.modelCode})
                </span>
                <Link href={`/admin/products/${p.id}/attributes`} className="text-blue-700">
                  <AdminUiText k={"Attributes →"} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {sampleIncompleteResources.length > 0 && (
        <section className="mt-8 rounded-xl border bg-white p-5">
          <h2 className="text-lg font-bold">
            <T k="Published Articles Missing Author, Source or Date" />
          </h2>
          <ul className="mt-3 divide-y text-sm">
            {sampleIncompleteResources.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {r.title} <AdminUiText k={"· Updated"} /> {r.updatedAt.toISOString().slice(0, 10)}
                </span>
                <Link href="/admin/marketing/content" className="text-blue-700">
                  <AdminUiText k={"Edit in Content →"} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <p role="status">
          <AdminUiText k={"Loading…"} />
        </p>
      }
    >
      <Content />
    </Suspense>
  );
}
