
import { readFile } from "node:fs/promises";
import { mediaPath } from "@/lib/media-path";

import { connection, NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

type Context = {
  params: Promise<{
    slug: string;
    id: string;
  }>;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STORED_PDF_RE =
  /^product-datasheets\/[0-9a-f-]{36}\.pdf$/i;

function unavailable() {
  return NextResponse.json(
    { error: "Document not found." },
    {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

export async function GET(
  request: Request,
  { params }: Context
) {
  await connection();

  const { slug, id } = await params;

  if (!slug || !UUID_RE.test(id)) {
    return unavailable();
  }

  const product = await prisma.product.findUnique({
    where: { slug },
    select: {
      id: true,
      isDemo: true,
      isPublished: true,
    },
  });

  if (!product) {
    return unavailable();
  }

  const publiclyAvailable =
    product.isPublished && !product.isDemo;

  if (!publiclyAvailable) {
    const url = new URL(request.url);

    if (url.searchParams.get("preview") !== "1") {
      return unavailable();
    }

    try {
      const session = await auth.api.getSession({
        headers: request.headers,
      });

      const roles = String(
        session?.user.role ?? ""
      )
        .split(",")
        .map((role) => role.trim());

      if (
        !session ||
        session.user.banned ||
        !roles.includes("admin")
      ) {
        return unavailable();
      }
    } catch {
      return unavailable();
    }
  }

  const media = await prisma.productMedia.findFirst({
    where: {
      id,
      productId: product.id,
      kind: "DATASHEET",
    },
  });

  if (!media || !STORED_PDF_RE.test(media.path)) {
    return unavailable();
  }

  try {
    const file = await readFile(
      mediaPath(media.path)
    );

    const downloadName = (
      media.originalName ?? "product-datasheet.pdf"
    )
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 120);

    const safeName = downloadName
      .toLowerCase()
      .endsWith(".pdf")
      ? downloadName
      : `${downloadName}.pdf`;

    return new Response(new Uint8Array(file), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition":
          `attachment; filename="${safeName}"`,
        "Content-Length": String(file.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch {
    return unavailable();
  }
}
