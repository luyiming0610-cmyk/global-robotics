import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const bundled = path.resolve("../postgresql-17.11-5-windows-x64-binaries/pgsql/bin");
const bin = process.env.PG_BIN ?? (existsSync(bundled) ? bundled : "");
const cluster = mkdtempSync(path.join(tmpdir(), "robotics-p1-"));
const data = path.join(cluster, "data");
let startupAttempted = false;
let startupConfirmed = false;
let cleaned = false;
let prisma, POST;
let session = null;
let stopBrowserFixture;
const buyer = { company: "Synthetic Fixture", country: "CN", contact: "Fixture",
  email: "p1@example.invalid", application: "Synthetic requirement", quantity: 1, product: "Not sure yet" };
function pg(command, args) {
  // A Windows server inherits pipe handles from pg_ctl, keeping piped calls open.
  execFileSync(path.join(bin, command), args, { windowsHide: true, stdio: "ignore", timeout: 90000 });
}

function cleanupCluster() {
  if (cleaned) return;
  try {
    stopBrowserFixture?.();
  } catch (error) {
    console.error("Browser fixture cleanup failed", error);
    process.exitCode = 1;
  }
  try {
    if (startupAttempted) {
      if (existsSync(path.join(data, "postmaster.pid"))) {
        try {
          pg("pg_ctl", ["-D", data, "-w", "-t", "15", "stop", "-m", "fast"]);
        } catch {
          // Discardable instance only. A blocked client can delay fast shutdown on Windows.
          if (existsSync(path.join(data, "postmaster.pid"))) {
            pg("pg_ctl", ["-D", data, "-w", "-t", "30", "stop", "-m", "immediate"]);
          }
        }
      } else if (!startupConfirmed) {
        throw new Error("PostgreSQL startup state could not be confirmed");
      }
    }
    // cluster is the private directory returned by mkdtempSync in this worker.
    rmSync(cluster, { recursive: true, force: true, maxRetries: 3 });
    cleaned = true;
  } catch (error) {
    console.error("P1 cleanup incomplete; inspect this run's directory:", cluster);
    throw error;
  }
}

async function exitWithCleanup(code) {
  // Let pending driver I/O finish before synchronously waiting for PostgreSQL.
  try {
    await Promise.race([prisma?.$disconnect(), new Promise(resolve => setTimeout(resolve, 2000))]);
  } catch { /* Cluster shutdown still runs after a driver failure. */ }
  try { cleanupCluster(); } catch { code = 1; }
  process.exit(code);
}
process.once("SIGINT", () => exitWithCleanup(130));
process.once("SIGTERM", () => exitWithCleanup(143));
process.once("exit", () => {
  try { cleanupCluster(); } catch { process.exitCode = 1; }
});
const deadline = setTimeout(() => exitWithCleanup(124), 420000).unref();
before(async () => {
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const password = randomUUID();
  const pwfile = path.join(cluster, "password");
  writeFileSync(pwfile, password, { mode: 0o600 });
  pg("initdb", ["-D", data, "-U", "fixture", "-A", "scram-sha-256", "--pwfile", pwfile,
    "--encoding=UTF8", "--locale=C"]);
  rmSync(pwfile);
  startupAttempted = true;
  pg("pg_ctl", ["-D", data, "-l", path.join(cluster, "server.log"), "-w", "-t", "45", "start",
    "-o", `-h 127.0.0.1 -p ${port}`]);
  startupConfirmed = true;
  process.env.DATABASE_URL = `postgresql://fixture:${password}@127.0.0.1:${port}/postgres`;
  process.env.NODE_ENV = "test";
  process.env.BETTER_AUTH_SECRET = randomUUID();
  execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy"],
    { windowsHide: true, stdio: "pipe", timeout: 90000 });
  for (const [name, exports] of [
    ["next/cache", { revalidatePath: () => {} }],
    ["../lib/auth.ts", { auth: { api: { getSession: async () => session } } }],
    ["next/headers", { headers: async () => new Headers() }],
    ["../components/admin/SignOutButton.tsx", { default: () => null, __esModule: true }],
  ]) {
    const id = require.resolve(name);
    const replacement = new Module(id);
    replacement.exports = exports;
    replacement.loaded = true;
    require.cache[id] = replacement;
  }
  ({ prisma } = require("../lib/prisma.ts"));
  ({ POST } = require("../app/api/inquiries/route.ts"));
});
after(async () => {
  try {
    await prisma?.$disconnect();
  } finally {
    cleanupCluster();
    clearTimeout(deadline);
  }
});
function submit(key, changes = {}) {
  return POST(new Request("http://localhost/api/inquiries", {
    method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ ...buyer, ...changes }),
  }));
}
function counts() {
  return Promise.all([prisma.company, prisma.contact, prisma.inquiry, prisma.inquiryItem].map(m => m.count()));
}
test("concurrent requests share one committed buyer, item and RFQ number", async () => {
  const key = randomUUID();
  const responses = await Promise.all(Array.from({ length: 10 }, () => submit(key)));
  assert.deepEqual(responses.map(r => r.status).sort(), [...Array(9).fill(200), 201]);
  const receipts = await Promise.all(responses.map(r => r.json()));
  assert.equal(new Set(receipts.map(r => r.referenceNumber)).size, 1);
  assert.deepEqual(await counts(), [1, 1, 1, 1]);
});
test("RFQ queues two notifications exactly once", async () => {
  const key = randomUUID();

  // 第一次提交 RFQ
  const first = await submit(key);
  assert.equal(first.status, 201);

  // 查询刚创建的 RFQ
  const inquiry = await prisma.inquiry.findUniqueOrThrow({
    where: { submissionKey: key },
  });

  // 两种通知使用不同的唯一键
  const keys = [
    `rfq-admin:${inquiry.id}`,
    `rfq-receipt:${inquiry.id}`,
  ];

  const notices = await prisma.mailEvent.findMany({
    where: {
      key: { in: keys },
    },
    orderBy: {
      kind: "asc",
    },
  });

  // 必须恰好创建两条通知
  assert.equal(notices.length, 2);

  // 检查通知类型
  assert.deepEqual(
    notices.map((item) => item.kind),
    ["rfq-admin", "rfq-receipt"]
  );

  // 检查唯一键
  assert.deepEqual(
    new Set(notices.map((item) => item.key)),
    new Set(keys)
  );

  // 客户回执必须对应提交的邮箱
  const receipt = notices.find(
    (item) => item.kind === "rfq-receipt"
  );

  assert.equal(receipt.recipient, buyer.email);

  // 测试环境禁止真实发送邮件
  for (const notice of notices) {
    assert.equal(notice.live, false);
    assert.equal(notice.status, "pending");
    assert.equal(notice.attempts, 0);
    assert.equal(notice.sentAt, null);
  }

  // 相同的提交键再次提交
  const retry = await submit(key);
  assert.equal(retry.status, 200);

  // 不得产生额外邮件任务
  const count = await prisma.mailEvent.count({
    where: {
      key: { in: keys },
    },
  });

  assert.equal(count, 2);
});

