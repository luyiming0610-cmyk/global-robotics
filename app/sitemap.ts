import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { prisma } from "@/lib/prisma";
import { siteOrigin } from "@/lib/site-seo";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const origin = siteOrigin();
  if (!origin) return [];
  const products = await prisma.product.findMany({ where: { isPublished: true, isDemo: false },
    select: { slug: true, updatedAt: true }, orderBy: { slug: "asc" } });
  return [...["/", "/products", "/solutions", "/industries", "/about", "/contact", "/privacy"].map(path => ({ url: origin + path })),
    ...products.map(p => ({ url: origin + "/products/" + encodeURIComponent(p.slug), lastModified: p.updatedAt }))];
}
