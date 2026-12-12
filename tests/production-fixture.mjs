// Piped into the isolated candidate web container by production-business.mjs.
// Never run against a persistent or customer database.
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { prisma } from "./lib/prisma.ts";

const action = process.env.GR_FIXTURE_ACTION;
const prefix = process.env.GR_TEST_PREFIX;
if (!/^p17[a-f0-9]{12}$/.test(prefix || "")) throw new Error("Isolated fixture prefix required");
const email = `${prefix}@example.invalid`;
const reviewerEmail = `${prefix}-review@example.invalid`;
const slug = `${prefix}-robot`;
try {
  const database = new URL(process.env.DATABASE_URL || "");
  if (
    database.hostname !== "db" ||
    database.pathname !== "/robotics" ||
    database.username !== "robotics_app"
  ) {
    throw new Error("Isolated fixture database required");
  }
  const [identity] = await prisma.$queryRaw`
    SELECT current_database() AS name, current_user AS username
  `;
  if (
    identity.name !== "robotics" ||
    identity.username !== "robotics_app"
  ) {
    throw new Error("Fixture database identity mismatch");
  }
  if (action === "setup") {
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: "rc@example.invalid" } });
    await prisma.user.update({ where: { id: admin.id }, data: { quotationApprovalRole: "REQUESTER" } });
    const reviewer = await prisma.user.create({ data: {
      id: randomUUID(), name: "P17 reviewer", email: reviewerEmail,
      role: "admin", quotationApprovalRole: "REVIEWER", emailVerified: true,
    } });
    await prisma.account.create({ data: {
      id: randomUUID(), userId: reviewer.id, accountId: reviewer.id,
      providerId: "credential", password: await hashPassword(process.env.GR_TEST_PASSWORD),
    } });
    const limited = await prisma.user.create({ data: {
      id: randomUUID(), name: "P17 limited", email, role: "sales", emailVerified: true,
    } });
    await prisma.account.create({ data: {
      id: randomUUID(), userId: limited.id, accountId: limited.id,
      providerId: "credential", password: await hashPassword(process.env.GR_TEST_PASSWORD),
    } });
    const product = await prisma.product.create({ data: {
      slug, modelCode: `${prefix.toUpperCase()}-1`, name: "P17 synthetic robot",
      category: "robotic-arms", isPublished: true, isDemo: false,
    } });
    console.log(JSON.stringify({ productId: product.id, slug, model: product.modelCode, reviewerEmail, limitedEmail: email }));
  } else if (action === "inspect") {
    const inquiry = await prisma.inquiry.findUniqueOrThrow({
      where: { submissionKey: process.env.GR_TEST_KEY },
      include: { items: true, quotation: { include: {
        revisions: { orderBy: { version: "asc" }, include: { approval: true, customerLink: true } },
      } } },
    });
    const quotation = inquiry.quotation;
    const revision = quotation?.revisions.at(-1);
    const order = quotation ? await prisma.salesOrder.findUnique({ where: { quotationId: quotation.id } }) : null;
    console.log(JSON.stringify({
      inquiryId: inquiry.id, itemCount: inquiry.items.length,
      model: inquiry.items[0]?.modelSnapshot, quoteStatus: quotation?.status ?? null,
      revisionId: revision?.id ?? null, version: revision?.version ?? null,
      approval: revision?.approval?.status ?? null,
      decision: revision?.customerLink?.decision ?? null,
      reason: revision?.customerLink?.reason ?? null,
      decidedAt: revision?.customerLink?.decidedAt ?? null,
      confirmationConsumed: revision?.customerLink ? revision.customerLink.confirmationHash === null : null,
      deliveryRecorded: Boolean(revision?.customerLink?.deliveredAt),
      orderId: order?.id ?? null, orderStatus: order?.status ?? null,
      shipmentReference: order?.shipmentReference ?? null,
    }));
  } else throw new Error("Unknown fixture action");
} finally {
  await prisma.$disconnect();
}