test("retry after a lost receipt succeeds even after product withdrawal", async () => {
  const key = randomUUID();
  const product = await prisma.product.create({ data: { modelCode: "PUB", slug: "pub", name: "Fixture",
    category: "test", isPublished: true } });
  assert.equal((await submit(key, { product: "PUB" })).status, 201);
  await prisma.product.update({ where: { id: product.id }, data: { isPublished: false } });
  const before = await counts();
  const retry = await submit(key, { product: "PUB" });
  assert.equal(retry.status, 200);
  assert.deepEqual(await counts(), before);
});
test("same key with another payload returns only a conflict", async () => {
  const key = randomUUID();
  const results = await Promise.all([submit(key), submit(key, { quantity: 2 })]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  assert.deepEqual(Object.keys(await results.find(r => r.status === 409).json()).sort(), ["error", "success"]);
});
test("independent intents with identical buyer data retain separate ownership", async () => {
  const keys = [randomUUID(), randomUUID()];
  const responses = await Promise.all(keys.map(key => submit(key)));
  assert.deepEqual(responses.map(r => r.status), [201, 201]);
  const rows = await prisma.inquiry.findMany({ where: { submissionKey: { in: keys } },
    include: { company: { include: { inquiries: true } }, contact: true } });
  assert.equal(new Set(rows.map(r => r.referenceSeq)).size, 2);
  assert.notEqual(rows[0].companyId, rows[1].companyId);
  for (const row of rows) {
    assert.equal(row.contact.companyId, row.companyId);
    assert.deepEqual(row.company.inquiries.map(i => i.id), [row.id]);
  }
});
test("item insert failure rolls back the whole transaction and permits retry", async () => {
  const key = randomUUID();
  const before = await counts();
  await prisma.$executeRaw`ALTER TABLE inquiry_items ADD CONSTRAINT fixture_failure CHECK (quantity <> 731)`;
  try {
    assert.equal((await submit(key, { quantity: 731 })).status, 500);
    assert.deepEqual(await counts(), before);
  } finally {
    await prisma.$executeRaw`ALTER TABLE inquiry_items DROP CONSTRAINT fixture_failure`;
  }
  assert.equal((await submit(key, { quantity: 731 })).status, 201);
});
test("unknown and demo products cannot create an RFQ", async () => {
  await prisma.product.create({ data: { modelCode: "DEMO", slug: "demo", name: "Demo",
    category: "test", isDemo: true, isPublished: true } });
  const before = await counts();
  for (const product of ["absent", "DEMO"]) assert.equal((await submit(randomUUID(), { product })).status, 400);
  assert.deepEqual(await counts(), before);
});

test("PostgreSQL enforces the submission unique index independently of the handler", async () => {
  const first = await prisma.inquiry.findFirstOrThrow();
  const second = await prisma.inquiry.findFirstOrThrow({ where: { id: { not: first.id } } });
  await assert.rejects(prisma.inquiry.update({ where: { id: second.id },
    data: { submissionKey: first.submissionKey } }), { code: "P2002" });
});

test("protected CRM pages link only owned history and flag shared contact email for review", async () => {
  const key = randomUUID();
  assert.equal((await submit(key, { company: "Separate Purchasing Office", email: buyer.email.toUpperCase() })).status, 201);
  const other = await prisma.inquiry.findUniqueOrThrow({ where: { submissionKey: key } });
  const owner = await prisma.inquiry.findFirstOrThrow({ where: { companyId: { not: other.companyId } } });
  const profile = require("../app/admin/customers/[id]/page.tsx").default;
  const inquiry = require("../app/admin/inquiries/[id]/page.tsx").default;
  // Invoke the async server component inside each page's Suspense boundary.
  function content(page, id) {
    const child = page({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }).props.children;
    return child.type(child.props);
  }
  for (const [page, id] of [[profile, owner.companyId], [inquiry, owner.id]]) {
    for (session of [null, { user: { role: "user" } }]) {
      await assert.rejects(content(page, id), e => e.digest?.startsWith("NEXT_REDIRECT;"));
    }
  }
  session = { user: { role: "admin" } };
  const html = renderToStaticMarkup(await content(profile, owner.companyId));
  assert.ok(html.includes(`href="/admin/inquiries/${owner.id}"`));
  assert.ok(!html.includes(`href="/admin/inquiries/${other.id}"`));
  assert.ok(html.includes(`href="/admin/customers/${other.companyId}"`));
  const stream = await renderToReadableStream(await content(inquiry, owner.id));
  assert.ok((await new Response(stream).text()).includes(`href="/admin/customers/${owner.companyId}"`));
});

test("product actions enforce administrator access, draft validity and publication readiness", async () => {
  const { createProduct, changeProductPublication, updateProduct } = require("../app/admin/products/actions.ts");
  const form = new FormData();
  for (const [name, value] of Object.entries({
    name: "QA incomplete fixture", modelCode: "QA-INCOMPLETE", slug: "qa-incomplete", category: "robotic-arms",
  })) form.set(name, value);
  function redirected(action, location) {
    return assert.rejects(action(form), error => error.digest?.includes(`;${location};`));
  }
  session = { user: { role: "user" } };
  for (const action of [createProduct, updateProduct, changeProductPublication]) await redirected(action, "/");
  session = { user: { role: "admin" } };
  await redirected(createProduct, "/admin/products?result=created");
  form.set("modelCode", "QA-OTHER");
  await redirected(createProduct, "/admin/products?result=duplicate");
  const draft = await prisma.product.findUniqueOrThrow({ where: { slug: "qa-incomplete" } });
  form.set("id", draft.id);
  form.set("specifications", "missing separator");
  await redirected(updateProduct, "/admin/products?result=invalid");
  form.delete("specifications");
  form.set("imageUrl", "https://example.invalid/photo.jpg");
  await redirected(updateProduct, "/admin/products?result=invalid");
  form.set("publicationAction", "invalid");
  await redirected(changeProductPublication, "/admin/products?result=invalid");
  form.set("publicationAction", "publish");
  form.set("verified", "yes");
  await redirected(changeProductPublication, "/admin/products?result=not-ready");
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: draft.id } })).isPublished, false);
});

test("Chrome verifies product publication, RFQ, quotation delivery, PDF and buyer feedback", async () => {
  const { verifyProductWorkflow } = await import("./product-browser.mjs");
  await verifyProductWorkflow(prisma, stop => { stopBrowserFixture = stop; });
});

