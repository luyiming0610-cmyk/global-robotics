import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
async function Preview({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("marketing.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const article = await prisma.resourceArticle.findUnique({ where: { id } });
  if (!article) notFound();
  return (
    <main className="mx-auto max-w-4xl p-8">
      <p>{article.status}</p>
      <h1 className="mt-4 text-4xl font-bold">{article.title}</h1>
      <p className="mt-4">{article.summary}</p>
      <p className="mt-4 text-sm">{article.author}</p>
      <div className="mt-8 whitespace-pre-wrap leading-7">{article.body}</div>
      {article.source && (
        <p className="mt-8">
          <AdminUiText k={"Source:"} /> {article.source}
        </p>
      )}
    </main>
  );
}
export default function Page(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense
      fallback={
        <p role="status">
          <AdminUiText k={"Loading…"} />
        </p>
      }
    >
      <Preview {...props} />
    </Suspense>
  );
}
