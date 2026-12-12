
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/require-admin";
import ProductMediaManager from "@/components/admin/ProductMediaManager";

async function ProductMediaTools() {
  await requirePermission("products.manage");

  const products = await prisma.product.findMany({
    where: { isPublished: false },
    select: {
      id: true,
      slug: true,
      name: true,
      modelCode: true,
      imageUrl: true,
      isDemo: true,
      media: {
        select: {
          id: true,
          kind: true,
          path: true,
          originalName: true,
          sortOrder: true,
        },
        orderBy: [
          { kind: "asc" },
          { sortOrder: "asc" },
          { createdAt: "asc" },
        ],
      },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  return <ProductMediaManager products={products} />;
}

export default function ProductsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <>
      <Suspense
        fallback={
          <div
            role="status"
            className="bg-blue-50 p-5 text-center text-sm text-slate-600"
          ><AdminUiText k={"Loading media tools..."} /></div>
        }
      >
        <ProductMediaTools />
      </Suspense>

      {children}
    </>
  );
}
