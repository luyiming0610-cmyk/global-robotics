
import { connection, NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";

/**
 * Global Robotics - Public Product API
 *
 * GET /api/products
 *
 * Returns published, non-demo products only.
 *
 * Future consumers:
 * - B2B RFQ product selection
 * - Product recommendation assistant
 * - B2C storefront
 * - External integrations
 *
 * Draft products and demonstration products
 * must never be exposed by this endpoint.
 */

const PAGE_SIZE = 200;

export async function GET(request?: Request) {
  await connection();
  try {
    const cursor = request && new URL(request.url).searchParams.get("cursor");
    if (cursor && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor)) {
      return NextResponse.json({ success: false, message: "Invalid catalog cursor." }, { status: 400 });
    }
    const rows = await prisma.product.findMany({
      where: {
        isPublished: true,
        isDemo: false,
      },

      select: {
        id: true,
        name: true,
        modelCode: true,
        slug: true,
        category: true,
        shortDescription: true,
        featured: true,
      },

      orderBy: [
        {
          featured: "desc",
        },
        {
          name: "asc",
        },
        { id: "asc" },
      ],
      take: PAGE_SIZE + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const products = rows.slice(0, PAGE_SIZE);

    return NextResponse.json(
      {
        success: true,
        count: products.length,
        ...(rows.length > PAGE_SIZE ? { nextCursor: products[PAGE_SIZE - 1].id } : {}),
        products,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error(
      "[Global Robotics] Product API error:",
      error instanceof Error ? error.name : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        message:
          "The product catalog is temporarily unavailable.",
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }
}