test("P3 customer link", async t => {
  const { issueCustomerLink, readCustomerQuotation, revokeCustomerLink } = require("../app/quotation/actions.ts");
  const key = randomUUID();
  assert.equal((await submit(key)).status, 201);
  const inquiry = await prisma.inquiry.findUniqueOrThrow({ where: { submissionKey: key } });
  const user = await prisma.user.create({ data: { id: randomUUID(), name: "QA", email: "p3@example.invalid" } });
  const quote = await prisma.quotation.create({ data: { inquiryId: inquiry.id, quotationNumber: "QA-Q1" } });
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const snapshot = { quotationNumber: "QA-Q1", validUntil: day, companyName: "Snapshot buyer", currency: "USD",
    internalNotes: "private QA note", lines: [{ description: "QA item", quantity: 2, unitPrice: "10.00" }] };
  const revision = await prisma.quotationRevision.create({ data: { quotationId: quote.id, version: 1,
    reviewedById: user.id, snapshot } });
  const id = revision.id;
  let token;
  await t.test("only administrators can issue or revoke", async () => {
    for (session of [null, { user: { role: "user" } }]) {
      for (const action of [issueCustomerLink, revokeCustomerLink]) {
        await assert.rejects(action(id), e => e.digest?.startsWith("NEXT_REDIRECT;"));
      }
    }
  });
  session = { user: { role: "admin" } };
  await t.test("unapproved revisions cannot be delivered", async () => {
    assert.equal(await issueCustomerLink(id), null);
    await prisma.quotationApproval.create({ data: { revisionId: id, requestedById: user.id } });
    for (const status of ["PENDING", "REJECTED", "WITHDRAWN"]) {
      await prisma.quotationApproval.update({ where: { revisionId: id }, data: { status } });
      assert.equal(await issueCustomerLink(id), null);
    }
    assert.equal(await prisma.quotationCustomerLink.count({where:{revisionId:id}}), 0);
  });
  await t.test("approved token serves only its frozen buyer snapshot", async () => {
    await prisma.quotationApproval.update({ where: { revisionId: id }, data: { status: "INTERNAL_APPROVED" } });
    const result = await issueCustomerLink(id);
    assert.ok(result);
    token = result.token;
    assert.equal(Date.parse(result.expiresAt), Date.parse(day + "T00:00:00Z") + 86400000);
    const stored = await prisma.quotationCustomerLink.findUniqueOrThrow({ where: { revisionId: id } });
    assert.ok(stored.tokenHash !== token && /^[0-9a-f]{64}$/.test(stored.tokenHash));
    await prisma.quotationRevision.create({ data: { quotationId: quote.id, reviewedById: user.id,
      version: 2, snapshot: { ...snapshot, companyName: "Later version" } } });
    const shown = await readCustomerQuotation(token);
    assert.equal(shown.version, 1);
    assert.equal(shown.companyName, "Snapshot buyer");
    assert.equal(shown.subtotal, "USD 20.00");
    assert.ok(!JSON.stringify(shown).includes("private QA note"));
    assert.equal(await readCustomerQuotation("A".repeat(43)), null);
  });
  await t.test("independent confirmation, concurrent decisions and one lasting audit record", async () => {
    const { confirmDelivery, respondToQuotation } = require("../app/quotation/actions.ts");
    const issued = await issueCustomerLink(id);
    session = {user:{role:"user", id:user.id}};
    await assert.rejects(confirmDelivery(id, issued.generation, true), e => e.digest?.startsWith("NEXT_REDIRECT;"));
    session = {user:{role:"admin", id:user.id}};
    assert.equal(await confirmDelivery(id, issued.generation, false), null);
    assert.equal(await confirmDelivery(id, "0".repeat(64), true), null);
    const code = await confirmDelivery(id, issued.generation, true);
    assert.ok(code);
    assert.equal(await respondToQuotation(issued.token, "0".repeat(32), "DECLINED", ""), false);
    assert.equal(await respondToQuotation(token, code, "ACCEPTED", ""), false);
    const decisions = ["ACCEPTED","DECLINED"];
    const results = await Promise.all(decisions.map(d => respondToQuotation(issued.token,code,d,"Schedule")));
    assert.equal(results.filter(Boolean).length,1);
    const winner = decisions[results.indexOf(true)];
    const shown = await readCustomerQuotation(issued.token);
    assert.equal(shown.decision,winner);
    assert.equal(shown.reason,winner === "DECLINED" ? "Schedule" : null);
    assert.equal(await respondToQuotation(issued.token,code,"ACCEPTED",""),false);
    assert.equal(await prisma.quotationDeliveryEvent.count({where:{revisionId:id,action:{in:decisions}}}),1);
    const rotated = await issueCustomerLink(id);
    assert.equal((await readCustomerQuotation(rotated.token)).decision,winner);
    assert.equal(await confirmDelivery(id,rotated.generation,true),null);
  });
  await t.test("rotation, expiry, revocation and loss of approval invalidate access", async () => {
    const next = await issueCustomerLink(id);
    assert.ok(next && next.token !== token);
    assert.equal(await readCustomerQuotation(token), null);
    await prisma.quotationCustomerLink.update({ where: { revisionId: id }, data: { expiresAt: new Date(0) } });
    assert.equal(await readCustomerQuotation(next.token), null);
    const active = await issueCustomerLink(id);
    await revokeCustomerLink(id);
    assert.equal(await readCustomerQuotation(active.token), null);
    const another = await issueCustomerLink(id);
    await prisma.quotationApproval.update({ where: { revisionId: id }, data: { status: "WITHDRAWN" } });
    assert.equal(await readCustomerQuotation(another.token), null);
  });
});

test("order conversion, cancellation and audit are atomic and restricted to administrators", async () => {
  const { updateSalesOrder } = require("../app/admin/inquiries/[id]/order-actions.ts");
  const { issueCustomerLink, confirmDelivery, respondToQuotation } = require("../app/quotation/actions.ts");
  const key = randomUUID();
  assert.equal((await submit(key)).status,201);
  const inquiry = await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:key}});
  const user = await prisma.user.create({data:{id:randomUUID(),name:"QA operator",email:"qa-orders@example.invalid",role:"admin"}});
  const quote = await prisma.quotation.create({data:{inquiryId:inquiry.id,quotationNumber:"QA-SALES"}});
  const revision = await prisma.quotationRevision.create({data:{quotationId:quote.id,version:1,reviewedById:user.id,
    snapshot:{quotationNumber:"QA-SALES",validUntil:"2099-11-30",currency:"USD",lines:[{quantity:1,unitPrice:"100.00"}]}}});
  const id = revision.id;
  const admin = {user:{id:user.id,role:"admin"}};
  for (session of [null,{user:{role:"user"}},{user:{role:"admin",banned:true}}]) {
    for (const op of ["confirm","ship","deliver","cancel"]) {
      await assert.rejects(updateSalesOrder(id,op,"QA"),e=>e.digest?.startsWith("NEXT_REDIRECT;"));
    }
  }
  session=admin;
  assert.equal(await updateSalesOrder(id,"confirm","QA-PO"),false);
  await prisma.quotationApproval.create({data:{revisionId:id,requestedById:user.id,status:"INTERNAL_APPROVED"}});
  const issued=await issueCustomerLink(id);
  assert.equal(await updateSalesOrder(id,"confirm","QA-PO"),false);
  const code=await confirmDelivery(id,issued.generation,true);
  assert.equal(await respondToQuotation(issued.token,code,"ACCEPTED",""),true);
  assert.equal(await prisma.salesOrder.count({where:{quotationId:quote.id}}),0);
  assert.equal(await updateSalesOrder(id,"confirm","   "),false);
  session={user:{role:"admin",id:randomUUID()}};
  await assert.rejects(updateSalesOrder(id,"confirm","QA-PO"),error=>error.code==="P2003");
  assert.equal(await prisma.salesOrder.count({where:{quotationId:quote.id}}),0);
  session=admin;
  const results=await Promise.all([1,2,3].map(()=>updateSalesOrder(id,"confirm","QA-PO")));
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(await updateSalesOrder(id,"deliver",""),false);
  assert.equal(await updateSalesOrder(id,"ship"," "),false);
  assert.equal(await updateSalesOrder(id,"cancel",""),true);
  const cancelledOrder = await prisma.salesOrder.findUniqueOrThrow({where:{quotationId:quote.id}});
  const cancelledNotice = await prisma.mailEvent.findUniqueOrThrow({where:{key:`order-cancelled:${cancelledOrder.id}`}});
  assert.equal(cancelledNotice.kind,"order-cancelled");
  assert.equal(cancelledNotice.reference,`SO-${cancelledOrder.id}`);
  assert.equal(cancelledNotice.recipient,null);
  assert.equal(cancelledNotice.status,"pending");
  for (const op of ["confirm","ship","deliver","cancel"]) assert.equal(await updateSalesOrder(id,op,"QA"),false);
  assert.equal(await prisma.mailEvent.count({where:{key:`order-cancelled:${cancelledOrder.id}`}}),1);
  const audit=await prisma.quotationActivity.findMany({where:{quotationId:quote.id},orderBy:{createdAt:"asc"}});
  assert.deepEqual(audit.map(row=>[row.action,row.actorId]),[["ORDER_CONFIRMED",user.id],["ORDER_CANCELLED",user.id]]);
});

