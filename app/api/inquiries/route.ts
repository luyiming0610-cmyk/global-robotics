import { connection } from "next/server";
import { queueNotice } from "@/lib/mail-events";
import { createHash } from "node:crypto";

import { boundedBody } from "@/lib/bounded-body";
import { clientSlot, consumeBudget, subjectSlot } from "@/lib/request-budget";
import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { formatRfqReference } from "@/lib/rfq-reference";
import { MAX_LINE_QUANTITY } from "@/lib/business-limits";
import { validTrafficToken } from "@/lib/traffic-token";
import { randomUUID } from "node:crypto";
import { CpqError } from "@/lib/cpq-configuration";
import { parseRequestedConfiguration, type RequestedConfiguration } from "@/lib/cpq-authoring";
import { verifiedConfiguration } from "@/lib/cpq-public";

const MAX_REQUEST_BYTES = 16000;
const CUSTOM_PRODUCT = "Not sure yet";

function readText(data: Record<string, unknown>, key: string): string {
  const value = data[key];

  return typeof value === "string" ? value.trim() : "";
}

function validLength(value: string, min: number, max: number): boolean {
  return value.length >= min && value.length <= max;
}

function validEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function acceptingInquiries() {
  if (process.env.NODE_ENV !== "production") return true;
  const url = process.env.BETTER_AUTH_URL;
  return (
    process.env.PRODUCTION_RFQ_ENABLED === "true" &&
    !!url &&
    URL.canParse(url) &&
    new URL(url).protocol === "https:"
  );
}

