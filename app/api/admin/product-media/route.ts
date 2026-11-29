import { mediaPath } from "@/lib/media-path";
import { boundedBody } from "@/lib/bounded-body";

import { randomUUID } from "node:crypto";
import {
  mkdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";

import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import sharp from "sharp";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 8 * 1024 * 1024;
const MAX_REQUEST_BYTES = 9 * 1024 * 1024;
const MAX_PIXELS = 20_000_000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const IMAGE_PATH_RE =
  /^\/product-images\/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp|avif)$/i;

const GENERATED_IMAGE_RE =
  /^\/product-images\/gr-[0-9a-f-]{36}\.webp$/i;

const PDF_PATH_RE =
  /^product-datasheets\/[0-9a-f-]{36}\.pdf$/i;

function json(
  value: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function checkAdmin(
  request: Request
): Promise<NextResponse | null> {
  if (process.env.NODE_ENV === "production") {
    return json(
      {
        success: false,
        error:
          "Local media management is disabled in production. Configure durable object storage first.",
      },
      503
    );
  }

  const origin = request.headers.get("origin");

  try {
    if (
      !origin ||
      new URL(origin).origin !==
        new URL(process.env.BETTER_AUTH_URL || request.url).origin
    ) {
      return json(
        { success: false, error: "Invalid origin." },
        403
      );
    }
  } catch {
    return json(
      { success: false, error: "Invalid origin." },
      403
    );
  }

  try {
    const session = await auth.api.getSession({
      headers: request.headers,
    });

    if (!session || session.user.banned) {
      return json(
        {
          success: false,
          error: "Administrator login required.",
        },
        401
      );
    }

    const roles = String(
      session.user.role ?? ""
    )
      .split(",")
      .map((role) => role.trim());

    if (!roles.includes("admin")) {
      return json(
        {
          success: false,
          error: "Administrator access required.",
        },
        403
      );
    }

    return null;
  } catch {
    return json(
      {
        success: false,
        error: "Unable to verify login.",
      },
      503
    );
  }
}

function refreshProduct(slug: string) {
  revalidatePath("/admin/products");
  revalidatePath("/products");
  revalidatePath(`/products/${slug}`);
}

function readId(value: unknown): string | null {
  return typeof value === "string" &&
    UUID_RE.test(value)
    ? value
    : null;
}

async function readJson(
  request: Request
): Promise<Record<string, unknown> | null> {
  const length = Number(
    request.headers.get("content-length") ?? "0"
  );

  if (
    !Number.isFinite(length) ||
    length > 4096
  ) {
    return null;
  }

  try {
    const limited = await boundedBody(request, 4096);
    if (!limited) return null;
    const body: unknown = await limited.json();

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return null;
    }

    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function getDraft(productId: string) {
  return prisma.product.findFirst({
    where: {
      id: productId,
      isPublished: false,
    },
    select: {
      id: true,
      slug: true,
      imageUrl: true,
    },
  });
}

/**
 * Upload image or PDF to a draft product.
 */
export async function POST(request: Request) {
  const denied = await checkAdmin(request);
  if (denied) return denied;

  const length = Number(
    request.headers.get("content-length") ?? "0"
  );

  if (
    !Number.isFinite(length) ||
    length <= 0 ||
    length > MAX_REQUEST_BYTES
  ) {
    return json(
      {
        success: false,
        error: "Upload exceeds the request limit.",
      },
      413
    );
  }

  let form: FormData;

  try {
    const body = await boundedBody(request, MAX_REQUEST_BYTES);
    if (!body) return json({ success: false, error: "Upload is too large." }, 413);
    form = await body.formData();
  } catch {
    return json(
      {
        success: false,
        error: "Unable to read upload.",
      },
      400
    );
  }

  const productId = readId(form.get("productId"));
  const kind = form.get("kind");
  const file = form.get("file");

  if (
    !productId ||
    (kind !== "IMAGE" && kind !== "DATASHEET") ||
    !(file instanceof File)
  ) {
    return json(
      {
        success: false,
        error: "Invalid product, media type or file.",
      },
      400
    );
  }

  const draft = await getDraft(productId);

  if (!draft) {
    return json(
      {
        success: false,
        error: "Draft product not found.",
      },
      404
    );
  }

  const maxSize =
    kind === "IMAGE"
      ? MAX_IMAGE_BYTES
      : MAX_PDF_BYTES;

  if (file.size === 0 || file.size > maxSize) {
    return json(
      {
        success: false,
        error:
          kind === "IMAGE"
            ? "Image must be under 5 MB."
            : "PDF must be under 8 MB.",
      },
      413
    );
  }

  const originalName = basename(file.name)
    .replace(/[\r\n]/g, "")
    .slice(0, 180);

  let bytes: Buffer;
  let relativePath: string;
  let absolutePath: string;
  let mimeType: string;

  try {
    const input = Buffer.from(
      await file.arrayBuffer()
    );

    if (kind === "IMAGE") {
      if (
        ![
          "image/jpeg",
          "image/png",
          "image/webp",
        ].includes(file.type)
      ) {
        return json(
          {
            success: false,
            error: "Use JPG, PNG or WebP.",
          },
          415
        );
      }

      const metadata = await sharp(input, {
        limitInputPixels: MAX_PIXELS,
        failOn: "error",
      }).metadata();

      if (
        !metadata.width ||
        !metadata.height ||
        !["jpeg", "png", "webp"].includes(
          metadata.format
        ) ||
        metadata.width * metadata.height >
          MAX_PIXELS
      ) {
        throw new Error("INVALID_IMAGE");
      }

      bytes = await sharp(input, {
        limitInputPixels: MAX_PIXELS,
        failOn: "error",
      })
        .rotate()
        .resize({
          width: 1600,
          height: 1600,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();

      relativePath =
        `/product-images/gr-${randomUUID()}.webp`;

      absolutePath = mediaPath(relativePath.slice(1), true);

      mimeType = "image/webp";
    } else {
      if (
        file.type !== "application/pdf" ||
        !file.name.toLowerCase().endsWith(".pdf") ||
        !/^%PDF-(?:1\.[0-7]|2\.0)/.test(input.subarray(0, 8).toString("ascii")) ||
        !input.subarray(-1024).toString("latin1").trimEnd().endsWith("%%EOF")
      ) {
        return json(
          {
            success: false,
            error: "Select a valid PDF file.",
          },
          415
        );
      }

      bytes = input;

      relativePath =
        `product-datasheets/${randomUUID()}.pdf`;

      absolutePath = mediaPath(relativePath, true);

      mimeType = "application/pdf";
    }
  } catch {
    return json(
      {
        success: false,
        error: "Unable to process this file.",
      },
      400
    );
  }

  let written = false;

  try {
    await mkdir(
      join(absolutePath, ".."),
      { recursive: true }
    );

    await writeFile(absolutePath, bytes, {
      flag: "wx",
    });

    written = true;

    const media = await prisma.$transaction(
      async (tx) => {
        const lock = await tx.product.updateMany({
          where: {
            id: productId,
            isPublished: false,
          },
          data: {
            updatedAt: new Date(),
          },
        });

        if (lock.count !== 1) {
          throw new Error("NOT_DRAFT");
        }

        const current = await tx.product.findUniqueOrThrow({
          where: { id: productId },
          select: { imageUrl: true },
        });

        const last = await tx.productMedia.aggregate({
          where: { productId, kind },
          _max: { sortOrder: true },
        });

        const created = await tx.productMedia.create({
          data: {
            productId,
            kind,
            path: relativePath,
            originalName,
            mimeType,
            sizeBytes: bytes.length,
            sortOrder:
              (last._max.sortOrder ?? -1) + 1,
          },
        });

        if (
          kind === "IMAGE" &&
          !current.imageUrl
        ) {
          await tx.product.update({
            where: { id: productId },
            data: { imageUrl: relativePath },
          });
        }

        return created;
      }
    );

    refreshProduct(draft.slug);

    return json(
      {
        success: true,
        message: "Media uploaded successfully.",
        media,
      },
      201
    );
  } catch (error) {
    if (written) {
      await unlink(absolutePath).catch(
        () => undefined
      );
    }

    return json(
      {
        success: false,
        error:
          error instanceof Error &&
          error.message === "NOT_DRAFT"
            ? "Product is no longer a draft."
            : "Unable to save media. Check the database and local storage.",
      },
      409
    );
  }
}

/**
 * Update media ordering, cover or legacy image.
 */
export async function PATCH(request: Request) {
  const denied = await checkAdmin(request);
  if (denied) return denied;

  const body = await readJson(request);

  const productId = readId(body?.productId);
  const action = body?.action;

  if (!productId) {
    return json(
      { success: false, error: "Invalid product." },
      400
    );
  }

  try {
    const response = await prisma.$transaction(async tx => {
      const drafts = await tx.$queryRaw<{ slug: string; imageUrl: string | null }[]>`
        SELECT slug, "imageUrl" FROM products WHERE id = ${productId}::uuid AND NOT "isPublished" FOR UPDATE
      `;
      const draft = drafts[0];
      if (!draft) return json({ success: false, error: "Draft product not found." }, 404);

      if (action === "clear-cover") {
        await tx.product.update({
          where: { id: productId },
          data: { imageUrl: null },
        });


        return json({ success: true });
      }

      if (action === "import-cover") {
        if (
          !draft.imageUrl ||
          !IMAGE_PATH_RE.test(draft.imageUrl)
        ) {
          return json(
            {
              success: false,
              error: "No valid current main image.",
            },
            400
          );
        }

        const existing =
          await tx.productMedia.findFirst({
            where: {
              productId,
              kind: "IMAGE",
              path: draft.imageUrl,
            },
          });

        if (existing) {
          return json({
            success: true,
            media: existing,
          });
        }

        const filePath = mediaPath(draft.imageUrl.slice(1), false);

        const info = await stat(filePath);

        if (!info.isFile()) {
          throw new Error("MISSING_FILE");
        }

        const last =
          await tx.productMedia.aggregate({
            where: {
              productId,
              kind: "IMAGE",
            },
            _max: { sortOrder: true },
          });

        const extension =
          draft.imageUrl.split(".").pop()?.toLowerCase();

        const mimeType =
          extension === "png"
            ? "image/png"
            : extension === "jpg" ||
                extension === "jpeg"
              ? "image/jpeg"
              : extension === "avif"
                ? "image/avif"
                : "image/webp";

        const media = await tx.productMedia.create({
          data: {
            productId,
            kind: "IMAGE",
            path: draft.imageUrl,
            originalName: basename(draft.imageUrl),
            mimeType,
            sizeBytes: info.size,
            sortOrder:
              (last._max.sortOrder ?? -1) + 1,
          },
        });


        return json({ success: true, media });
      }

      const mediaId = readId(body?.mediaId);

      if (!mediaId) {
        return json(
          { success: false, error: "Invalid media ID." },
          400
        );
      }

      const media =
        await tx.productMedia.findFirst({
          where: {
            id: mediaId,
            productId,
          },
        });

      if (!media) {
        return json(
          { success: false, error: "Media not found." },
          404
        );
      }

      if (action === "set-cover") {
        if (media.kind !== "IMAGE") {
          return json(
            {
              success: false,
              error: "Only images can become the cover.",
            },
            400
          );
        }

        await tx.product.update({
          where: { id: productId },
          data: { imageUrl: media.path },
        });


        return json({ success: true });
      }

      if (action === "move") {
        const direction = body?.direction;

        if (
          direction !== "up" &&
          direction !== "down"
        ) {
          return json(
            {
              success: false,
              error: "Invalid move direction.",
            },
            400
          );
        }

        const siblings =
          await tx.productMedia.findMany({
            where: {
              productId,
              kind: media.kind,
            },
            orderBy: [
              { sortOrder: "asc" },
              { createdAt: "asc" },
              { id: "asc" },
            ],
          });

        const index = siblings.findIndex(
          (item) => item.id === mediaId
        );

        const nextIndex =
          index + (direction === "up" ? -1 : 1);

        if (
          index < 0 ||
          nextIndex < 0 ||
          nextIndex >= siblings.length
        ) {
          return json({ success: true });
        }

        const ordered = [...siblings];

        [
          ordered[index],
          ordered[nextIndex],
        ] = [
          ordered[nextIndex],
          ordered[index],
        ];

        await Promise.all(
          ordered.map((item, position) =>
            tx.productMedia.update({
              where: { id: item.id },
              data: { sortOrder: position },
            })
          )
        );


        return json({ success: true });
      }

      return json(
        { success: false, error: "Unknown action." },
        400
      );
    });
    if (response.ok) revalidatePath("/admin/products");
    return response;
  } catch {
    return json(
      {
        success: false,
        error: "Unable to update product media.",
      },
      500
    );
  }
}

/**
 * Delete a media record and its file if unused.
 */
export async function DELETE(request: Request) {
  const denied = await checkAdmin(request);
  if (denied) return denied;

  const body = await readJson(request);

  const productId = readId(body?.productId);
  const mediaId = readId(body?.mediaId);

  if (!productId || !mediaId) {
    return json(
      { success: false, error: "Invalid media request." },
      400
    );
  }

  const draft = await getDraft(productId);

  if (!draft) {
    return json(
      { success: false, error: "Draft product not found." },
      404
    );
  }

  const media = await prisma.productMedia.findFirst({
    where: {
      id: mediaId,
      productId,
    },
  });

  if (!media) {
    return json(
      { success: false, error: "Media not found." },
      404
    );
  }

  try {
    await prisma.$transaction(async (tx) => {
      const current = await tx.$queryRaw<{ imageUrl: string | null }[]>`
        SELECT "imageUrl" FROM products WHERE id = ${productId}::uuid AND NOT "isPublished" FOR UPDATE
      `;
      if (!current.length) throw new Error("NOT_DRAFT");
      await tx.productMedia.delete({
        where: { id: mediaId },
      });

      if (
        media.kind === "IMAGE" &&
        current[0].imageUrl === media.path
      ) {
        const replacement =
          await tx.productMedia.findFirst({
            where: {
              productId,
              kind: "IMAGE",
            },
            orderBy: [
              { sortOrder: "asc" },
              { createdAt: "asc" },
            ],
          });

        await tx.product.update({
          where: { id: productId },
          data: {
            imageUrl: replacement?.path ?? null,
          },
        });
      }
    });

    const remainingMedia =
      await prisma.productMedia.count({
        where: { path: media.path },
      });

    const remainingCovers =
      await prisma.product.count({
        where: { imageUrl: media.path },
      });

    if (
      remainingMedia === 0 &&
      remainingCovers === 0
    ) {
      if (
        media.kind === "IMAGE" &&
        GENERATED_IMAGE_RE.test(media.path)
      ) {
        const path = mediaPath(media.path.slice(1), false);

        await unlink(path).catch(() => undefined);
      }

      if (
        media.kind === "DATASHEET" &&
        PDF_PATH_RE.test(media.path)
      ) {
        const path = mediaPath(media.path, false);

        await unlink(path).catch(() => undefined);
      }
    }

    refreshProduct(draft.slug);
    return json({ success: true });
  } catch {
    return json(
      {
        success: false,
        error: "Unable to delete media.",
      },
      500
    );
  }
}
