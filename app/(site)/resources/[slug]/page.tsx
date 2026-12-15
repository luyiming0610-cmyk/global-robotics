import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { publicMetadata, siteOrigin, structuredData } from "@/lib/site-seo";
export const instant = false;
type Props = { params: Promise<{ slug: string }> };
const find = cache(async (slug: string) => {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  return prisma.resourceArticle.findFirst({
    where: { slug, status: "PUBLISHED" },
    include: { product: { select: { slug: true, name: true, isPublished: true, isDemo: true } } },
  });
});
export async function generateMetadata({ params }: Props) {
  const article = await find((await params).slug);
  return article
    ? publicMetadata(`/resources/${article.slug}`, article.seoTitle, article.seoDescription)
    : { robots: { index: false, follow: false } };
}
export default async function ResourceDetail({ params }: Props) {
  const article = await find((await params).slug);
  if (!article) notFound();
  const groups = [
    ...(article.productId ? [{ productId: article.productId }] : []),
    ...(article.keywordId ? [{ keywordId: article.keywordId }] : []),
  ];
  const related = groups.length
    ? await prisma.resourceArticle.findMany({
        where: { status: "PUBLISHED", id: { not: article.id }, OR: groups },
        select: { title: true, slug: true },
        orderBy: [{ publishedAt: "desc" }, { id: "asc" }],
        take: 3,
      })
    : [];
  const origin = siteOrigin();
  const json = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.summary,
    author: { "@type": "Person", name: article.author },
    dateModified: article.updatedAt.toISOString(),
    ...(article.publishedAt ? { datePublished: article.publishedAt.toISOString() } : {}),
    ...(origin ? { "@id": `${origin}/resources/${article.slug}` } : {}),
  };
  return (
    <main className="mx-auto max-w-4xl px-4 py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={structuredData(json)} />
      <Link href="/resources" className="text-blue-700">
        Resources
      </Link>
      <h1 className="mt-5 text-4xl font-bold text-slate-900">{article.title}</h1>
      <p className="mt-4 text-slate-600">{article.summary}</p>
      <p className="mt-4 text-sm text-slate-500">
        {article.author} · {article.updatedAt.toISOString().slice(0, 10)}
      </p>
      <div className="mt-8 whitespace-pre-wrap leading-7 text-slate-800">{article.body}</div>
      {article.source && <p className="mt-8 text-sm">Source: {article.source}</p>}
      {article.product?.isPublished && !article.product.isDemo && (
        <Link
          className="mt-8 inline-block text-blue-700"
          href={`/products/${article.product.slug}`}
        >
          {article.product.name}
        </Link>
      )}
      {related.length > 0 && (
        <section className="mt-10">
          <h2 className="text-xl font-semibold">
            <FinalUiText k={"Related resources"} />
          </h2>
          <ul className="mt-3 space-y-2">
            {related.map((item) => (
              <li key={item.slug}>
                <Link className="text-blue-700" href={`/resources/${item.slug}`}>
                  {item.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