export async function GET() {
  await connection();
  return NextResponse.json(
    { accepting: acceptingInquiries() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!acceptingInquiries()) {
    return NextResponse.json(
      {
        success: false,
        error: "Inquiry submission is not enabled in production yet.",
      },
      { status: 503 },
    );
  }

  try {
    const origin = request.headers.get("origin");
    if (
      (!origin && process.env.NODE_ENV === "production") ||
      (origin && origin !== new URL(process.env.BETTER_AUTH_URL || request.url).origin)
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid request origin." },
        { status: 403 },
      );
    }
    if (
      process.env.NODE_ENV === "production" &&
      request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
    ) {
      return NextResponse.json({ success: false, error: "Expected JSON." }, { status: 415 });
    }
    if (
      !(await consumeBudget(prisma, "rfq:requests", 240, 60)) ||
      !(await consumeBudget(prisma, "rfq:source:" + clientSlot(request), 90, 60))
    ) {
      return NextResponse.json(
        { success: false, error: "Too many requests." },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    }
    const body = await boundedBody(request, MAX_REQUEST_BYTES);
    if (!body)
      return NextResponse.json(
        { success: false, error: "Request body is too large." },
        { status: 413 },
      );
    const rawBody = await body.text();

    let parsed: unknown;

    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid JSON body.",
        },
        { status: 400 },
      );
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        {
          success: false,
          error: "Expected a JSON object.",
        },
        { status: 400 },
      );
    }

    const data = parsed as Record<string, unknown>;

    if (
      (data.website !== undefined && data.website !== "") ||
      Object.values(data).some((value) => typeof value === "string" && value.includes("\u0000"))
    ) {
      return NextResponse.json({ success: false, error: "Invalid inquiry." }, { status: 400 });
    }
    // A multi-line inquiry is one submission; every catalog item is revalidated in the transaction.
    type RequestedItem = {
      productId: string;
      product: string;
      quantity: number;
      requirements: string;
      configuration?: RequestedConfiguration;
    };
    let requestedItems: RequestedItem[] | null = null;
    if (data.items !== undefined) {
      if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > 10)
        return NextResponse.json(
          { success: false, error: "Select up to ten products." },
          { status: 400 },
        );
      const items: RequestedItem[] = [];
      for (const value of data.items) {
        if (!value || typeof value !== "object" || Array.isArray(value))
          return NextResponse.json(
            { success: false, error: "Invalid inquiry item." },
            { status: 400 },
          );
        const item = value as Record<string, unknown>;
        const id = typeof item.productId === "string" ? item.productId.toLowerCase() : "";
        const model = typeof item.product === "string" ? item.product.trim() : "";
        const quantity = typeof item.quantity === "number" ? item.quantity : NaN;
        const requirements =
          typeof item.requirements === "string"
            ? item.requirements.trim()
            : item.requirements === undefined
              ? ""
              : null;
        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) ||
          !model ||
          model.length > 100 ||
          model.includes("\u0000") ||
          !Number.isInteger(quantity) ||
          quantity < 1 ||
          quantity > MAX_LINE_QUANTITY ||
          requirements === null ||
          requirements.length > 1000 ||
          requirements.includes("\u0000") ||
          items.some((existing) => existing.productId === id)
        )
          return NextResponse.json(
            { success: false, error: "Invalid inquiry item." },
            { status: 400 },
          );
        let configuration: RequestedConfiguration | undefined;
        if (item.configuration !== undefined) {
          try {
            configuration = parseRequestedConfiguration(item.configuration);
          } catch {
            return NextResponse.json(
              { success: false, error: "Invalid product configuration." },
              { status: 400 },
            );
          }
        }
        items.push({
          productId: id,
          product: model,
          quantity,
          requirements,
          ...(configuration ? { configuration } : {}),
        });
      }
      requestedItems = items;
    }
    // Purchasing requirements.
    const productModel = requestedItems?.[0].product ?? readText(data, "product");

    const application = readText(data, "application");

    const industry = readText(data, "industry");

    const timeline = readText(data, "timeline");

    const message = readText(data, "message");

    // Buyer details.
    const companyName = readText(data, "company");

    const contactName = readText(data, "contact");

    const email = readText(data, "email");

    const phone = readText(data, "phone");

    const country = readText(data, "country");

    const rawQuantity = data.quantity;

    const quantity =
      requestedItems?.[0].quantity ??
      (typeof rawQuantity === "string" || typeof rawQuantity === "number"
        ? Number(rawQuantity)
        : NaN);

    // Required fields.
    if (
      !validLength(companyName, 1, 150) ||
      !validLength(contactName, 1, 120) ||
      !validLength(country, 1, 100) ||
      !validLength(application, 10, 5000)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Please provide valid company, contact, country and project requirements.",
        },
        { status: 400 },
      );
    }

    // Email validation.
    if (!validLength(email, 1, 254) || !validEmail(email)) {
      return NextResponse.json(
        {
          success: false,
          error: "Please provide a valid business email.",
        },
        { status: 400 },
      );
    }

    // Quantity validation.
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_LINE_QUANTITY) {
      return NextResponse.json(
        {
          success: false,
          error: "Quantity must be a whole number between 1 and 1000000.",
        },
        { status: 400 },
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
          error: "One or more fields are too long.",
        },
        { status: 400 },
      );
    }

    if (!productModel) {
      return NextResponse.json(
        {
          success: false,
          error: "Please select a published product or a custom project.",
        },
        { status: 400 },
      );
    }

    const productId = requestedItems?.[0].productId ?? data.productId;
    if (
      productId !== undefined &&
      (typeof productId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId) ||
        productModel === CUSTOM_PRODUCT)
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid product selection." },
        { status: 400 },
      );
    }
    const submissionKey = request.headers.get("Idempotency-Key")?.toLowerCase();
    if (
      !submissionKey ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(submissionKey)
    ) {
      return NextResponse.json(
        { success: false, error: "A valid submission key is required." },
        { status: 400 },
      );
    }
    const submissionHash = createHash("sha256")
      .update(
        JSON.stringify([
          productModel,
          quantity,
          application,
          industry,
          timeline,
          message,
          companyName,
          contactName,
          email,
          phone,
          country,
          ...(productId ? [productId] : []),
          ...(requestedItems ? [requestedItems] : []),
        ]),
      )
      .digest("hex");
    const trafficVisitor = request.headers.get("X-Traffic-Visitor");
    const trafficSession = request.headers.get("X-Traffic-Session");
    const trafficHash =
      validTrafficToken(trafficVisitor) &&
      trafficSession &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(trafficSession)
        ? createHash("sha256").update(trafficVisitor).digest("hex")
        : null;

    const outcome = await prisma.$transaction(
      async (tx) => {
        // Serialize matching keys before lookup. The unique index protects other writers.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${submissionKey}, 0))`;
        const previous = await tx.inquiry.findUnique({
          where: { submissionKey },
          select: { id: true, submissionHash: true, referenceSeq: true, createdAt: true },
        });
        if (previous) {
          if (previous.submissionHash !== submissionHash) {
            return { error: "Submission key conflicts with this request.", code: 409 } as const;
          }
          return { inquiry: previous, code: 200 } as const;
        }

        if (!(await consumeBudget(tx, "rfq:buyer:" + subjectSlot(email.toLowerCase()), 12, 3600))) {
          return { error: "Too many inquiries. Please try later.", code: 429 } as const;
        }
        // A custom project is allowed even when
        // there is no matching catalog product.
        const isCustomProject = productModel === CUSTOM_PRODUCT;

        // Validate catalog products against the
        // actual database, never a client list.
        // Hold a shared row lock until commit so withdrawal and new RFQs have a defined order.
        const matches =
          requestedItems || isCustomProject
            ? []
            : await tx.$queryRaw<{ id: string; modelCode: string; name: string }[]>`
        SELECT id, "modelCode", name FROM products
        WHERE "isPublished" AND NOT "isDemo"
          AND (${productId ?? null}::uuid IS NULL OR id = ${productId ?? null}::uuid)
          AND (lower("modelCode") = lower(${productModel}) OR (${productId ?? null}::uuid IS NULL AND lower(slug) = lower(${productModel})))
        LIMIT 2 FOR SHARE
      `;
        const selectedProduct = matches.length === 1 ? matches[0] : null;
        const selectedItems: {
          id: string;
          modelCode: string;
          name: string;
          quantity: number;
          requirements: string;
          configuration?: Awaited<ReturnType<typeof verifiedConfiguration>>;
        }[] = [];
        // Same lock as CPQ publication and product administration; acquire before product row locks.
        if (requestedItems?.some((item) => item.configuration))
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;
        if (requestedItems) {
          // Lock rows in a deterministic order, then preserve the customer's input order in snapshots.
          for (const item of [...requestedItems].sort((a, b) =>
            a.productId.localeCompare(b.productId),
          )) {
            const found = await tx.$queryRaw<
              { id: string; modelCode: string; name: string }[]
            >`SELECT id, "modelCode", name FROM products WHERE id = ${item.productId}::uuid AND lower("modelCode") = lower(${item.product}) AND "isPublished" AND NOT "isDemo" FOR SHARE`;
            if (found.length !== 1)
              return {
                error: "This product is unavailable or has not been published.",
                code: 400,
              } as const;
            let configuration: Awaited<ReturnType<typeof verifiedConfiguration>> | undefined;
            if (item.configuration) {
              try {
                configuration = await verifiedConfiguration(
                  tx,
                  item.productId,
                  item.quantity,
                  item.configuration,
                );
              } catch (error) {
                if (error instanceof CpqError)
                  return {
                    error:
                      "Product configuration is invalid or has changed. Please configure the product again.",
                    code: 400,
                  } as const;
                throw error;
              }
            }
            selectedItems.push({
              ...found[0],
              quantity: item.quantity,
              requirements: item.requirements,
              configuration,
            });
          }
          selectedItems.sort(
            (a, b) =>
              requestedItems!.findIndex((item) => item.productId === a.id) -
              requestedItems!.findIndex((item) => item.productId === b.id),
          );
        }

        if (!requestedItems && !isCustomProject && !selectedProduct) {
          return {
            error: "This product is unavailable or has not been published.",
            code: 400,
          } as const;
        }
        const company = await tx.company.create({
          data: {
            name: companyName,
            country,
          },
        });

        const contact = await tx.contact.create({
          data: {
            companyId: company.id,
            fullName: contactName,
            email,
            phone: phone || null,
          },
        });

        const inquiry = await tx.inquiry.create({
          data: {
            companyId: company.id,
            submissionKey,
            submissionHash,
            contactId: contact.id,
            industry: industry || null,
            purchaseTimeline: timeline || null,
            application,
            message: message || null,
            source: process.env.NODE_ENV === "production" ? "WEBSITE" : "WEBSITE_DEMO",
          },
          select: {
            id: true,
            referenceSeq: true,
            createdAt: true,
          },
        });

        const configuredRows = new Map<
          string,
          NonNullable<(typeof selectedItems)[number]["configuration"]>
        >();
        const inquiryItemsData = requestedItems
          ? selectedItems.map((item) => {
              const id = item.configuration ? randomUUID() : undefined;
              if (id && item.configuration) configuredRows.set(id, item.configuration);
              return {
                ...(id ? { id } : {}),
                inquiryId: inquiry.id,
                productId: item.id,
                modelSnapshot: item.modelCode,
                productNameSnapshot: item.name,
                quantity: item.quantity,
                requirements: item.requirements || null,
              };
            })
          : [
              {
                inquiryId: inquiry.id,
                productId: selectedProduct?.id ?? null,
                modelSnapshot: selectedProduct?.modelCode ?? CUSTOM_PRODUCT,
                productNameSnapshot: selectedProduct?.name ?? "Custom Automation Project",
                quantity,
                requirements: null,
              },
            ];
        await tx.inquiryItem.createMany({ data: inquiryItemsData });
        if (configuredRows.size)
          await tx.cpqInquiryConfiguration.createMany({
            data: [...configuredRows].map(([inquiryItemId, payload]) => ({
              inquiryItemId,
              configurationId: payload.configurationId,
              quantity: payload.quantity,
              payload,
            })),
          });
        const reference = formatRfqReference(inquiry.referenceSeq, inquiry.createdAt);
        await queueNotice(tx, "rfq-admin", inquiry.id, reference);
        await queueNotice(tx, "rfq-receipt", inquiry.id, reference, email);
        if (trafficHash && trafficSession) {
          // A savepoint makes tracking failures non-fatal to the business inquiry.
          await tx.$executeRawUnsafe("SAVEPOINT optional_attribution");
          try {
            const [lock] = await tx.$queryRaw<
              { locked: boolean }[]
            >`SELECT pg_try_advisory_xact_lock(hashtextextended(${trafficHash}, 0)) AS locked`;
            if (!lock?.locked) throw new Error("tracking-unavailable");
            const visitor = await tx.trafficVisitor.findUnique({
              where: { visitorHash: trafficHash },
              select: { revoked: true },
            });
            if (visitor && !visitor.revoked) {
              await tx.trafficAttributionJob.create({
                data: {
                  inquiryId: inquiry.id,
                  visitorHash: trafficHash,
                  sessionId: trafficSession,
                },
              });
              await tx.inquiry.update({
                where: { id: inquiry.id },
                data: { attributionStatus: "PENDING" },
              });
            } else if (visitor?.revoked) {
              await tx.inquiry.update({
                where: { id: inquiry.id },
                data: { attributionStatus: "CANCELLED" },
              });
            }
            await tx.$executeRawUnsafe("RELEASE SAVEPOINT optional_attribution");
          } catch {
            await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT optional_attribution");
            await tx.$executeRawUnsafe("RELEASE SAVEPOINT optional_attribution");
            await tx.inquiry.update({
              where: { id: inquiry.id },
              data: { attributionStatus: "UNAVAILABLE" },
            });
          }
        }
        return { inquiry, code: 201 } as const;
      },
      { isolationLevel: "ReadCommitted" },
    );

    if (!outcome.inquiry) {
      return NextResponse.json(
        { success: false, error: outcome.error },
        {
          status: outcome.code,
          headers: outcome.code === 429 ? { "Retry-After": "3600" } : undefined,
        },
      );
    }
    const { inquiry } = outcome;
    // Optional analytics must neither alter RFQ idempotency nor make an RFQ fail.
    // Only a previously recorded, unrevoked session can be associated.
    if (outcome.code === 201 && trafficHash && trafficSession) {
      try {
        const visitorHash = trafficHash;
        await prisma.$transaction(async (tx) => {
          const [lock] = await tx.$queryRaw<
            { locked: boolean }[]
          >`SELECT pg_try_advisory_xact_lock(hashtextextended(${visitorHash}, 0)) AS locked`;
          if (!lock?.locked) return;
          const visitor = await tx.trafficVisitor.findUnique({
            where: { visitorHash },
            select: { revoked: true },
          });
          const event =
            visitor &&
            !visitor.revoked &&
            (await tx.trafficEvent.findFirst({
              where: {
                visitorHash,
                sessionId: trafficSession,
                kind: "page_view",
                createdAt: { lte: inquiry.createdAt },
              },
              select: { id: true },
            }));
          if (event) {
            await tx.trafficConversion.createMany({
              data: [{ inquiryId: inquiry.id, visitorHash, sessionId: trafficSession }],
              skipDuplicates: true,
            });
            const linked = await tx.trafficConversion.findUnique({
              where: { inquiryId: inquiry.id },
              select: { visitorHash: true, sessionId: true },
            });
            if (linked?.visitorHash === visitorHash && linked.sessionId === trafficSession) {
              await tx.trafficAttributionJob.updateMany({
                where: {
                  inquiryId: inquiry.id,
                  visitorHash,
                  sessionId: trafficSession,
                  status: "PENDING",
                },
                data: { status: "COMPLETED" },
              });
              await tx.inquiry.updateMany({
                where: { id: inquiry.id, attributionStatus: { in: ["PENDING", "UNAVAILABLE"] } },
                data: { attributionStatus: "COMPLETED" },
              });
            }
          }
        });
      } catch {
        /* Analytics is optional; retain the successfully created inquiry. */
      }
    }
    const referenceNumber = formatRfqReference(inquiry.referenceSeq, inquiry.createdAt);

    return NextResponse.json(
      {
        success: true,
        referenceNumber,
        status: "NEW",
        createdAt: inquiry.createdAt,
        message: "Inquiry received.",
      },
      {
        status: outcome.code,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    console.error(
      "[Global Robotics] RFQ submission failed:",
      error instanceof Error ? error.name : "Unknown error",
    );

    return NextResponse.json(
      {
        success: false,
        error: "Unable to submit your inquiry. Please try again.",
      },
      { status: 500 },
    );
  }
}