test("quotation and order operations create exactly one corresponding notification", async () => {
  const { updateSalesOrder } = require("../app/admin/inquiries/[id]/order-actions.ts");
  const { issueCustomerLink, confirmDelivery, respondToQuotation } = require("../app/quotation/actions.ts");
  const user = await prisma.user.create({ data: { id: randomUUID(), name: "Fixture", email: "events@example.invalid", role: "admin" } });
  session = { user: { id: user.id, role: "admin" } };
  for (const decision of ["ACCEPTED", "DECLINED"]) {
    const key = randomUUID();
    assert.equal((await submit(key, { email: `events-${decision.toLowerCase()}@example.invalid` })).status, 201);
    const inquiry = await prisma.inquiry.findUniqueOrThrow({ where: { submissionKey: key } });
    const number = `EVENT-${decision}`;
    const quote = await prisma.quotation.create({ data: { inquiryId: inquiry.id, quotationNumber: number } });
    const revision = await prisma.quotationRevision.create({ data: { quotationId: quote.id, version: 1, reviewedById: user.id,
      snapshot: { quotationNumber: number, validUntil: "2099-11-30", currency: "USD", lines: [{ quantity: 1, unitPrice: "10.00" }] } } });
    await prisma.quotationApproval.create({ data: { revisionId: revision.id, requestedById: user.id, status: "INTERNAL_APPROVED" } });
    const link = await issueCustomerLink(revision.id);
    const code = await confirmDelivery(revision.id, link.generation, true);
    assert.equal(await respondToQuotation(link.token, code, decision, ""), true);
    assert.equal(await respondToQuotation(link.token, code, decision, ""), false);
    const events = await prisma.mailEvent.findMany({ where: { reference: number } });
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, `quote-${decision.toLowerCase()}`);
    assert.equal(events[0].recipient, null);
    assert.equal(events[0].status, "pending");
    if (decision === "ACCEPTED") {
      for (const [op, value] of [["confirm", "PO-FIXTURE"], ["ship", "SHIP-FIXTURE"], ["deliver", ""]]) {
        assert.equal(await updateSalesOrder(revision.id, op, value), true);
        assert.equal(await updateSalesOrder(revision.id, op, value), false);
      }
      assert.equal(await updateSalesOrder(revision.id, "cancel", ""), false);
      const order = await prisma.salesOrder.findUniqueOrThrow({ where: { quotationId: quote.id } });
      const notices = await prisma.mailEvent.findMany({ where: { reference: `SO-${order.id}` } });
      assert.deepEqual(notices.map(row => row.kind).sort(), ["order-confirmed", "order-delivered", "order-shipped"]);
      assert.ok(notices.every(row => row.status === "pending" && row.recipient === null));
    }
  }
});

test("mail enqueue failure rolls back each business operation and permits retry", async t => {
  const { updateSalesOrder } = require("../app/admin/inquiries/[id]/order-actions.ts");
  const { issueCustomerLink, confirmDelivery, respondToQuotation } = require("../app/quotation/actions.ts");
  const user = await prisma.user.create({ data: { id: randomUUID(), name: "Rollback fixture", email: "rollback-admin@example.invalid", role: "admin" } });
  session = { user: { id: user.id, role: "admin" } };

  async function withFailure(kind, operation) {
    const allowed = ["rfq-receipt", "quote-accepted", "quote-declined", "order-confirmed", "order-shipped", "order-delivered", "order-cancelled"];
    assert.ok(allowed.includes(kind));
    await prisma.$executeRawUnsafe(`CREATE FUNCTION fixture_reject_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind = '${kind}' THEN RAISE EXCEPTION 'fixture_mail_enqueue_failure'; END IF; RETURN NEW; END $$`);
    try {
      await prisma.$executeRawUnsafe("CREATE TRIGGER fixture_reject_mail BEFORE INSERT OR UPDATE ON mail_events FOR EACH ROW EXECUTE FUNCTION fixture_reject_mail()");
      await operation();
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS fixture_reject_mail ON mail_events");
      await prisma.$executeRawUnsafe("DROP FUNCTION fixture_reject_mail()");
    }
  }

  await t.test("RFQ", async () => {
    const key = randomUUID();
    const email = "rollback-rfq@example.invalid";
    const before = await counts();
    const beforeMail = await prisma.mailEvent.count();
    await withFailure("rfq-receipt", async () => {
      assert.equal((await submit(key, { email })).status, 500);
      assert.equal(await prisma.inquiry.count({ where: { submissionKey: key } }), 0);
      assert.deepEqual(await counts(), before);
      assert.equal(await prisma.mailEvent.count(), beforeMail);
    });
    assert.equal((await submit(key, { email })).status, 201);
    assert.equal((await submit(key, { email })).status, 200);
    const inquiry = await prisma.inquiry.findUniqueOrThrow({ where: { submissionKey: key } });
    assert.equal(await prisma.mailEvent.count({ where: { key: { in: [`rfq-admin:${inquiry.id}`, `rfq-receipt:${inquiry.id}`] } } }), 2);
  });

  for (const scenario of ["ACCEPTED", "DECLINED", "confirm", "ship", "deliver", "cancel"]) {
    await t.test(scenario, async () => {
      const submissionKey = randomUUID();
      assert.equal((await submit(submissionKey, { email: `rollback-${scenario.toLowerCase()}@example.invalid` })).status, 201);
      const inquiry = await prisma.inquiry.findUniqueOrThrow({ where: { submissionKey } });
      const number = `ROLLBACK-${scenario}`;
      const quote = await prisma.quotation.create({ data: { inquiryId: inquiry.id, quotationNumber: number } });
      const revision = await prisma.quotationRevision.create({ data: { quotationId: quote.id, version: 1, reviewedById: user.id,
        snapshot: { quotationNumber: number, validUntil: "2099-11-30", currency: "USD", lines: [{ quantity: 1, unitPrice: "10.00" }] } } });
      await prisma.quotationApproval.create({ data: { revisionId: revision.id, requestedById: user.id, status: "INTERNAL_APPROVED" } });
      const link = await issueCustomerLink(revision.id);
      const code = await confirmDelivery(revision.id, link.generation, true);
      const isDecision = scenario === "ACCEPTED" || scenario === "DECLINED";
      if (!isDecision) {
        assert.equal(await respondToQuotation(link.token, code, "ACCEPTED", ""), true);
        if (scenario !== "confirm") assert.equal(await updateSalesOrder(revision.id, "confirm", "PO-FIXTURE"), true);
        if (scenario === "deliver") assert.equal(await updateSalesOrder(revision.id, "ship", "SHIP-FIXTURE"), true);
      }
      const kind = isDecision ? `quote-${scenario.toLowerCase()}` : { confirm: "order-confirmed", ship: "order-shipped", deliver: "order-delivered", cancel: "order-cancelled" }[scenario];
      const operation = () => isDecision ? respondToQuotation(link.token, code, scenario, "fixture") : updateSalesOrder(revision.id, scenario, "FIXTURE");
      const snapshot = async () => ({
        link: await prisma.quotationCustomerLink.findUnique({ where: { revisionId: revision.id } }),
        order: await prisma.salesOrder.findUnique({ where: { quotationId: quote.id } }),
        activities: await prisma.quotationActivity.findMany({ where: { quotationId: quote.id }, orderBy: { id: "asc" } }),
        deliveries: await prisma.quotationDeliveryEvent.findMany({ where: { revisionId: revision.id }, orderBy: { id: "asc" } }),
        notices: await prisma.mailEvent.count({ where: { kind } }),
      });
      const before = await snapshot();
      await withFailure(kind, async () => {
        await assert.rejects(operation(), /fixture_mail_enqueue_failure/);
        assert.deepEqual(await snapshot(), before);
      });
      assert.equal(await operation(), true);
      assert.equal(await operation(), false);
      assert.equal(await prisma.mailEvent.count({ where: { kind } }), before.notices + 1);
    });
  }
});

