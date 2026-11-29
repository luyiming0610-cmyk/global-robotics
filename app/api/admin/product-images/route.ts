import { mediaPath } from "@/lib/media-path";
import { boundedBody } from "@/lib/bounded-body";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";

import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import sharp from "sharp";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES =
  MAX_IMAGE_BYTES + 128 * 1024;

const MAX_IMAGE_PIXELS = 20_000_000;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const ALLOWED_FORMATS = new Set([
  "jpeg",
  "png",
  "webp",
]);

function respond(
  body: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

/**
 * POST /api/admin/product-images
 *
 * Local development:
 * 1. Authenticate an administrator
 * 2. Validate the product and uploaded image
 * 3. Convert the image to optimized WebP
 * 4. Store it in the configured media directory
 * 5. Update Product.imageUrl in PostgreSQL
 *
 * Production:
 * Disabled until durable cloud storage
 * and operational controls are configured.
 */
export async function POST(
  request: Request
) {
  // Local filesystem uploads are unsuitable
  // for most serverless production platforms.
  if (
    process.env.NODE_ENV === "production"
  ) {
    return respond(
      {
        success: false,
        error:
          "Local image uploads are disabled in production. Configure persistent object storage first.",
      },
      503
    );
  }

  // Authenticate before reading the image body.
  let session;

  try {
    session = await auth.api.getSession({
      headers: request.headers,
    });
  } catch {
    return respond(
      {
        success: false,
        error:
          "Unable to verify administrator session.",
      },
      503
    );
  }

  if (!session || session.user.banned) {
    return respond(
      {
        success: false,
        error: "Authentication required.",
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
    return respond(
      {
        success: false,
        error: "Administrator access required.",
      },
      403
    );
  }

  // Reject cross-origin browser submissions.
  const origin = request.headers.get("origin");

  try {
    if (
      !origin ||
      new URL(origin).origin !==
        new URL(process.env.BETTER_AUTH_URL || request.url).origin
    ) {
      return respond(
        {
          success: false,
          error: "Invalid request origin.",
        },
        403
      );
    }
  } catch {
    return respond(
      {
        success: false,
        error: "Invalid request origin.",
      },
      403
    );
  }

  const contentType =
    request.headers.get("content-type") ?? "";

  if (
    !contentType
      .toLowerCase()
      .startsWith("multipart/form-data;")
  ) {
    return respond(
      {
        success: false,
        error:
          "The request must contain multipart form data.",
      },
      415
    );
  }

  const contentLength = Number(
    request.headers.get("content-length") ??
      "0"
  );

  if (
    !Number.isFinite(contentLength) ||
    contentLength > MAX_REQUEST_BYTES
  ) {
    return respond(
      {
        success: false,
        error: "Upload request is too large.",
      },
      413
    );
  }

  let formData: FormData;

  try {
    const body = await boundedBody(request, MAX_REQUEST_BYTES);
    if (!body) return respond({ success: false, error: "Upload is too large." }, 413);
    formData = await body.formData();
  } catch {
    return respond(
      {
        success: false,
        error: "Unable to read uploaded file.",
      },
      400
    );
  }

  const productId = formData.get("productId");
  const image = formData.get("image");

  if (
    typeof productId !== "string" ||
    !UUID_PATTERN.test(productId)
  ) {
    return respond(
      {
        success: false,
        error: "Invalid product identifier.",
      },
      400
    );
  }

  if (!(image instanceof File)) {
    return respond(
      {
        success: false,
        error: "Please select an image file.",
      },
      400
    );
  }

  if (
    image.size === 0 ||
    image.size > MAX_IMAGE_BYTES
  ) {
    return respond(
      {
        success: false,
        error:
          "Image size must be between 1 byte and 5 MB.",
      },
      413
    );
  }

  if (!ALLOWED_TYPES.has(image.type)) {
    return respond(
      {
        success: false,
        error:
          "Only JPG, PNG and WebP images are supported.",
      },
      415
    );
  }

  let product;

  try {
    product = await prisma.product.findUnique({
      where: {
        id: productId,
      },
      select: {
        id: true,
        slug: true,
        isPublished: true,
      },
    });
  } catch {
    return respond(
      {
        success: false,
        error: "Unable to load product record.",
      },
      503
    );
  }

  if (!product) {
    return respond(
      {
        success: false,
        error: "Product not found.",
      },
      404
    );
  }

  if (product.isPublished) {
    return respond(
      {
        success: false,
        error:
          "Unpublish this product before replacing its main image.",
      },
      409
    );
  }

  // Decode and re-encode the uploaded image.
  // Do not trust the extension or MIME alone.
  let optimizedImage: Buffer;

  try {
    const input = Buffer.from(
      await image.arrayBuffer()
    );

    const metadata = await sharp(input, {
      failOn: "error",
      limitInputPixels: MAX_IMAGE_PIXELS,
    }).metadata();

    if (
      !metadata.width ||
      !metadata.height ||
      !ALLOWED_FORMATS.has(
        metadata.format
      ) ||
      metadata.width * metadata.height >
        MAX_IMAGE_PIXELS
    ) {
      return respond(
        {
          success: false,
          error:
            "Unsupported or oversized image dimensions.",
        },
        400
      );
    }

    optimizedImage = await sharp(input, {
      failOn: "error",
      limitInputPixels: MAX_IMAGE_PIXELS,
    })
      .rotate()
      .resize({
        width: 1600,
        height: 1600,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({
        quality: 82,
        effort: 4,
      })
      .toBuffer();
  } catch {
    return respond(
      {
        success: false,
        error:
          "The selected file is not a valid supported image.",
      },
      400
    );
  }

  const filename =
    `gr-${randomUUID()}.webp`;

  const publicPath = "/product-images/" + filename;
  const filePath = mediaPath(publicPath.slice(1), true);
  const imageDirectory = dirname(filePath);

  let fileCreated = false;

  try {
    await mkdir(imageDirectory, {
      recursive: true,
    });

    // Never overwrite an existing image.
    await writeFile(
      filePath,
      optimizedImage,
      { flag: "wx" }
    );

    fileCreated = true;

    // Repeat the draft check during update
    // in case publication status changed.
    const result =
      await prisma.product.updateMany({
        where: {
          id: productId,
          isPublished: false,
        },
        data: {
          imageUrl: publicPath,
        },
      });

    if (result.count !== 1) {
      await unlink(filePath).catch(
        () => undefined
      );

      return respond(
        {
          success: false,
          error:
            "The product could not be updated. Check that it is still a draft.",
        },
        409
      );
    }

    revalidatePath("/admin/products");
    revalidatePath("/products");
    revalidatePath(
      `/products/${product.slug}`
    );

    return respond(
      {
        success: true,
        message:
          "Image uploaded and linked to the product.",
        imageUrl: publicPath,
        originalBytes: image.size,
        optimizedBytes:
          optimizedImage.length,
      },
      201
    );
  } catch (error) {
    if (fileCreated) {
      await unlink(filePath).catch(
        () => undefined
      );
    }

    console.error(
      "[Product image upload]",
      error instanceof Error
        ? error.name
        : "Unknown error"
    );

    return respond(
      {
        success: false,
        error:
          "Unable to save the image. Check database and local filesystem permissions.",
      },
      500
    );
  }
}
