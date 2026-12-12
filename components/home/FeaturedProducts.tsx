import Link from "next/link";
import ProductArtwork from "@/components/products/ProductArtwork";
import { prisma } from "@/lib/prisma";
import { T } from "@/components/i18n/LanguageProvider";

export default async function FeaturedProducts() {
  const products = await prisma.product.findMany({
    where: { isPublished: true, isDemo: false, featured: true },
    select: { id: true, slug: true, name: true, modelCode: true, imageUrl: true },
    orderBy: { createdAt: "desc" },
    take: 4,
  });
  if (!products.length) return null;
  return (
    <section className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
      <div className="mb-10 flex flex-wrap items-end justify-between gap-5">
        <h2 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl"><T k="Featured Products" /></h2>
        <Link className="font-semibold text-blue-700 hover:text-blue-900" href="/products"><T k="View all products" /> →</Link>
      </div>
      <div className="grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
        {products.map((product) => <Link key={product.id} href={`/products/${product.slug}`} className="group block">
          <ProductArtwork src={product.imageUrl} name={product.name} modelCode={product.modelCode} />
          <div className="border-b border-slate-200 py-5 transition-colors group-hover:border-blue-600">
            <p className="text-sm text-slate-500">{product.modelCode}</p>
            <h3 className="mt-2 text-lg font-semibold text-slate-950 group-hover:text-blue-700">{product.name}</h3>
          </div>
        </Link>)}
      </div>
    </section>
  );
}