test("analytics uses a filtered RFQ cohort and frozen non-cancelled order values", async () => {
  const { getAnalytics, analyticsFilters } = require("../lib/analytics.ts");
  const user = await prisma.user.create({ data: { id: randomUUID(), name: "Analytics fixture", email: "analytics@example.invalid", role: "admin" } });
  const product = await prisma.product.create({ data: { name: "Analytics fixture", modelCode: "ANALYTICS-FIXTURE", slug: "analytics-fixture", category: "fixture", isPublished: true } });
  for (const [index, status] of ["CONFIRMED", "CANCELLED", "CONFIRMED", "CONFIRMED"].entries()) {
    const submissionKey = randomUUID();
    assert.equal((await submit(submissionKey, { email: `analytics-${index}@example.invalid`, country: "Fixtureland" })).status, 201);
    const inquiry = await prisma.inquiry.update({ where: { submissionKey }, data: { createdAt: new Date("2025-02-10T12:00:00Z") } });
    await prisma.inquiryItem.updateMany({ where: { inquiryId: inquiry.id }, data: { productId: product.id, productNameSnapshot: "Archived fixture", modelSnapshot: "ANALYTICS-FIXTURE", quantity: 3 } });
    if (index === 3) await prisma.inquiryItem.create({ data: { inquiryId: inquiry.id, modelSnapshot: "ANALYTICS-FIXTURE", quantity: 1 } });
    const quote = await prisma.quotation.create({ data: { inquiryId: inquiry.id, quotationNumber: `ANALYTICS-${index}`, createdAt: new Date("2025-02-11T12:00:00Z") } });
    const revision = await prisma.quotationRevision.create({ data: { quotationId: quote.id, version: 1, reviewedById: user.id, snapshot: { currency: index === 2 ? "EUR" : "USD", lines: [{ modelCode: index === 2 ? "UNMATCHED" : "ANALYTICS-FIXTURE", quantity: 3, unitPrice: "19.95" }] } } });
    if (index === 0) await prisma.quotationRevision.create({ data: { quotationId: quote.id, version: 2, reviewedById: user.id, snapshot: { currency: "USD", lines: [{ quantity: 1, unitPrice: "999.00" }] } } });
    await prisma.quotationApproval.create({ data: { revisionId: revision.id, requestedById: user.id, status: "INTERNAL_APPROVED" } });
    await prisma.salesOrder.create({ data: { quotationId: quote.id, version: 1, purchaseReference: `PO-${index}`, status, createdAt: new Date("2025-02-12T12:00:00Z") } });
  }
  await prisma.product.update({ where: { id: product.id }, data: { isPublished: false } });
  const params = { days: "custom", start: "2025-02-10", end: "2025-02-12", country: "Fixtureland", product: product.id };
  const result = await getAnalytics(params);
  assert.equal(result.rfqs, 4);
  assert.equal(result.quotations, 4);
  assert.equal(result.orders, 3);
  assert.deepEqual(result.funnel.map(row => row.count), [4, 4, 4, 3]);
  assert.deepEqual(result.amounts.sort(), ["EUR 59.85", "USD 119.70"]);
  assert.deepEqual(result.productAmounts, ["USD 59.85"]);
  assert.equal(result.productIncomplete, 2);
  assert.deepEqual(result.demand, [{ label: "Archived fixture", count: 12 }]);
  assert.equal(result.published, 0);
  assert.equal((await getAnalytics({ ...params, country: "Other" })).rfqs, 0);
  assert.equal(analyticsFilters({ days: "custom", start: "2025-02-30", end: "2025-03-01" }).days, "30");
});

test("analytics forecast excludes the current UTC day and aggregates 501 frozen orders", async () => {
  const { getAnalytics, getAnalyticsForecast, AnalyticsLimitError } = require("../lib/analytics.ts");
  const company = await prisma.company.create({ data: { name: "Scale fixture", country: "Scale Fixture" } });
  const contact = await prisma.contact.create({ data: { companyId: company.id, fullName: "Fixture", email: "scale@example.invalid" } });
  const user = await prisma.user.create({ data: { id: randomUUID(), name: "Fixture", email: "scale-admin@example.invalid", role: "admin" } });
  const rows = Array.from({ length: 501 }, (_, i) => ({ inquiryId: randomUUID(), quoteId: randomUUID(), revisionId: randomUUID(), date: new Date(Date.UTC(2025, 3, 1 + i % 90)) }));
  await prisma.inquiry.createMany({ data: rows.map(row => ({ id: row.inquiryId, companyId: company.id, contactId: contact.id, application: "Fixture", createdAt: row.date })) });
  await prisma.quotation.createMany({ data: rows.map((row, i) => ({ id: row.quoteId, inquiryId: row.inquiryId, quotationNumber: `SCALE-${i}`, createdAt: row.date })) });
  await prisma.quotationRevision.createMany({ data: rows.map(row => ({ id: row.revisionId, quotationId: row.quoteId, version: 1, reviewedById: user.id, snapshot: { currency: "USD", lines: [{ quantity: 2, unitPrice: "5.00" }] } })) });
  await prisma.salesOrder.createMany({ data: rows.map(row => ({ quotationId: row.quoteId, version: 1, purchaseReference: "FIXTURE", createdAt: row.date })) });
  await prisma.inquiry.create({ data: { companyId: company.id, contactId: contact.id, application: "Today fixture", createdAt: new Date("2025-07-01T01:00:00Z") } });
  const query = { days: "custom", start: "2025-04-01", end: "2025-06-30", country: "Scale Fixture", horizon: "14" };
  const startTime = performance.now();
  const data = await getAnalytics(query);
  const elapsed = performance.now() - startTime;
  assert.equal(data.orders, 501);
  await assert.rejects(getAnalytics(query, { maxOrders: 500 }), AnalyticsLimitError);
  assert.deepEqual(data.amounts, ["USD 5010.00"]);
  const forecast = await getAnalyticsForecast(query, new Date("2025-07-01T12:00:00Z"));
  assert.ok(forecast.rfq.result && forecast.order.result);
  assert.equal(forecast.horizon, 14);
  assert.equal(forecast.rfq.history.at(-1).label, "2025-06-30");
  assert.equal(forecast.rfq.history.reduce((sum, row) => sum + row.count, 0), 501);
  assert.equal(forecast.order.history.reduce((sum, row) => sum + row.count, 0), 501);
  console.log(`Analytics performance: 501 orders, ${elapsed.toFixed(1)} ms`);
});

