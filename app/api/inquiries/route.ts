import { connection } from "next/server";
import { queueNotice } from "@/lib/mail-events";
import { createHash } from "node:crypto";

import { boundedBody } from "@/lib/bounded-body";
import { clientSlot, consumeBudget, subjectSlot } from "@/lib/request-budget";
import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { formatRfqReference } from "@/lib/rfq-reference";

const MAX_REQUEST_BYTES = 16000;
const CUSTOM_PRODUCT = "Not sure yet";

function readText(
  data: Record<string, unknown>,
  key: string
): string {
  const value = data[key];

  return typeof value === "string"
    ? value.trim()
    : "";
}

function validLength(
  value: string,
  min: number,
  max: number
): boolean {
  return (
    value.length >= min &&
    value.length <= max
  );
}

function validEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    email
  );
}

function acceptingInquiries() {
  if (process.env.NODE_ENV !== "production") return true;
  const url = process.env.BETTER_AUTH_URL;
  return process.env.PRODUCTION_RFQ_ENABLED === "true" && !!url && URL.canParse(url) && new URL(url).protocol === "https:";
}

export async function GET() {
  await connection();
  return NextResponse.json({ accepting: acceptingInquiries() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(
  request: Request
) {
  if (!acceptingInquiries()) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Inquiry submission is not enabled in production yet.",
      },
      { status: 503 }
    );
  }

  try {
    const origin = request.headers.get("origin");
    if ((!origin && process.env.NODE_ENV === "production") || origin && origin !== new URL(process.env.BETTER_AUTH_URL || request.url).origin) {
      return NextResponse.json({ success: false, error: "Invalid request origin." }, { status: 403 });
    }
    if (process.env.NODE_ENV === "production" &&
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return NextResponse.json({ success: false, error: "Expected JSON." }, { status: 415 });
    }
    if (!await consumeBudget(prisma, "rfq:requests", 240, 60) ||
        !await consumeBudget(prisma, "rfq:source:" + clientSlot(request), 90, 60)) {
      return NextResponse.json({ success: false, error: "Too many requests." }, { status: 429, headers: { "Retry-After": "60" } });
    }
    const body = await boundedBody(request, MAX_REQUEST_BYTES);
    if (!body) return NextResponse.json({ success: false, error: "Request body is too large." }, { status: 413 });
    const rawBody = await body.text();

    let parsed: unknown;

    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        {
          success: false,
          error:
            "Invalid JSON body.",
        },
        { status: 400 }
      );
    }

    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Expected a JSON object.",
        },
        { status: 400 }
      );
    }

    const data =
      parsed as Record<string, unknown>;

    if ((data.website !== undefined && data.website !== "") ||
        Object.values(data).some(value => typeof value === "string" && value.includes("\u0000"))) {
      return NextResponse.json({ success: false, error: "Invalid inquiry." }, { status: 400 });
    }
    // Purchasing requirements.
    const productModel =
      readText(data, "product");

    const application =
      readText(data, "application");

    const industry =
      readText(data, "industry");

    const timeline =
      readText(data, "timeline");

    const message =
      readText(data, "message");

    // Buyer details.
    const companyName =
      readText(data, "company");

    const contactName =
      readText(data, "contact");

    const email =
      readText(data, "email");

    const phone =
      readText(data, "phone");

    const country =
      readText(data, "country");

    const rawQuantity = data.quantity;

    const quantity =
      typeof rawQuantity === "string" ||
      typeof rawQuantity === "number"
        ? Number(rawQuantity)
        : NaN;

    // Required fields.
    if (
      !validLength(
        companyName,
        1,
        150
      ) ||
      !validLength(
        contactName,
        1,
        120
      ) ||
      !validLength(
        country,
        1,
        100
      ) ||
      !validLength(
        application,
        10,
        5000
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Please provide valid company, contact, country and project requirements.",
        },
        { status: 400 }
      );
    }

    // Email validation.
    if (
      !validLength(
        email,
        1,
        254
      ) ||
      !validEmail(email)
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Please provide a valid business email.",
        },
        { status: 400 }
      );
    }

    // Quantity validation.
    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 1000000
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Quantity must be a whole number between 1 and 1000000.",
        },
        { status: 400 }
      );
    }

    // Optional field limits.
    if (
      phone.length > 40 ||
      industry.length > 120 ||
      timeline.length > 80 ||
      message.length > 5000 ||
      productModel.length > 100
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "One or more fields are too long.",
        },
        { status: 400 }
      );
    }

    if (!productModel) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Please select a published product or a custom project.",
        },
        { status: 400 }
      );
    }

    const productId = data.productId;
    if (productId !== undefined && (typeof productId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId) ||
      productModel === CUSTOM_PRODUCT)) {
      return NextResponse.json({ success: false, error: "Invalid product selection." }, { status: 400 });
    }
    const submissionKey = request.headers.get("Idempotency-Key")?.toLowerCase();
    if (!submissionKey || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(submissionKey)) {
      return NextResponse.json({ success: false, error: "A valid submission key is required." }, { status: 400 });
    }
    const submissionHash = createHash("sha256").update(JSON.stringify([
      productModel, quantity, application, industry, timeline, message,
      companyName, contactName, email, phone, country,
      ...(productId ? [productId] : []),
    ])).digest("hex");

    const outcome = await prisma.$transaction(async (tx) => {
      // Serialize matching keys before lookup. The unique index protects other writers.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${submissionKey}, 0))`;
      const previous = await tx.inquiry.findUnique({
        where: { submissionKey },
        select: { submissionHash: true, referenceSeq: true, createdAt: true },
      });
      if (previous) {
        if (previous.submissionHash !== submissionHash) {
          return { error: "Submission key conflicts with this request.", code: 409 } as const;
        }
        return { inquiry: previous, code: 200 } as const;
      }

      if (!await consumeBudget(tx, "rfq:buyer:" + subjectSlot(email.toLowerCase()), 12, 3600)) {
        return { error: "Too many inquiries. Please try later.", code: 429 } as const;
      }
      // A custom project is allowed even when
      // there is no matching catalog product.
      const isCustomProject =
        productModel === CUSTOM_PRODUCT;

      // Validate catalog products against the
      // actual database, never a client list.
      // Hold a shared row lock until commit so withdrawal and new RFQs have a defined order.
      const matches = isCustomProject ? [] : await tx.$queryRaw<
        { id: string; modelCode: string; name: string }[]
      >`
        SELECT id, "modelCode", name FROM products
        WHERE "isPublished" AND NOT "isDemo"
          AND (${productId ?? null}::uuid IS NULL OR id = ${productId ?? null}::uuid)
          AND (lower("modelCode") = lower(${productModel}) OR (${productId ?? null}::uuid IS NULL AND lower(slug) = lower(${productModel})))
        LIMIT 2 FOR SHARE
      `;
      const selectedProduct = matches.length === 1 ? matches[0] : null;

      if (
        !isCustomProject &&
        !selectedProduct
      ) {
        return { error: "This product is unavailable or has not been published.", code: 400 } as const;
      }
      const company =
        await tx.company.create({
          data: {
            name: companyName,
            country,
          },
        });

      const contact =
        await tx.contact.create({
          data: {
            companyId: company.id,
            fullName: contactName,
            email,
            phone:
              phone || null,
          },
        });

      const inquiry = await tx.inquiry.create({
        data: {
          companyId: company.id,
          submissionKey,
          submissionHash,
          contactId: contact.id,
          industry:
            industry || null,
          purchaseTimeline:
            timeline || null,
          application,
          message:
            message || null,
          source: process.env.NODE_ENV === "production" ? "WEBSITE" : "WEBSITE_DEMO",

          items: {
            create: [
              {
                modelSnapshot:
                  selectedProduct?.modelCode ??
                  CUSTOM_PRODUCT,

                productNameSnapshot:
                  selectedProduct?.name ??
                  "Custom Automation Project",

                quantity,

                ...(selectedProduct
                  ? {
                      product: {
                        connect: {
                          id: selectedProduct.id,
                        },
                      },
                    }
                  : {}),
              },
            ],
          },
        },

        select: {
          id: true,
          referenceSeq: true,
          createdAt: true,
        },
      });
      const reference = formatRfqReference(inquiry.referenceSeq, inquiry.createdAt);
      await queueNotice(tx, "rfq-admin", inquiry.id, reference);
      await queueNotice(tx, "rfq-receipt", inquiry.id, reference, email);
      return { inquiry, code: 201 } as const;
    }, { isolationLevel: "ReadCommitted" });

    if (!outcome.inquiry) {
      return NextResponse.json({ success: false, error: outcome.error }, { status: outcome.code, headers: outcome.code === 429 ? { "Retry-After": "3600" } : undefined });
    }
    const { inquiry } = outcome;
    const referenceNumber =
      formatRfqReference(
        inquiry.referenceSeq,
        inquiry.createdAt
      );

    return NextResponse.json(
      {
        success: true,
        referenceNumber,
        status: "NEW",
        createdAt:
          inquiry.createdAt,
        message:
          "Inquiry received.",
      },
      {
        status: outcome.code,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error(
      "[Global Robotics] RFQ submission failed:",
      error instanceof Error
        ? error.name
        : "Unknown error"
    );

    return NextResponse.json(
      {
        success: false,
        error:
          "Unable to submit your inquiry. Please try again.",
      },
      { status: 500 }
    );
  }
}