test("isolated backup restores migrations, frozen revisions, decisions and audit history", () => {
  const db = new URL(process.env.DATABASE_URL);
  assert.ok(startupConfirmed && db.hostname === "127.0.0.1" && db.username === "fixture" && db.port !== "5432");
  const env = { ...process.env, PGHOST:db.hostname, PGPORT:db.port, PGUSER:db.username, PGPASSWORD:db.password };
  const run = (tool,args) => execFileSync(path.join(bin,tool),args,{env,windowsHide:true,stdio:["ignore","pipe","pipe"],timeout:60000});
  const archive = path.join(cluster,"quotation-fixture.dump");
  run("pg_dump",["-Fc","-f",archive,"postgres"]);
  run("createdb",["quotation_restore"]);
  run("pg_restore",["--exit-on-error","-d","quotation_restore",archive]);
  for (const table of ["_prisma_migrations","quotation_revisions","quotation_customer_links","quotation_delivery_events","sales_orders"]) {
    const query = "SELECT count(*), md5(string_agg(to_jsonb(t)::text,'|' ORDER BY to_jsonb(t)::text)) FROM " + table + " t";
    const signature = name => run("psql",["-XAt","-d",name,"-c",query]).toString().trim();
    const original = signature("postgres");
    assert.ok(Number(original.split("|")[0]) > 0);
    assert.equal(signature("quotation_restore"),original);
  }
});

test("P5 RFQ budget persists across concurrent submissions without charging a replay as a new inquiry", async () => {
  const email = "p5-budget@example.invalid";
  const keys = Array.from({length:13}, () => randomUUID());
  const responses = await Promise.all(keys.map(key => submit(key,{email})));
  assert.equal(responses.filter(r => r.status === 201).length,12);
  const denied = responses.find(r => r.status === 429);
  assert.ok(denied);
  assert.equal(denied.headers.get("retry-after"),"3600");
  assert.equal(await prisma.inquiry.count({where:{submissionKey:{in:keys}}}),12);
  const first = keys[responses.findIndex(r => r.status === 201)];
  assert.equal((await submit(first,{email})).status,200);
  assert.equal((await submit(first,{email,quantity:99})).status,409);
  const { subjectSlot } = require("../lib/request-budget.ts");
  const bucket = "rfq:buyer:" + subjectSlot(email);
  const counter = await prisma.requestBudget.findUniqueOrThrow({where:{bucket}});
  assert.equal(counter.hits,12);
  await prisma.requestBudget.update({where:{bucket},data:{expires:new Date(0)}});
  assert.equal((await submit(randomUUID(),{email})).status,201);
  assert.equal((await submit(randomUUID(),{website:"filled"})).status,400);
});


test("mail worker retries failed delivery and records success", async () => {
  const { Pool } = require("pg");
  const { processNext } = await import("../scripts/mail-worker.mjs");

  // Only allow this test to use the isolated PostgreSQL fixture.
  const db = new URL(process.env.DATABASE_URL);
  assert.equal(db.hostname, "127.0.0.1");
  assert.equal(db.username, "fixture");
  assert.ok(db.port && db.port !== "5432");

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 2,
  });

  const key = `test-retry:${randomUUID()}`;
  const options = {
    live: true,
    admin: "admin@example.invalid",
    from: "no-reply@example.invalid",
  };

  try {
    await prisma.mailEvent.create({
      data: {
        key,
        kind: "rfq-receipt",
        reference: "TEST-RFQ",
        recipient: "buyer@example.invalid",
        live: true,
      },
    });

    // Simulate an external email provider failure.
    const failed = await processNext(pool, {
      ...options,
      send: async () => {
        throw new Error("provider-503");
      },
    });

    assert.equal(failed, true);

    const pending = await prisma.mailEvent.findUniqueOrThrow({
      where: { key },
    });

    assert.equal(pending.status, "pending");
    assert.equal(pending.attempts, 1);
    assert.equal(pending.lastError, "provider-503");
    assert.equal(pending.sentAt, null);

    // Advance only this synthetic task's retry time.
    await prisma.mailEvent.update({
      where: { key },
      data: { dueAt: new Date(0) },
    });

    const delivered = [];

    const retried = await processNext(pool, {
      ...options,
      send: async (idempotencyKey, message) => {
        delivered.push({ idempotencyKey, message });
      },
    });

    assert.equal(retried, true);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].idempotencyKey, key);
    assert.deepEqual(
      delivered[0].message.to,
      ["buyer@example.invalid"]
    );

    const completed = await prisma.mailEvent.findUniqueOrThrow({
      where: { key },
    });

    assert.equal(completed.status, "accepted");
    assert.equal(completed.attempts, 2);
    assert.equal(completed.lastError, null);
    assert.equal(completed.recipient, null);
    assert.ok(completed.sentAt instanceof Date);

    // Completed tasks must not be sent again.
    assert.equal(
      await processNext(pool, {
        ...options,
        send: async () => {
          throw new Error("Unexpected extra delivery");
        },
      }),
      false
    );
  } finally {
    await pool.end();
    await prisma.mailEvent.deleteMany({ where: { key } });
  }
});

test("concurrent mail workers claim one task only once", async () => {
  const { Pool } = require("pg");
  const { processNext } = await import("../scripts/mail-worker.mjs");

  const db = new URL(process.env.DATABASE_URL);
  assert.equal(db.hostname, "127.0.0.1");
  assert.equal(db.username, "fixture");
  assert.ok(db.port && db.port !== "5432");

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 3,
  });

  const key = `test-concurrent:${randomUUID()}`;
  const delivered = [];

  try {
    await prisma.mailEvent.create({
      data: {
        key,
        kind: "rfq-admin",
        reference: "TEST-CONCURRENT",
        live: true,
      },
    });

    const options = {
      live: true,
      admin: "admin@example.invalid",
      from: "no-reply@example.invalid",
      send: async (idempotencyKey) => {
        delivered.push(idempotencyKey);

        // Make overlapping claims more likely.
        await new Promise((resolve) => setTimeout(resolve, 75));
      },
    };

    // Run two workers against the same PostgreSQL task.
    const results = await Promise.all([
      processNext(pool, options),
      processNext(pool, options),
    ]);

    assert.equal(results.filter(Boolean).length, 1);
    assert.deepEqual(delivered, [key]);

    const event = await prisma.mailEvent.findUniqueOrThrow({
      where: { key },
    });

    assert.equal(event.status, "accepted");
    assert.equal(event.attempts, 1);
    assert.ok(event.sentAt instanceof Date);
  } finally {
    await pool.end();
    await prisma.mailEvent.deleteMany({ where: { key } });
  }
});


test("mail outbox rolls back with its transaction", async () => {
  const { queueNotice } = require("../lib/mail-events.ts");

  const id = randomUUID();
  const key = `rfq-admin:${id}`;

  await assert.rejects(
    prisma.$transaction(async (tx) => {
      await queueNotice(
        tx,
        "rfq-admin",
        id,
        "TEST-ROLLBACK"
      );

      throw new Error("forced rollback");
    }),
    /forced rollback/
  );

  const notice = await prisma.mailEvent.findUnique({
    where: { key },
  });

  assert.equal(notice, null);
});

test("mail worker does not send non-live notifications", async () => {
  const { Pool } = require("pg");
  const { processNext } = await import("../scripts/mail-worker.mjs");

  const db = new URL(process.env.DATABASE_URL);

  assert.equal(db.hostname, "127.0.0.1");
  assert.equal(db.username, "fixture");
  assert.notEqual(db.port, "5432");

  const key = `test-inactive:${randomUUID()}`;

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 2,
  });

  let sendCount = 0;

  try {
    await prisma.mailEvent.create({
      data: {
        key,
        kind: "rfq-admin",
        reference: "TEST-INACTIVE",
        live: false,
      },
    });

    const processed = await processNext(pool, {
      live: true,
      admin: "admin@example.invalid",
      from: "no-reply@example.invalid",
      send: async () => {
        sendCount++;
      },
    });

    assert.equal(processed, false);
    assert.equal(sendCount, 0);

    const notice = await prisma.mailEvent.findUniqueOrThrow({
      where: { key },
    });

    assert.equal(notice.status, "pending");
    assert.equal(notice.attempts, 0);
    assert.equal(notice.sentAt, null);
  } finally {
    await pool.end();
    await prisma.mailEvent.deleteMany({
      where: { key },
    });
  }
});

test("mail worker recovers an expired lease, bounds retries and rejects malformed events", async () => {
  const { Pool } = require("pg");
  const { processNext } = await import("../scripts/mail-worker.mjs");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const suffix = randomUUID();
  const recovered = `test-recovered:${suffix}`;
  const exhausted = `test-exhausted:${suffix}`;
  const malformed = `test-malformed:${suffix}`;
  const options = { live: true, admin: "admin@example.invalid", from: "no-reply@example.invalid" };
  try {
    await prisma.mailEvent.createMany({ data: [
      { key: recovered, kind: "rfq-admin", reference: "LEASE-RECOVERY", live: true,
        status: "processing", attempts: 1, dueAt: new Date(0) },
      { key: exhausted, kind: "rfq-admin", reference: "RETRY-LIMIT", live: true, attempts: 7 },
      { key: malformed, kind: "rfq-receipt", reference: "BAD-RECIPIENT", recipient: "not-an-address", live: true },
    ] });
    const delivered = [];
    assert.equal(await processNext(pool, { ...options, send: async key => delivered.push(key) }), true);
    assert.deepEqual(delivered, [recovered]);
    assert.equal((await prisma.mailEvent.findUniqueOrThrow({ where: { key: recovered } })).status, "accepted");

    await prisma.mailEvent.update({ where: { key: exhausted }, data: { dueAt: new Date(0) } });
    assert.equal(await processNext(pool, { ...options, send: async () => { throw new Error("provider-503"); } }), true);
    const limited = await prisma.mailEvent.findUniqueOrThrow({ where: { key: exhausted } });
    assert.equal(limited.status, "failed");
    assert.equal(limited.attempts, 8);
    assert.equal(limited.lastError, "provider-503");

    await prisma.mailEvent.update({ where: { key: malformed }, data: { dueAt: new Date(0) } });
    assert.equal(await processNext(pool, { ...options, send: async () => { throw new Error("must not send"); } }), true);
    const rejected = await prisma.mailEvent.findUniqueOrThrow({ where: { key: malformed } });
    assert.equal(rejected.status, "failed");
    assert.equal(rejected.lastError, "invalid-event");
  } finally {
    await pool.end();
    await prisma.mailEvent.deleteMany({ where: { key: { in: [recovered, exhausted, malformed] } } });
  }
});

test("mail worker treats provider timeout as a retry without logging provider details", async () => {
  const { Pool } = require("pg");
  const { processNext } = await import("../scripts/mail-worker.mjs");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const key = `test-timeout:${randomUUID()}`;
  try {
    await prisma.mailEvent.create({ data: { key, kind: "rfq-admin", reference: "TIMEOUT", live: true } });
    await processNext(pool, { live: true, admin: "admin@example.invalid", from: "no-reply@example.invalid",
      send: async () => { throw new DOMException("request aborted", "AbortError"); } });
    const event = await prisma.mailEvent.findUniqueOrThrow({ where: { key } });
    assert.equal(event.status, "pending");
    assert.equal(event.lastError, "send-error");
  } finally {
    await pool.end();
    await prisma.mailEvent.deleteMany({ where: { key } });
  }
});

test("mail worker executable refuses non-production and a disabled feature switch", () => {
  const invoke = env => {
    const result = spawn(process.execPath, ["scripts/mail-worker.mjs"], {
      cwd: process.cwd(), windowsHide: true, env: { PATH: process.env.PATH, ...env }, stdio: "ignore",
    });
    return new Promise(resolve => result.once("close", code => resolve(code)));
  };
  return Promise.all([
    invoke({ NODE_ENV: "test", MAIL_NOTIFICATIONS_ENABLED: "true" }),
    invoke({ NODE_ENV: "production", MAIL_NOTIFICATIONS_ENABLED: "false" }),
  ]).then(codes => assert.deepEqual(codes, [1, 1]));
});



test("production RFQ requires explicit enablement and HTTPS", async () => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    enabled: process.env.PRODUCTION_RFQ_ENABLED,
    authUrl: process.env.BETTER_AUTH_URL,
  };

  const request = () =>
    POST(
      new Request("https://staging.example.invalid/api/inquiries", {
        method: "POST",
        headers: {
          origin: "https://staging.example.invalid",
          "content-type": "application/json",
        },
        body: "{invalid-json",
      })
    );

  try {
    process.env.NODE_ENV = "production";
    process.env.BETTER_AUTH_URL =
      "https://staging.example.invalid";

    // Production must remain closed by default.
    delete process.env.PRODUCTION_RFQ_ENABLED;
    assert.equal((await request()).status, 503);

    // Explicit enablement without HTTPS must fail.
    process.env.PRODUCTION_RFQ_ENABLED = "true";
    process.env.BETTER_AUTH_URL =
      "http://staging.example.invalid";
    assert.equal((await request()).status, 503);

    // With HTTPS and explicit enablement,
    // the request reaches normal JSON validation.
    process.env.BETTER_AUTH_URL =
      "https://staging.example.invalid";
    assert.equal((await request()).status, 400);
  } finally {
    for (const [name, value] of [
      ["NODE_ENV", previous.nodeEnv],
      ["PRODUCTION_RFQ_ENABLED", previous.enabled],
      ["BETTER_AUTH_URL", previous.authUrl],
    ]) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});



if (process.env.VERIFY_PRODUCTION_BUILD === "1") {
  test("production readiness and restricted writes against isolated PostgreSQL", async () => {
    const socket = createServer();
    await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
    const { port } = socket.address();
    await new Promise(resolve => socket.close(resolve));
    const base = "http://127.0.0.1:" + port;
    const media = path.join(cluster, "media");
    mkdirSync(media);
    const chrome = [process.env.CHROMIUM_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(p => p && existsSync(p));
    assert.ok(chrome, "Chromium required");
    const env = { ...process.env, NODE_ENV: "production", PUBLIC_SITE_ORIGIN: "", BETTER_AUTH_URL: base.replace("http:", "https:"),
      PRIVATE_MEDIA_ROOT: media, CHROMIUM_PATH: chrome, AI_CHAT_ENABLE_PRODUCTION: "false", NEXT_TELEMETRY_DISABLED: "1" };
    const check = overrides => execFileSync(process.execPath, ["scripts/check-runtime.mjs"], {
      env: { ...env, ...overrides }, stdio: "pipe", windowsHide: true });
    check({});
    assert.throws(() => check({ PUBLIC_SITE_ORIGIN: "http://localhost" }));
    assert.throws(() => check({ PRIVATE_MEDIA_ROOT: process.cwd() }));
    const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)],
      { env, windowsHide: true, stdio: "ignore", detached: process.platform !== "win32" });
    function stop() {
      if (server.exitCode !== null || server.signalCode !== null) return;
      if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      else process.kill(-server.pid, "SIGTERM");
    }
    stopBrowserFixture = stop;
    try {
      const until = Date.now() + 40000;
      for (;;) {
        const response = await fetch(base + "/api/health").catch(() => null);
        if (response) { assert.equal(response.status, 200); assert.deepEqual(await response.json(), { status: "ready" }); break; }
        assert.ok(server.exitCode === null && Date.now() < until, "production server must start");
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      for (const route of ["/", "/products", "/about", "/contact", "/rfq", "/quotation", "/admin/login"])
        assert.equal((await fetch(base + route)).status, 200, route);
      for (const route of ["/api/inquiries", "/api/admin/product-images", "/api/admin/product-media"])
        assert.equal((await fetch(base + route, { method: "POST" })).status, 503, route);
      const email = "staging@example.invalid";
      const password = randomUUID();
      const { hashPassword } = await import("better-auth/crypto");
      const user = await prisma.user.create({ data: { id: randomUUID(), email, emailVerified: true, name: "Fixture", role: "admin" } });
      await prisma.account.create({ data: { id: randomUUID(), userId: user.id, accountId: user.id,
        providerId: "credential", password: await hashPassword(password) } });
      const signed = await fetch(base + "/api/auth/sign-in/email", { method: "POST",
        headers: { origin: env.BETTER_AUTH_URL, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
      assert.equal(signed.status, 200);
      const cookies = signed.headers.getSetCookie();
      assert.ok(cookies.some(c => /; Secure/i.test(c) && /; HttpOnly/i.test(c)));
      const cookie = cookies.map(c => c.split(";")[0]).join("; ");
      const current = await fetch(base + "/api/auth/get-session", { headers: { cookie } });
      assert.equal((await current.json()).user.id, user.id);
      const folder = path.join(media, "product-images");
      mkdirSync(folder);
      const png = await require("sharp")({create:{width:4,height:4,channels:3,background:"#ffffff"}}).png().toBuffer();
      writeFileSync(path.join(folder,"fixture.png"),png);
      const product = await prisma.product.create({data:{slug:"smoke",name:"Fixture",modelCode:"SMOKE",category:"fixture",imageUrl:"/product-images/fixture.png"}});
      const image = base + product.imageUrl;
      assert.equal((await fetch(image)).status,404);
      assert.equal((await fetch(image,{headers:{cookie}})).status,200);
      await prisma.product.update({where:{id:product.id},data:{isPublished:true}});
      assert.deepEqual(Buffer.from(await (await fetch(image)).arrayBuffer()),png);

      const key = randomUUID();
      assert.equal((await submit(key)).status,201);
      const inquiry = await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:key}});
      const quote = await prisma.quotation.create({data:{inquiryId:inquiry.id,quotationNumber:"SMOKE-Q"}});
      const validUntil = new Date(Date.now()+86400000).toISOString().slice(0,10);
      const revision = await prisma.quotationRevision.create({data:{quotationId:quote.id,version:1,reviewedById:user.id,
        snapshot:{quotationNumber:"SMOKE-Q",companyName:"Fixture",currency:"USD",validUntil,lines:[{description:"Fixture",quantity:1,unitPrice:"1.00"}]}}});
      await prisma.quotationApproval.create({data:{revisionId:revision.id,requestedById:user.id,status:"INTERNAL_APPROVED"}});
      session = {user:{id:user.id,role:"admin"}};
      const link = await require("../app/quotation/actions.ts").issueCustomerLink(revision.id);
      assert.ok(link);
      const pdf = await fetch(base + "/api/quotation/pdf",{method:"POST",headers:{authorization:"Bearer "+link.token}});
      assert.equal(pdf.status,200);
      assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),"%PDF-");
      assert.equal((await fetch(base + "/api/quotation/pdf", { method: "POST" })).status, 404);
      assert.match((await fetch(base + "/quotation")).headers.get("x-robots-tag"), /noindex/);
      assert.match(await (await fetch(base + "/robots.txt")).text(), /Disallow: \/(?:\s|$)/);
      await prisma.$disconnect();
      pg("pg_ctl", ["-D", data, "-w", "-t", "30", "stop", "-m", "fast"]);
      const unavailable = await fetch(base + "/api/health", {signal: AbortSignal.timeout(20000)});
      assert.equal(unavailable.status, 503);
      assert.deepEqual(await unavailable.json(), { status: "unavailable" });
    } finally { stop(); stopBrowserFixture = undefined; }
  });
}

test("administrator roles are assigned atomically and enforce module permissions", async () => {
  const { hasAdminPermission } = require("../lib/admin-permissions.ts");
  const { createUser, changeUserRole } = require("../app/admin/system/users/actions.ts");
  const actor = await prisma.user.create({data:{id:randomUUID(),name:"Role admin",email:`role-${randomUUID()}@example.invalid`,role:"admin"}});
  session = {user:{id:actor.id,role:"admin"}};
  const form = new FormData();
  form.set("name", "Synthetic employee"); form.set("email", `employee-${randomUUID()}@example.invalid`);
  form.set("password", "synthetic-password-012345"); form.set("role", "product_manager");
  await createUser(form);
  const target = await prisma.user.findUniqueOrThrow({where:{email:form.get("email")}});
  assert.equal(target.role, "product_manager");
  assert.ok((await prisma.account.findFirstOrThrow({where:{userId:target.id}})).password);
  assert.equal(hasAdminPermission(target.role, "products.manage"), true);
  assert.equal(hasAdminPermission(target.role, "users.manage"), false);
  assert.equal(hasAdminPermission(target.role, "sales.manage"), false);
  assert.equal(hasAdminPermission("user", "analytics.view"), false);
  assert.equal(hasAdminPermission("constructor", "users.manage"), false);
  const change = new FormData(); change.set("userId",target.id); change.set("role","sales"); change.set("approval","REQUESTER");
  await changeUserRole(change);
  const updated = await prisma.user.findUniqueOrThrow({where:{id:target.id}});
  assert.equal(updated.role,"sales"); assert.equal(updated.quotationApprovalRole,"REQUESTER");
  assert.equal(await prisma.adminRoleAudit.count({where:{targetId:target.id}}),2);
  await changeUserRole(change);
  assert.equal(await prisma.adminRoleAudit.count({where:{targetId:target.id}}),2);
  change.set("userId",actor.id);
  await assert.rejects(changeUserRole(change));
  session={user:{id:target.id,role:"sales"}}; change.set("userId",actor.id); change.set("role","admin");
  await assert.rejects(changeUserRole(change));
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:actor.id}})).role,"admin");
});


test("account disable and restore revoke sessions and audit privileged changes", async () => {
  const { setUserDisabled } = require("../app/admin/system/users/actions.ts");
  const actor = await prisma.user.create({data:{id:randomUUID(),name:"Security admin",email:`sec-${randomUUID()}@example.invalid`,role:"admin"}});
  const target = await prisma.user.create({data:{id:randomUUID(),name:"Synthetic account",email:`sec-${randomUUID()}@example.invalid`,role:"sales"}});
  await prisma.session.create({data:{id:randomUUID(),token:randomUUID(),userId:target.id,expiresAt:new Date(Date.now()+60000)}});
  const form = new FormData(); form.set("userId",target.id); form.set("operation","disable");
  session={user:{id:target.id,role:"sales"}}; await assert.rejects(setUserDisabled(form));
  session={user:{id:actor.id,role:"admin"}}; await setUserDisabled(form);
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:target.id}})).banned,true);
  assert.equal(await prisma.session.count({where:{userId:target.id}}),0);
  assert.equal(await prisma.adminRoleAudit.count({where:{targetId:target.id}}),1);
  await setUserDisabled(form); assert.equal(await prisma.adminRoleAudit.count({where:{targetId:target.id}}),1);
  form.set("operation","restore"); await setUserDisabled(form);
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:target.id}})).banned,false);
  assert.equal(await prisma.adminRoleAudit.count({where:{targetId:target.id}}),2);
  form.set("userId",actor.id); form.set("operation","disable"); await assert.rejects(setUserDisabled(form));
  session={user:{id:target.id,role:"sales",banned:true}};
  await assert.rejects(require("../lib/require-admin.ts").requirePermission("crm.manage"));
});
