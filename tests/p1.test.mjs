import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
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
const p1DeadlineMs = process.env.P25_TEST_PHASE === "showcase" ? 420000 : 720000;
const deadline = setTimeout(() => {
  console.error("P1 WATCHDOG EXPIRED:", process.env.P25_TEST_PHASE ?? "combined", p1DeadlineMs, "ms");
  void exitWithCleanup(124);
}, p1DeadlineMs).unref();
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
  const productAdmin = await prisma.user.create({ data: { id: randomUUID(), name: "Product QA", email: `${randomUUID()}@example.invalid`, role: "admin" } });
  session = { user: { role: "admin", id: productAdmin.id } };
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
  const user = await prisma.user.create({ data: { id: randomUUID(), name: "QA", email: "p3@example.invalid", role:"admin" } });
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
  session = { user: { role: "admin", id:user.id } };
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
  await assert.rejects(updateSalesOrder(id,"confirm","QA-PO"),error=>error.message==="SALES_ACCESS_DENIED");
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
  const result = await getAnalytics(params,{viewer:{id:user.id,role:"admin"}});
  assert.equal(result.rfqs, 4);
  assert.equal(result.quotations, 4);
  assert.equal(result.orders, 3);
  assert.deepEqual(result.funnel.map(row => row.count), [4, 4, 4, 3]);
  assert.deepEqual(result.amounts.sort(), ["EUR 59.85", "USD 119.70"]);
  assert.deepEqual(result.productAmounts, ["USD 59.85"]);
  assert.equal(result.productIncomplete, 2);
  assert.deepEqual(result.demand, [{ label: "Archived fixture", count: 12 }]);
  assert.equal(result.published, 0);
  assert.equal((await getAnalytics({ ...params, country: "Other" },{viewer:{id:user.id,role:"admin"}})).rfqs, 0);
  assert.equal(analyticsFilters({ days: "custom", start: "2025-02-30", end: "2025-03-01" }).days, "30");
  // ANALYTICS_UTC_ORDER_BOUNDARY_REGRESSION
  const boundaryQuote = await prisma.quotation.findFirstOrThrow({
    where: { quotationNumber: "ANALYTICS-0" }
  });
  const boundaryOrder = await prisma.salesOrder.findUniqueOrThrow({
    where: { quotationId: boundaryQuote.id }
  });
  const originalOrderTime = boundaryOrder.createdAt;
  const reportEnd = new Date("2025-02-13T00:00:00.000Z");
  try {
    await prisma.salesOrder.update({
      where: { quotationId: boundaryQuote.id },
      data: { createdAt: new Date(reportEnd.getTime() - 1) }
    });
    const included = await getAnalytics(
      params,
      { viewer: { id: user.id, role: "admin" } }
    );
    assert.equal(included.orders, 3);
    await prisma.salesOrder.update({
      where: { quotationId: boundaryQuote.id },
      data: { createdAt: reportEnd }
    });
    const excluded = await getAnalytics(
      params,
      { viewer: { id: user.id, role: "admin" } }
    );
    assert.equal(excluded.orders, 2);
    console.log("ANALYTICS UTC ORDER BOUNDARY PASSED");
  } finally {
    await prisma.salesOrder.update({
      where: { quotationId: boundaryQuote.id },
      data: { createdAt: originalOrderTime }
    });
  }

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
  const data = await getAnalytics(query,{viewer:{id:user.id,role:"admin"}});
  const elapsed = performance.now() - startTime;
  assert.equal(data.orders, 501);
  await assert.rejects(getAnalytics(query, { maxOrders: 500, viewer:{id:user.id,role:"admin"} }), AnalyticsLimitError);
  assert.deepEqual(data.amounts, ["USD 5010.00"]);
  const forecast = await getAnalyticsForecast(query, new Date("2025-07-01T12:00:00Z"),{id:user.id,role:"admin"});
  assert.ok(forecast.rfq.result && forecast.order.result);
  assert.equal(forecast.horizon, 14);
  assert.equal(forecast.rfq.history.at(-1).label, "2025-06-30");
  assert.equal(forecast.rfq.history.reduce((sum, row) => sum + row.count, 0), 501);
  assert.equal(forecast.order.history.reduce((sum, row) => sum + row.count, 0), 501);
  console.log(`Analytics performance: 501 orders, ${elapsed.toFixed(1)} ms`);
});

test("isolated backup restores migrations, frozen revisions, decisions and audit history", async () => {
  const db = new URL(process.env.DATABASE_URL);
  assert.ok(startupConfirmed && db.hostname === "127.0.0.1" && db.username === "fixture" && db.port !== "5432");
  // RESTORE_INDEPENDENT_FIXTURE
  const suffix = randomUUID().slice(0, 8);
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      name: "Restore fixture",
      email: `restore-${suffix}@example.invalid`,
      role: "admin"
    }
  });
  const company = await prisma.company.create({
    data: { name: "Restore fixture " + suffix, country: "DE" }
  });
  const contact = await prisma.contact.create({
    data: {
      companyId: company.id,
      fullName: "Restore fixture",
      email: `buyer-${suffix}@example.invalid`
    }
  });
  const inquiry = await prisma.inquiry.create({
    data: {
      companyId: company.id,
      contactId: contact.id,
      application: "Independent restore fixture"
    }
  });
  const quote = await prisma.quotation.create({
    data: {
      inquiryId: inquiry.id,
      quotationNumber: "RESTORE-" + suffix
    }
  });
  const revision = await prisma.quotationRevision.create({
    data: {
      quotationId: quote.id,
      version: 1,
      reviewedById: user.id,
      snapshot: {
        quotationNumber: quote.quotationNumber,
        companyName: company.name,
        contactName: contact.fullName,
        currency: "USD",
        validUntil: "2099-11-30",
        lines: [
          { description: "Restore fixture", quantity: 2, unitPrice: "50.00" }
        ]
      }
    }
  });
  await prisma.quotationApproval.create({
    data: {
      revisionId: revision.id,
      requestedById: user.id,
      status: "INTERNAL_APPROVED"
    }
  });
  const { issueCustomerLink } = require("../app/quotation/actions.ts");
  const previousSession = session;
  try {
    session = { user };
    const link = await issueCustomerLink(revision.id);
    assert.ok(link?.token, "Restore fixture customer link");
  } finally {
    session = previousSession;
  }
  const now = new Date();
  await prisma.quotationCustomerLink.update({
    where: { revisionId: revision.id },
    data: {
      decision: "ACCEPTED",
      decidedAt: now,
      deliveredAt: now,
      viewedAt: now,
      confirmationHash: null
    }
  });
  await prisma.salesOrder.create({
    data: {
      quotationId: quote.id,
      version: 1,
      purchaseReference: "RESTORE-" + suffix
    }
  });
  assert.ok(await prisma.quotationDeliveryEvent.count({
    where: { revisionId: revision.id }
  }) > 0);
  console.log("INDEPENDENT RESTORE FIXTURE CREATED");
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

test("backup script creates and verifies an isolated restorable archive", () => {
 const db=new URL(process.env.DATABASE_URL);assert.ok(startupConfirmed&&db.hostname==="127.0.0.1"&&db.port!=="5432"&&db.username==="fixture");
 const directory=path.join(cluster,"managed-backups");mkdirSync(directory);const service=path.join(cluster,"service.conf");writeFileSync(service,`[fixture]\nhost=127.0.0.1\nport=${db.port}\ndbname=postgres\nuser=fixture\n`);
 const env={...process.env,BACKUP_DIRECTORY:directory,PGSERVICE:"fixture",PGSERVICEFILE:service,PGPASSWORD:decodeURIComponent(db.password),PATH:bin+path.delimiter+process.env.PATH};
 execFileSync(process.execPath,["scripts/backup-postgres.mjs"],{env,windowsHide:true,stdio:"pipe",timeout:120000});
 const files=readdirSync(directory),archive=files.find(file=>file.endsWith(".dump")),manifest=files.find(file=>file.endsWith(".json"));assert.ok(archive&&manifest);
 const info=JSON.parse(readFileSync(path.join(directory,manifest),"utf8"));assert.equal(info.file,archive);assert.equal(info.sha256,createHash("sha256").update(readFileSync(path.join(directory,archive))).digest("hex"));
 const runEnv={...env,PGHOST:"127.0.0.1",PGPORT:db.port,PGUSER:"fixture"};delete runEnv.PGSERVICE;
 const run=(tool,args)=>execFileSync(path.join(bin,tool),args,{env:runEnv,windowsHide:true,stdio:"pipe",timeout:60000});
 run("createdb",["managed_restore"]);run("pg_restore",["--exit-on-error","-d","managed_restore",path.join(directory,archive)]);
 const expectedMigrations = readdirSync("prisma/migrations", {withFileTypes:true})
   .filter(entry => entry.isDirectory() && existsSync(path.join("prisma/migrations", entry.name, "migration.sql")))
   .map(entry => entry.name).sort();
 const migrationQuery = "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name";
 const migrationNames = database =>
   run("psql",["-XAt","-d",database,"-c",migrationQuery])
     .toString().trim().split(/\r?\n/).filter(Boolean).sort();
 assert.ok(expectedMigrations.length > 0);
 assert.deepEqual(migrationNames("postgres"), expectedMigrations);
 assert.deepEqual(migrationNames("managed_restore"), expectedMigrations);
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
      const {chromium}=await import("playwright-core");
      const browser=await chromium.launch({executablePath:chrome,headless:true});
      try {
        for (const width of [390,768,1440,1920]) {
          const context=await browser.newContext({baseURL:base,viewport:{width,height:900}}),page=await context.newPage(),errors=[];
          page.on("pageerror",error=>{if(/hydrat/i.test(error.message))errors.push(error.message)});page.on("console",message=>{if(message.type()==="error"&&/hydrat/i.test(message.text()))errors.push(message.text())});
          await page.goto("/");const panel=page.getByRole("region",{name:"Analytics privacy"});await panel.getByRole("button",{name:"Decline"}).waitFor();await page.reload();await panel.getByRole("button",{name:"Decline"}).waitFor();
          // V2 consent is a bottom-right fixed panel; match the P25 layout contract.
          const geometry = await panel.evaluate(async el => {
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const box = el.getBoundingClientRect(), style = getComputedStyle(el);
            return { x: box.x, y: box.y, right: box.right, bottom: box.bottom,
              width: box.width, height: box.height, viewportWidth: innerWidth,
              viewportHeight: innerHeight, position: style.position,
              stableClass: el.classList.contains("gr-consent-panel"), translate: style.translate,
              identityTransform: style.transform === "none" || new DOMMatrixReadOnly(style.transform).isIdentity,
              rotate: style.rotate, scale: style.scale };
          });
          const expectedBottom = width < 640 ? 16 : 76;
          assert.ok(geometry.stableClass && geometry.position === "fixed" &&
            geometry.viewportWidth === width && geometry.viewportHeight === 900 &&
            geometry.translate === "none" && geometry.identityTransform &&
            geometry.rotate === "none" && geometry.scale === "none" &&
            geometry.x >= 0 && geometry.y >= 0 && geometry.width > 0 && geometry.width <= 336.5 &&
            geometry.height > 0 && geometry.height <= 160.5 &&
            Math.abs(geometry.viewportWidth - geometry.right - 16) <= 1 &&
            Math.abs(geometry.viewportHeight - geometry.bottom - expectedBottom) <= 1,
            `production consent bottom-right ${width}: ${JSON.stringify(geometry)}`);
          await panel.getByRole("button",{name:"Decline"}).click();await panel.waitFor({state:"detached"});
          await page.getByRole("button",{name:"Open AI chat"}).click();await page.getByRole("button",{name:"Close AI assistant"}).click();
          for(const route of ["/product-selection","/rfq"]){await page.goto(route);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))}
          await page.evaluate(()=>localStorage.removeItem("gr-traffic-consent"));await page.reload();await page.getByRole("button",{name:"Accept",exact:true}).waitFor();
          assert.deepEqual(errors,[],`production hydration ${width}`);await context.close();
        }
      } finally {await browser.close();}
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


test("company ownership is explicit, audited, and unscoped roles fail closed", async () => {
  const {assignCompanyOwner} = require("../app/admin/customers/actions.ts");
  const {hasAdminPermission} = require("../lib/admin-permissions.ts");
  const actor = await prisma.user.create({data:{id:randomUUID(),name:"Assign admin",email:`assign-${randomUUID()}@example.invalid`,role:"admin"}});
  const owner = await prisma.user.create({data:{id:randomUUID(),name:"Assign sales",email:`assign-${randomUUID()}@example.invalid`,role:"sales"}});
  const other = await prisma.user.create({data:{id:randomUUID(),name:"Assign other",email:`assign-${randomUUID()}@example.invalid`,role:"sales"}});
  const company = await prisma.company.create({data:{name:"Ownership synthetic",country:"ZZ"}});
  assert.equal(company.ownerId,null);
  for (const role of ["sales","sales_manager","operations","finance","analyst"]) assert.equal(hasAdminPermission(role,"crm.manage"),false);
  for (const role of ["sales","operations"]) for (const permission of ["analytics.view","analytics.export"]) assert.equal(hasAdminPermission(role,permission),false);
  for (const role of ["operations","finance","analyst"]) assert.equal(hasAdminPermission(role,"sales.manage"),false);
  assert.equal(hasAdminPermission("analyst","analytics.financial.view"),false);
  const form=new FormData(); form.set("companyId",company.id); form.set("ownerId",owner.id);
  session={user:{id:owner.id,role:"sales"}}; await assert.rejects(assignCompanyOwner(form));
  assert.equal((await prisma.company.findUniqueOrThrow({where:{id:company.id}})).ownerId,null);
  session={user:{id:actor.id,role:"admin"}}; await assignCompanyOwner(form); await assignCompanyOwner(form);
  assert.equal((await prisma.company.findUniqueOrThrow({where:{id:company.id}})).ownerId,owner.id);
  assert.equal(await prisma.companyOwnershipAudit.count({where:{companyId:company.id}}),1);
  form.set("ownerId",other.id); await assignCompanyOwner(form);
  const history=await prisma.companyOwnershipAudit.findMany({where:{companyId:company.id},orderBy:{createdAt:"asc"}});
  assert.equal(history.length,2); assert.equal(history[1].previousOwnerId,owner.id); assert.equal(history[1].newOwnerId,other.id);
});


test("team membership changes are authorized, atomic, and audited", async () => {
  const {updateTeamMember} = require("../app/admin/system/users/actions.ts");
  const create = role => prisma.user.create({data:{id:randomUUID(),name:"Team fixture",email:`team-${randomUUID()}@example.invalid`,role}});
  const actor=await create("admin"), manager=await create("sales_manager"), member=await create("sales");
  const f=new FormData(); f.set("managerId",manager.id); f.set("memberId",member.id); f.set("operation","add");
  session={user:{id:member.id,role:"sales"}}; await assert.rejects(updateTeamMember(f));
  assert.equal(await prisma.salesTeamMember.count({where:{managerId:manager.id,memberId:member.id}}),0);
  session={user:{id:actor.id,role:"admin"}}; await updateTeamMember(f); await updateTeamMember(f);
  assert.equal(await prisma.salesTeamMember.count({where:{managerId:manager.id,memberId:member.id}}),1);
  assert.equal(await prisma.adminRoleAudit.count({where:{actorId:actor.id,targetId:member.id}}),1);
  f.set("operation","remove"); await updateTeamMember(f);
  assert.equal(await prisma.salesTeamMember.count({where:{managerId:manager.id,memberId:member.id}}),0);
  assert.equal(await prisma.adminRoleAudit.count({where:{actorId:actor.id,targetId:member.id}}),2);
});


test("company scope respects ownership, teams, transfer, and disabled members", async () => {
  const {companyScope}=require("../lib/company-scope.ts");
  const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"Scope user",email:`scope-${randomUUID()}@example.invalid`,role}});
  const manager=await mk("sales_manager"), manager2=await mk("sales_manager"), sales=await mk("sales"), other=await mk("sales");
  await prisma.salesTeamMember.createMany({data:[{managerId:manager.id,memberId:sales.id},{managerId:manager2.id,memberId:other.id}]});
  const prefix=`scope-${randomUUID()}`;
  const a=await prisma.company.create({data:{name:prefix+"-a",country:"ZZ",ownerId:sales.id}});
  const b=await prisma.company.create({data:{name:prefix+"-b",country:"ZZ",ownerId:other.id}});
  const unassigned=await prisma.company.create({data:{name:prefix+"-u",country:"ZZ"}});
  const list=async user=>(await prisma.company.findMany({where:{AND:[companyScope(user),{name:{startsWith:prefix}}]},select:{id:true},orderBy:{name:"asc"}})).map(x=>x.id);
  assert.deepEqual(await list(sales),[a.id]); assert.deepEqual(await list(other),[b.id]);
  assert.deepEqual(await list(manager),[a.id]); assert.deepEqual(await list(manager2),[b.id]);
  assert.deepEqual(await list({id:"x",role:"user"}),[]);
  await prisma.company.update({where:{id:a.id},data:{ownerId:other.id}});
  assert.deepEqual(await list(sales),[]); assert.deepEqual(await list(manager),[]); assert.deepEqual(await list(manager2),[a.id,b.id]);
  await prisma.salesTeamMember.delete({where:{managerId_memberId:{managerId:manager2.id,memberId:other.id}}});
  assert.deepEqual(await list(manager2),[]);
  await prisma.salesTeamMember.create({data:{managerId:manager.id,memberId:other.id}});
  await prisma.user.update({where:{id:other.id},data:{banned:true}});
  assert.deepEqual(await list(manager),[]);
  assert.equal((await prisma.company.findUniqueOrThrow({where:{id:unassigned.id}})).ownerId,null);
});


test("scoped CRM writes, follow-ups and named teams protect unrelated companies", async () => {
 const {saveCompany,saveContact}=require("../app/admin/customers/actions.ts");
 const {updateFollowUp}=require("../app/admin/followups/actions.ts");
 const {saveSalesTeam}=require("../app/admin/system/users/actions.ts");
 const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"CRM fixture",email:`crm-${randomUUID()}@example.invalid`,role}});
 const admin=await mk("admin"),manager=await mk("sales_manager"),sales=await mk("sales"),other=await mk("sales");
 session={user:{id:sales.id,role:"sales"}};
 const f=new FormData();f.set("name",`Fixture ${randomUUID()}`);f.set("country","ZZ");await saveCompany(f);
 const company=await prisma.company.findFirstOrThrow({where:{name:f.get("name")}});assert.equal(company.ownerId,sales.id);
 const foreign=await prisma.company.create({data:{name:"Foreign fixture",country:"ZZ",ownerId:other.id}});
 const c=new FormData();c.set("companyId",foreign.id);c.set("fullName","Fixture Contact");c.set("email","contact@example.invalid");await assert.rejects(saveContact(c));
 c.set("companyId",company.id);await saveContact(c);const contact=await prisma.contact.findFirstOrThrow({where:{companyId:company.id}});
 c.set("contactId",contact.id);c.set("companyId",foreign.id);await assert.rejects(saveContact(c));
 const inquiry=await prisma.inquiry.create({data:{companyId:company.id,contactId:contact.id,application:"Synthetic follow-up"}});
 const task=await prisma.inquiryFollowUp.create({data:{inquiryId:inquiry.id,authorId:sales.id,note:"Synthetic follow-up",nextFollowUpOn:new Date("2025-01-01T00:00:00Z")}});
 const t=new FormData();t.set("id",task.id);t.set("operation","complete");session={user:{id:other.id,role:"sales"}};await assert.rejects(updateFollowUp(t));
 session={user:{id:sales.id,role:"sales"}};await updateFollowUp(t);assert.ok((await prisma.inquiryFollowUp.findUniqueOrThrow({where:{id:task.id}})).completedAt);
 t.set("operation","reschedule");t.set("date","2026-01-02");await updateFollowUp(t);assert.equal((await prisma.inquiryFollowUp.findUniqueOrThrow({where:{id:task.id}})).completedAt,null);
 const team=new FormData();team.set("name","Synthetic team");team.set("managerId",manager.id);await assert.rejects(saveSalesTeam(team));
 session={user:{id:admin.id,role:"admin"}};await saveSalesTeam(team);const created=await prisma.salesTeam.findUniqueOrThrow({where:{managerId:manager.id}});assert.equal(created.name,"Synthetic team");
 team.set("teamId",created.id);team.set("name","Renamed team");await saveSalesTeam(team);assert.equal((await prisma.salesTeam.findUniqueOrThrow({where:{id:created.id}})).name,"Renamed team");
});


test("lead scoring lists scoped inquiries with explainable scores", async () => {
 const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"Lead fixture",email:`lead-${randomUUID()}@example.invalid`,role}});
 const seller=await mk("sales"),other=await mk("sales");
 const own=await prisma.company.create({data:{name:`Lead Visible ${randomUUID()}`,country:"ZZ",ownerId:seller.id}});
 const hidden=await prisma.company.create({data:{name:`Lead Hidden ${randomUUID()}`,country:"ZZ",ownerId:other.id}});
 const contact=await prisma.contact.create({data:{companyId:own.id,fullName:"Fixture",email:"lead@company.invalid"}});
 const hiddenContact=await prisma.contact.create({data:{companyId:hidden.id,fullName:"Fixture",email:"lead@hidden.invalid"}});
 await prisma.inquiry.create({data:{companyId:own.id,contactId:contact.id,application:"Synthetic application",purchaseTimeline:"3 months",items:{create:{modelSnapshot:"MODEL-A",quantity:2}}}});
 await prisma.inquiry.create({data:{companyId:hidden.id,contactId:hiddenContact.id,application:"Hidden application"}});
 session={user:{id:seller.id,role:"sales"}};const page=require("../app/admin/leads/page.tsx").default;
 const child=page({searchParams:Promise.resolve({q:"Lead",min:"0"})}).props.children;
 const html=renderToStaticMarkup(await child.type(child.props));assert.ok(html.includes(own.name));assert.ok(!html.includes(hidden.name));assert.ok(html.includes("80 / 100"));assert.ok(html.includes("Score details"));
});


test("bulk reassignment is atomic, audited and restricted to administrators", async () => {
  const {reassignCompanies}=require("../app/admin/customers/actions.ts");
  const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"Transfer fixture",email:`transfer-${randomUUID()}@example.invalid`,role}});
  const admin=await mk("admin"), sales=await mk("sales"), disabled=await mk("sales");
  await prisma.user.update({where:{id:disabled.id},data:{banned:true}});
  const one=await prisma.company.create({data:{name:"Transfer one",country:"ZZ",ownerId:disabled.id}});
  const two=await prisma.company.create({data:{name:"Transfer two",country:"ZZ"}});
  const f=new FormData();f.append("companyId",one.id);f.append("companyId",two.id);f.set("ownerId",sales.id);
  session={user:{id:sales.id,role:"sales"}};await assert.rejects(reassignCompanies(f));
  session={user:{id:admin.id,role:"admin"}};f.append("companyId",randomUUID());await assert.rejects(reassignCompanies(f));
  assert.equal((await prisma.company.findUniqueOrThrow({where:{id:one.id}})).ownerId,disabled.id);
  f.delete("companyId");f.append("companyId",one.id);f.append("companyId",two.id);await reassignCompanies(f);
  assert.equal((await prisma.company.findUniqueOrThrow({where:{id:one.id}})).ownerId,sales.id);
  assert.equal((await prisma.company.findUniqueOrThrow({where:{id:two.id}})).ownerId,sales.id);
  assert.equal(await prisma.companyOwnershipAudit.count({where:{companyId:{in:[one.id,two.id]}}}),2);
});


test("sales quote delivery and order actions follow live company ownership", async () => {
 const {issueCustomerLink,confirmDelivery}=require("../app/quotation/actions.ts");
 const {updateSalesOrder}=require("../app/admin/inquiries/[id]/order-actions.ts");
 const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"Scope staff",email:`sale-${randomUUID()}@example.invalid`,role}});
 const seller=await mk("sales"),other=await mk("sales"),manager=await mk("sales_manager");
 await prisma.salesTeamMember.create({data:{managerId:manager.id,memberId:seller.id}});
 const company=await prisma.company.create({data:{name:"Quote scope",country:"ZZ",ownerId:seller.id}});
 const contact=await prisma.contact.create({data:{companyId:company.id,fullName:"Fixture",email:"scope@example.invalid"}});
 const inquiry=await prisma.inquiry.create({data:{companyId:company.id,contactId:contact.id,application:"Synthetic procurement"}});
 const quote=await prisma.quotation.create({data:{inquiryId:inquiry.id,quotationNumber:`SCOPE-${randomUUID()}`}});
 const revision=await prisma.quotationRevision.create({data:{quotationId:quote.id,version:1,reviewedById:seller.id,snapshot:{quotationNumber:quote.quotationNumber,validUntil:"2099-11-30",currency:"USD",lines:[{quantity:1,unitPrice:"1.00"}]}}});
 await prisma.quotationApproval.create({data:{revisionId:revision.id,requestedById:seller.id,status:"INTERNAL_APPROVED"}});
 session={user:{id:other.id,role:"sales"}};await assert.rejects(issueCustomerLink(revision.id),/SALES_ACCESS_DENIED/);
 assert.equal(await prisma.quotationCustomerLink.count({where:{revisionId:revision.id}}),0);
 session={user:{id:seller.id,role:"sales"}};const link=await issueCustomerLink(revision.id);assert.ok(link);
 session={user:{id:manager.id,role:"sales_manager"}};assert.ok(await confirmDelivery(revision.id,link.generation,true));
 await prisma.salesTeamMember.delete({where:{managerId_memberId:{managerId:manager.id,memberId:seller.id}}});
 await assert.rejects(updateSalesOrder(revision.id,"confirm","PO"),/SALES_ACCESS_DENIED/);
 await prisma.company.update({where:{id:company.id},data:{ownerId:other.id}});
 session={user:{id:seller.id,role:"sales"}};await assert.rejects(issueCustomerLink(revision.id),/SALES_ACCESS_DENIED/);
 session={user:{id:other.id,role:"sales"}};assert.ok(await issueCustomerLink(revision.id));
});


test("sales approvals enforce owner scope and requester-reviewer separation", async () => {
 const {requestQuotationApproval,decideQuotationApproval}=require("../app/admin/inquiries/[id]/quote/approval/actions.ts");
 const mk=(role,approval)=>prisma.user.create({data:{id:randomUUID(),name:"Approval fixture",email:`approval-${randomUUID()}@example.invalid`,role,quotationApprovalRole:approval}});
 const seller=await mk("sales","REQUESTER"),other=await mk("sales","REQUESTER"),manager=await mk("sales_manager","REVIEWER");
 await prisma.salesTeamMember.create({data:{managerId:manager.id,memberId:seller.id}});
 const company=await prisma.company.create({data:{name:"Approval scoped fixture",country:"ZZ",ownerId:seller.id}});
 const contact=await prisma.contact.create({data:{companyId:company.id,fullName:"Fixture",email:"scope@example.invalid"}});
 const inquiry=await prisma.inquiry.create({data:{companyId:company.id,contactId:contact.id,application:"Synthetic request"}});
 const quote=await prisma.quotation.create({data:{inquiryId:inquiry.id,quotationNumber:`APP-${randomUUID()}`,status:"READY"}});
 const revision=await prisma.quotationRevision.create({data:{quotationId:quote.id,version:1,reviewedById:seller.id,snapshot:{validUntil:"2099-12-31"}}});
 const f=new FormData();f.set("inquiryId",inquiry.id);f.set("revisionId",revision.id);f.set("internalOnly","yes");f.set("requestNote","");
 session={user:{id:other.id,role:"sales"}};await assert.rejects(requestQuotationApproval(f));
 assert.equal(await prisma.quotationApproval.count({where:{revisionId:revision.id}}),0);
 session={user:{id:seller.id,role:"sales"}};await assert.rejects(requestQuotationApproval(f));
 assert.equal((await prisma.quotationApproval.findUniqueOrThrow({where:{revisionId:revision.id}})).status,"PENDING");
 await prisma.user.update({where:{id:seller.id},data:{quotationApprovalRole:"REVIEWER"}});
 const d=new FormData();d.set("inquiryId",inquiry.id);d.set("revisionId",revision.id);d.set("decision","approve");d.set("decisionNote","");d.set("checkedVersion","yes");d.set("checkedScope","yes");
 await assert.rejects(decideQuotationApproval(d));assert.equal((await prisma.quotationApproval.findUniqueOrThrow({where:{revisionId:revision.id}})).status,"PENDING");
 session={user:{id:manager.id,role:"sales_manager"}};await assert.rejects(decideQuotationApproval(d));
 assert.equal((await prisma.quotationApproval.findUniqueOrThrow({where:{revisionId:revision.id}})).status,"INTERNAL_APPROVED");
});


test("operations access requires explicit purpose-specific customer grants", async () => {
 const {updateCompanyGrant}=require("../app/admin/customers/actions.ts");const {updateSalesOrder}=require("../app/admin/inquiries/[id]/order-actions.ts");
 const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"Grant fixture",email:`grant-${randomUUID()}@example.invalid`,role}});
 const admin=await mk("admin"),ops=await mk("operations"),other=await mk("operations");
 const company=await prisma.company.create({data:{name:"Grant customer",country:"ZZ"}});
 const contact=await prisma.contact.create({data:{companyId:company.id,fullName:"Fixture",email:"fixture@example.invalid"}});
 const inquiry=await prisma.inquiry.create({data:{companyId:company.id,contactId:contact.id,application:"Synthetic"}});
 const quote=await prisma.quotation.create({data:{inquiryId:inquiry.id,quotationNumber:`OPS-${randomUUID()}`}});
 const revision=await prisma.quotationRevision.create({data:{quotationId:quote.id,version:1,reviewedById:admin.id,snapshot:{validUntil:"2099-01-01",currency:"USD",lines:[{quantity:1,unitPrice:"1"}]}}});
 const order=await prisma.salesOrder.create({data:{quotationId:quote.id,version:1,purchaseReference:"PO"}});
 const f=new FormData();f.set("companyId",company.id);f.set("userId",ops.id);f.set("operation","grant");
 session={user:{id:ops.id,role:"operations"}};await assert.rejects(updateCompanyGrant(f));await assert.rejects(updateSalesOrder(revision.id,"ship","TRACK"),/SALES_ACCESS_DENIED/);
 session={user:{id:admin.id,role:"admin"}};await updateCompanyGrant(f);
 session={user:{id:other.id,role:"operations"}};await assert.rejects(updateSalesOrder(revision.id,"ship","TRACK"),/SALES_ACCESS_DENIED/);
 session={user:{id:ops.id,role:"operations"}};await assert.rejects(updateSalesOrder(revision.id,"cancel",""));assert.equal(await updateSalesOrder(revision.id,"ship","TRACK"),true);
 assert.equal((await prisma.salesOrder.findUniqueOrThrow({where:{id:order.id}})).status,"SHIPPED");
 session={user:{id:admin.id,role:"admin"}};f.set("purpose","OPERATIONS");f.set("operation","revoke");await updateCompanyGrant(f);
 session={user:{id:ops.id,role:"operations"}};await assert.rejects(updateSalesOrder(revision.id,"deliver",""),/SALES_ACCESS_DENIED/);
});


test("analytics and exports use explicit grants and hide analyst amounts", async () => {
 const {getAnalytics,getAnalyticsForecast}=require("../lib/analytics.ts");
 const {reportSheets,csvReport}=require("../lib/analytics-report.ts");
 const {updateCompanyGrant}=require("../app/admin/customers/actions.ts");
 const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"Analytics scope",email:`scope-${randomUUID()}@example.invalid`,role}});
 const admin=await mk("admin"),finance=await mk("finance"),analyst=await mk("analyst");
 async function seed(country,model,amount){
  const company=await prisma.company.create({data:{name:`Analytics ${randomUUID()}`,country}});
  const contact=await prisma.contact.create({data:{companyId:company.id,fullName:"Fixture",email:"fixture@example.invalid"}});
  const inquiry=await prisma.inquiry.create({data:{companyId:company.id,contactId:contact.id,application:"Scope fixture",createdAt:new Date("2025-02-01T00:00:00Z"),items:{create:{modelSnapshot:model,quantity:1}}}});
  const quote=await prisma.quotation.create({data:{inquiryId:inquiry.id,quotationNumber:`SCOPE-${randomUUID()}`,createdAt:new Date("2025-02-02T00:00:00Z")}});
  await prisma.quotationRevision.create({data:{quotationId:quote.id,version:1,reviewedById:admin.id,snapshot:{currency:"USD",lines:[{modelCode:model,description:model,quantity:1,unitPrice:amount}]}}});
  await prisma.salesOrder.create({data:{quotationId:quote.id,version:1,purchaseReference:"PO",createdAt:new Date("2025-02-03T00:00:00Z")}});return company;
 }
 const allowed=await seed("ZX-SCOPE","VISIBLE-SCOPE","73.00"),hidden=await seed("ZY-SCOPE","HIDDEN-SCOPE","99.00");
 const form=new FormData();form.set("companyId",allowed.id);form.set("operation","grant");session={user:{id:admin.id,role:"admin"}};
 for(const u of [finance,analyst]){form.set("userId",u.id);await updateCompanyGrant(form);}
 const query={days:"custom",start:"2025-02-01",end:"2025-02-28"};
 const f=await getAnalytics(query,{viewer:finance});assert.equal(f.rfqs,1);assert.deepEqual(f.amounts,["USD 73.00"]);
 assert.ok(f.countries.some(x=>x.country==="ZX-SCOPE"));assert.ok(!f.countries.some(x=>x.country==="ZY-SCOPE"));
 assert.ok(f.historicalProducts.some(x=>x.model==="VISIBLE-SCOPE"));assert.ok(!f.historicalProducts.some(x=>x.model==="HIDDEN-SCOPE"));
 const a=await getAnalytics(query,{viewer:analyst});assert.equal(a.rfqs,1);assert.deepEqual(a.amounts,[]);assert.equal(a.financialVisible,false);
 const forecast=await getAnalyticsForecast(query,new Date("2025-03-01T00:00:00Z"),analyst);assert.equal(forecast.rfq.history.reduce((n,x)=>n+x.count,0),1);
 const csv=csvReport(reportSheets(a,forecast));assert.ok(!csv.includes("73.00") && !csv.includes("99.00") && !csv.includes("HIDDEN-SCOPE"));
 form.set("userId",finance.id);form.set("purpose","FINANCE");form.set("operation","revoke");await updateCompanyGrant(form);
 assert.equal((await getAnalytics(query,{viewer:finance})).rfqs,0);assert.ok(hidden.id);
});


test("company grants are purpose-specific when staff roles change", async () => {
 const {companyScope}=require("../lib/company-scope.ts");
 const user=await prisma.user.create({data:{id:randomUUID(),name:"Grant switch",email:`switch-${randomUUID()}@example.invalid`,role:"operations"}});
 const company=await prisma.company.create({data:{name:"Grant role fixture",country:"ZZ"}});
 await prisma.companyAccessGrant.create({data:{userId:user.id,companyId:company.id,purpose:"OPERATIONS"}});
 assert.equal(await prisma.company.count({where:{id:company.id,AND:[companyScope(user)]}}),1);
 const finance=await prisma.user.update({where:{id:user.id},data:{role:"finance"}});
 assert.equal(await prisma.company.count({where:{id:company.id,AND:[companyScope(finance)]}}),0);
 await prisma.companyAccessGrant.create({data:{userId:user.id,companyId:company.id,purpose:"FINANCE"}});
 assert.equal(await prisma.company.count({where:{id:company.id,AND:[companyScope(finance)]}}),1);
});


test("concurrent ownership, team, grant and disable changes block stale order writes", async () => {
 const {updateSalesOrder}=require("../app/admin/inquiries/[id]/order-actions.ts");
 const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"Race fixture",email:`race-${randomUUID()}@example.invalid`,role}});
 const admin=await mk("admin"),seller=await mk("sales"),other=await mk("sales"),manager=await mk("sales_manager"),ops=await mk("operations");
 const company=await prisma.company.create({data:{name:"Race company",country:"ZZ",ownerId:seller.id}});
 const contact=await prisma.contact.create({data:{companyId:company.id,fullName:"Fixture",email:"race@example.invalid"}});
 const inquiry=await prisma.inquiry.create({data:{companyId:company.id,contactId:contact.id,application:"Race fixture"}});
 const quote=await prisma.quotation.create({data:{inquiryId:inquiry.id,quotationNumber:`RACE-${randomUUID()}`}});
 const revision=await prisma.quotationRevision.create({data:{quotationId:quote.id,version:1,reviewedById:admin.id,snapshot:{currency:"USD",validUntil:"2099-12-31",lines:[{quantity:1,unitPrice:"1.00"}]}}});
 const order=await prisma.salesOrder.create({data:{quotationId:quote.id,version:1,purchaseReference:"RACE"}});
 async function race(actor, change) {
   let ready,release;const locked=new Promise(r=>ready=r),gate=new Promise(r=>release=r);
   const changer=prisma.$transaction(async tx=>{await tx.$executeRaw`SELECT pg_advisory_xact_lock(104283719)`;await change(tx);ready();await gate;},{timeout:15000});
   await locked;session={user:{id:actor.id,role:actor.role}};
   const writer=updateSalesOrder(revision.id,"ship","TRACK").then(()=>null,e=>e);
   release();await changer;const error=await writer;assert.match(String(error?.message),/SALES_ACCESS_DENIED/);
   assert.equal((await prisma.salesOrder.findUniqueOrThrow({where:{id:order.id}})).status,"CONFIRMED");
 }
 await race(seller,tx=>tx.company.update({where:{id:company.id},data:{ownerId:other.id}}));
 await prisma.company.update({where:{id:company.id},data:{ownerId:seller.id}});
 await prisma.salesTeamMember.create({data:{managerId:manager.id,memberId:seller.id}});
 await race(manager,tx=>tx.salesTeamMember.delete({where:{managerId_memberId:{managerId:manager.id,memberId:seller.id}}}));
 await prisma.companyAccessGrant.create({data:{userId:ops.id,companyId:company.id,purpose:"OPERATIONS"}});
 await race(ops,tx=>tx.companyAccessGrant.delete({where:{userId_companyId_purpose:{userId:ops.id,companyId:company.id,purpose:"OPERATIONS"}}}));
 await prisma.companyAccessGrant.create({data:{userId:ops.id,companyId:company.id,purpose:"OPERATIONS"}});
 await race(ops,tx=>tx.user.update({where:{id:ops.id},data:{banned:true}}));
});


test("product demand is limited to explicitly granted companies", async () => {
 const {getProductDemand,getProductDemandTotal}=require("../lib/product-demand.ts");const {updateCompanyGrant}=require("../app/admin/customers/actions.ts");
 const mk=role=>prisma.user.create({data:{id:randomUUID(),name:"Demand fixture",email:`demand-${randomUUID()}@example.invalid`,role}});
 const admin=await mk("admin"),manager=await mk("product_manager");
 async function seed(model,qty) {const company=await prisma.company.create({data:{name:`Demand ${randomUUID()}`,country:"ZZ"}});const contact=await prisma.contact.create({data:{companyId:company.id,fullName:"Fixture",email:"fixture@example.invalid"}});await prisma.inquiry.create({data:{companyId:company.id,contactId:contact.id,application:"Demand fixture",items:{create:{modelSnapshot:model,productNameSnapshot:model,quantity:qty}}}});return company;}
 const allowed=await seed("ALLOW-DEMAND",3),hidden=await seed("HIDDEN-DEMAND",9);
 assert.equal(await getProductDemandTotal(manager),0);
 const f=new FormData();f.set("companyId",allowed.id);f.set("userId",manager.id);f.set("operation","grant");session={user:{id:admin.id,role:"admin"}};await updateCompanyGrant(f);
 assert.equal(await getProductDemandTotal(manager),3);const rows=await getProductDemand(manager);assert.ok(rows.some(x=>x.modelSnapshot==="ALLOW-DEMAND"));assert.ok(!rows.some(x=>x.modelSnapshot==="HIDDEN-DEMAND"));
 const changed=await prisma.user.update({where:{id:manager.id},data:{role:"analyst"}});
 const {getAnalytics}=require("../lib/analytics.ts");assert.equal((await getAnalytics({days:"30"},{viewer:changed})).rfqs,0);
 assert.ok(hidden.id);
});

test("catalog search paginates real published products and searches recorded specifications", async () => {
 const {searchCatalog}=require("../lib/catalog-search.ts");
 const prefix=`catalog-${randomUUID()}`;
 await prisma.product.createMany({data:Array.from({length:15},(_,i)=>({name:`${prefix} ${String(i).padStart(2,"0")}`,slug:`${prefix}-${i}`,modelCode:`${prefix}-m${i}`,category:"robotic-arms",isPublished:true,isDemo:false,specifications:[{label:"Payload",value:"42",unit:"kg"}]}))});
 await prisma.product.create({data:{name:`${prefix} private`,slug:`${prefix}-private`,modelCode:`${prefix}-private`,category:"robotic-arms",isPublished:false,isDemo:false}});
 await prisma.product.create({data:{name:`${prefix} demo`,slug:`${prefix}-demo`,modelCode:`${prefix}-demo`,category:"robotic-arms",isPublished:true,isDemo:true}});
 const first=await searchCatalog({query:prefix,category:"robotic-arms",preview:false,page:1,sort:"name"});
 const second=await searchCatalog({query:prefix,category:"robotic-arms",preview:false,page:2,sort:"name"});
 assert.equal(first.total,15);assert.equal(first.products.length,12);assert.equal(second.products.length,3);
 assert.equal(new Set([...first.products,...second.products].map(row=>row.id)).size,15);
 assert.ok(first.products.every(row=>row.isPublished&&!row.isDemo));
 const specs=await searchCatalog({query:"42",category:"robotic-arms",preview:false,page:1,sort:"featured"});
 assert.ok(specs.products.some(row=>row.name.startsWith(prefix)));
 const exact=await searchCatalog({query:`${prefix}-m7`,category:"",preview:false,page:1,sort:"featured"});assert.equal(exact.products[0].modelCode,`${prefix}-m7`);
});

test("structured catalog filters require explicit values and authorized draft edits", async () => {
 const {updateProductFilters}=require("../app/admin/products/actions.ts");
 const {searchCatalog}=require("../lib/catalog-search.ts");
 const admin=await prisma.user.create({data:{id:randomUUID(),name:"Product filter admin",email:`filter-${randomUUID()}@example.invalid`,role:"admin"}});
 const other=await prisma.user.create({data:{id:randomUUID(),name:"Filter guest",email:`filter-${randomUUID()}@example.invalid`,role:"sales"}});
 const tag=randomUUID();const product=await prisma.product.create({data:{name:`Filter ${tag}`,slug:`filter-${tag}`,modelCode:`FILTER-${tag}`,category:"robotic-arms",applications:["Welding"]}});
 const unknown=await prisma.product.create({data:{name:`Unknown ${tag}`,slug:`unknown-${tag}`,modelCode:`UNKNOWN-${tag}`,category:"robotic-arms",applications:["Welding"],isPublished:true}});
 const form=new FormData();for(const [key,value] of Object.entries({id:product.id,payloadKg:"12.5",reachMm:"800",repeatabilityMm:"0.03",markets:"DE, US"}))form.set(key,value);
 session={user:{id:other.id,role:"sales"}};await assert.rejects(updateProductFilters(form));assert.equal(await prisma.productMetricValue.count({where:{productId:product.id}}),0);
 session={user:{id:admin.id,role:"admin"}};await assert.rejects(updateProductFilters(form),e=>e.digest?.includes("result=updated"));
 await prisma.product.update({where:{id:product.id},data:{isPublished:true}});
 const input={query:tag,category:"",preview:false,page:1,sort:"featured",filters:{payloadMin:12,payloadMax:13,reachMin:700,market:"DE",application:"weld"}};
 const found=await searchCatalog(input);assert.deepEqual(found.products.map(row=>row.id),[product.id]);assert.ok(!found.products.some(row=>row.id===unknown.id));
 assert.equal((await searchCatalog({...input,filters:{...input.filters,market:"FR"}})).products.length,0);
 await assert.rejects(updateProductFilters(form),e=>e.digest?.includes("result=edit-blocked"));
 assert.equal(await prisma.productMetricValue.count({where:{productId:product.id}}),3);
 const {readProductMetric}=require("../lib/product-selection.ts");const selected=await prisma.product.findUniqueOrThrow({where:{id:product.id},include:{metrics:true}});
 assert.equal(readProductMetric(selected,"payloadKg"),12.5);
});

test("system status protects operational data and reports real queue counts", async () => {
 const Page=require("../app/admin/system/status/page.tsx").default;let child=Page().props.children;
 session={user:{role:"user"}};await assert.rejects(child.type(child.props));
 session={user:{role:"admin"}};child=Page().props.children;const html=renderToStaticMarkup(await child.type(child.props));
 assert.match(html,/System Status/);assert.match(html,/Migration history/);assert.match(html,/Mail worker/);assert.match(html,/Database<\/h2><p[^>]*>Ready<\/p>/);
 assert.match(html,/Mail worker<\/h2><p[^>]*>No instances registered<\/p>/);
 const queueRows = await prisma.mailEvent.groupBy({
   by:["status"], _count:{_all:true}
 });
 const queueCard = html.match(/Mail tasks<\/h2><p[^>]*>([^<]*)<\/p>/);
 assert.ok(queueCard);
 const expectedQueue = queueRows.map(row => `${row.status}: ${row._count._all}`).sort();
 const actualQueue = queueCard[1] === "No tasks" ? [] : queueCard[1].split(" · ").sort();
 assert.deepEqual(actualQueue, expectedQueue);
 const target = new URL(process.env.DATABASE_URL);
 assert.ok(startupConfirmed && target.hostname === "127.0.0.1" && target.username === "fixture" && target.port !== "5432");
 const ids = [randomUUID(), randomUUID()];
 const now = new Date();
 const stale = new Date(now.getTime() - 180000);
 try {
   await prisma.workerHeartbeat.createMany({
     data: [
       {workerId:ids[0], kind:"mail", instance:"test-active", pid:1, status:"RUNNING", startedAt:now, lastBeatAt:now},
       {workerId:ids[1], kind:"mail", instance:"test-stale", pid:2, status:"RUNNING", startedAt:stale, lastBeatAt:stale}
     ]
   });
   const workerHtml = renderToStaticMarkup(await child.type(child.props));
   assert.match(workerHtml,/Mail worker<\/h2><p[^>]*>1 active · 1 stale · 2 total<\/p>/);
   assert.ok(!workerHtml.includes(process.env.DATABASE_URL));
 } finally {
   await prisma.workerHeartbeat.deleteMany({
     where:{workerId:{in:ids}}
   });
 }assert.ok(!html.includes(process.env.DATABASE_URL));
});

test("SEO inventory enumerates public records in bounded authorized batches", async () => {
 const {GET}=require("../app/api/admin/marketing/seo/manifest/route.ts");const tag=randomUUID();
 await prisma.product.createMany({data:Array.from({length:23},(_,i)=>({name:`SEO fixture ${i}`,modelCode:`SEO-${tag}-${i}`,slug:`seo-${tag}-${i}`,category:"robotic-arms",isPublished:true,isDemo:false}))});
 await prisma.product.create({data:{name:"SEO draft",modelCode:`SEO-DRAFT-${tag}`,slug:`seo-draft-${tag}`,category:"robotic-arms",isPublished:false}});
 try {session={user:{role:"user"}};await assert.rejects(GET(new Request("http://localhost/api/admin/marketing/seo/manifest")));session={user:{role:"admin"}};
 const all=[];let offset=0,total;for(let i=0;i<20;i++){const response=await GET(new Request(`http://localhost/api/admin/marketing/seo/manifest?offset=${offset}`));assert.equal(response.status,200);const result=await response.json();assert.ok(result.paths.length<=20);total=result.total;all.push(...result.paths);if(result.next===null)break;offset=result.next;}
 assert.equal(all.length,total);assert.equal(all.filter(path=>path.startsWith(`/products/seo-${tag}-`)).length,23);assert.ok(!all.includes(`/products/seo-draft-${tag}`));assert.equal(new Set(all).size,all.length);
 assert.equal((await GET(new Request("http://localhost/api/admin/marketing/seo/manifest?offset=-1"))).status,400);
 } finally {await prisma.product.deleteMany({where:{OR:[{slug:{startsWith:`seo-${tag}-`}},{slug:`seo-draft-${tag}`}]}});}
});

test("category attributes validate units, permissions and dynamic catalog filters", async () => {
 const {saveDefinition,saveAttribute}=require("../app/admin/products/attributes/actions.ts"),{searchCatalog}=require("../lib/catalog-search.ts");
 const admin=await prisma.user.create({data:{id:randomUUID(),name:"Attribute admin",email:`attr-${randomUUID()}@example.invalid`,role:"admin"}});
 const sales=await prisma.user.create({data:{id:randomUUID(),name:"Attribute guest",email:`attr-${randomUUID()}@example.invalid`,role:"sales"}});
 const tag=randomUUID();const product=await prisma.product.create({data:{name:`Dynamic ${tag}`,slug:`dynamic-${tag}`,modelCode:`DYNAMIC-${tag}`,category:"robotic-arms"}});
 const makeForm=(values)=>{const form=new FormData();for(const [key,value] of Object.entries(values))form.set(key,value);return form;};
 const createDef=async (key,kind,extra={})=>{const form=makeForm({id:"",category:"robotic-arms",key:`${key}-${tag.slice(0,12)}`,label:key,kind,standardUnit:"",allowedUnits:"",options:"",filterable:"yes",...extra});await assert.rejects(saveDefinition(form),e=>e.digest?.includes("result=saved"));return prisma.productAttributeDefinition.findUniqueOrThrow({where:{category_key:{category:"robotic-arms",key:`${key}-${tag.slice(0,12)}`}}});};
 session={user:{id:sales.id,role:"sales"}};await assert.rejects(saveDefinition(makeForm({})));
 session={user:{id:admin.id,role:"admin"}};
 const number=await createDef("travel","NUMBER",{standardUnit:"mm",allowedUnits:"mm,cm,in"}),text=await createDef("controller","TEXT"),option=await createDef("enclosure","ENUM",{options:"Indoor,Outdoor"}),flag=await createDef("washdown","BOOLEAN");
 const otherForm=makeForm({id:"",category:"mobile-robots",key:`travel-${tag.slice(0,12)}`,label:"Travel",kind:"NUMBER",standardUnit:"m",allowedUnits:"m,cm",options:"",filterable:"yes"});await assert.rejects(saveDefinition(otherForm),e=>e.digest?.includes("result=saved"));
 const otherDefinition=await prisma.productAttributeDefinition.findUniqueOrThrow({where:{category_key:{category:"mobile-robots",key:`travel-${tag.slice(0,12)}`}}});
 await assert.rejects(saveAttribute(makeForm({productId:product.id,attributeId:otherDefinition.id,value:"1",unit:"m"})),e=>e.digest?.includes("result=edit-blocked"));
 const save=async (attributeId,value,unit="")=>{await assert.rejects(saveAttribute(makeForm({productId:product.id,attributeId,value,unit})),e=>e.digest?.includes("result=updated"));};
 await assert.rejects(saveAttribute(makeForm({productId:product.id,attributeId:number.id,value:"1",unit:"kg"})),e=>e.digest?.includes("result=edit-blocked"));
 await save(number.id,"10","cm");await save(text.id,"Series A");await save(option.id,"Outdoor");await save(flag.id,"true");
 assert.equal((await prisma.productAttributeValue.findUniqueOrThrow({where:{productId_attributeId:{productId:product.id,attributeId:number.id}}})).numberValue.toString(),"100");
 await prisma.product.update({where:{id:product.id},data:{isPublished:true}});
 const input={query:tag,category:"robotic-arms",preview:false,page:1,sort:"featured",filters:{attributes:[{id:number.id,kind:"NUMBER",min:"99",max:"101"},{id:option.id,kind:"ENUM",value:"Outdoor"},{id:flag.id,kind:"BOOLEAN",value:"true"},{id:text.id,kind:"TEXT",value:"Series A"}]}};
 assert.deepEqual((await searchCatalog(input)).products.map(row=>row.id),[product.id]);
 assert.equal((await searchCatalog({...input,filters:{attributes:[{id:number.id,kind:"NUMBER",min:"101"}]}})).products.length,0);
 await assert.rejects(saveAttribute(makeForm({productId:product.id,attributeId:flag.id,value:"false",unit:""})),e=>e.digest?.includes("result=edit-blocked"));
});

test("multi-line RFQ is atomic, idempotent and preserves item requirements", async () => {
 const tag=randomUUID();
 const products=[];
 for(let i=0;i<2;i++) products.push(await prisma.product.create({data:{name:`Synthetic ${tag} ${i}`,slug:`rfq-${tag}-${i}`,modelCode:`RFQ-${tag}-${i}`,category:"robotic-arms",isPublished:true,isDemo:false}}));
 const items=products.map((product,i)=>({productId:product.id,product:product.modelCode,quantity:i+1,requirements:`Requirement ${i}`}));
 const company=`Multi ${tag}`;
 const body={...buyer,company,email:`multi-${tag}@example.invalid`,items};
 const request=(key,value=body)=>POST(new Request("http://localhost/api/inquiries",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify(value)}));
 const failed=await request(randomUUID(),{...body,items:[items[0],{...items[1],productId:randomUUID()}]});
 assert.equal(failed.status,400);assert.equal(await prisma.company.count({where:{name:company}}),0);
 const key=randomUUID();const responses=await Promise.all(Array.from({length:4},()=>request(key)));
 assert.deepEqual(responses.map(response=>response.status).sort(),[200,200,200,201]);
 const inquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:key},include:{items:true}});
 assert.equal(inquiry.items.length,2);
 for(const item of items){const actual=inquiry.items.find(row=>row.productId===item.productId);assert.equal(actual.requirements,item.requirements);assert.equal(actual.quantity,item.quantity);assert.equal(actual.modelSnapshot,item.product)}
 const requester=await prisma.user.create({data:{id:randomUUID(),name:"Multi requester",email:`mr-${tag}@example.invalid`,role:"admin",quotationApprovalRole:"REQUESTER"}});
 const reviewer=await prisma.user.create({data:{id:randomUUID(),name:"Multi reviewer",email:`mv-${tag}@example.invalid`,role:"admin",quotationApprovalRole:"REVIEWER"}});
 session={user:{id:requester.id,role:"admin"}};
 const form=new FormData();
 const quoteLines=items.map((item,i)=>({inquiryItemId:inquiry.items.find(row=>row.productId===item.productId).id,modelCode:i===0?item.product:"CUSTOM-SALES-CODE",description:products[i].name,quantity:item.quantity,unitPrice:i===0?"10.00":"20.00"}));
 for(const [field,value] of Object.entries({inquiryId:inquiry.id,currency:"USD",incoterm:"FOB",deliveryPlace:"Shanghai",leadTime:"Four weeks",paymentTerms:"Bank transfer",validUntil:"2099-12-31",notes:"",lines:JSON.stringify(quoteLines)}))form.set(field,value);
 const {saveQuotation}=require("../app/admin/inquiries/[id]/quote/actions.ts");
 form.set("lines",JSON.stringify([{...quoteLines[0],inquiryItemId:randomUUID()},quoteLines[1]]));assert.equal((await saveQuotation({ok:false,message:"",fieldErrors:{},reviewIssues:[]},form)).ok,false);assert.equal(await prisma.quotation.count({where:{inquiryId:inquiry.id}}),0);form.set("lines",JSON.stringify(quoteLines));
 assert.equal((await saveQuotation({ok:false,message:"",fieldErrors:{},reviewIssues:[]},form)).ok,true);
 const ready=new FormData();ready.set("inquiryId",inquiry.id);
 await assert.rejects(require("../app/admin/inquiries/[id]/quote/review-actions.ts").markQuotationReady(ready),error=>error.digest?.includes("notice=ready"));
 const quote=await prisma.quotation.findUniqueOrThrow({where:{inquiryId:inquiry.id},include:{revisions:true}});
 const revision=quote.revisions[0];assert.equal(revision.snapshot.currency,"USD");
 assert.deepEqual(revision.snapshot.lines.map(line=>[line.modelCode,line.quantity,line.unitPrice]),[[items[0].product,1,"10"],["CUSTOM-SALES-CODE",2,"20"]]);
 assert.deepEqual(revision.snapshot.lines.map(line=>line.requirements),["Requirement 0","Requirement 1"]);
 await prisma.inquiryItem.updateMany({where:{inquiryId:inquiry.id,productId:products[0].id},data:{requirements:"Changed after quotation"}});
 const {requestQuotationApproval,decideQuotationApproval}=require("../app/admin/inquiries/[id]/quote/approval/actions.ts");
 const approval=new FormData();for(const [k,v] of Object.entries({inquiryId:inquiry.id,revisionId:revision.id,internalOnly:"yes",requestNote:""}))approval.set(k,v);
 await assert.rejects(requestQuotationApproval(approval));
 const decision=new FormData();for(const [k,v] of Object.entries({inquiryId:inquiry.id,revisionId:revision.id,decision:"approve",decisionNote:"",checkedVersion:"yes",checkedScope:"yes"}))decision.set(k,v);
 session={user:{id:reviewer.id,role:"admin"}};await assert.rejects(decideQuotationApproval(decision));
 assert.equal((await prisma.quotationApproval.findUniqueOrThrow({where:{revisionId:revision.id}})).status,"INTERNAL_APPROVED");
 session={user:{id:requester.id,role:"admin"}};
 const {issueCustomerLink,confirmDelivery,respondToQuotation,readCustomerQuotation}=require("../app/quotation/actions.ts");
 const issued=await issueCustomerLink(revision.id);const confirmation=await confirmDelivery(revision.id,issued.generation,true);
 const displayed=await readCustomerQuotation(issued.token);assert.equal(displayed.subtotal,"USD 50.00");assert.equal(displayed.lines.length,2);assert.deepEqual(displayed.lines.map(line=>line.requirements),["Requirement 0","Requirement 1"]);
 const pdfResponse=await require("../app/api/quotation/pdf/route.ts").POST(new Request("http://localhost/api/quotation/pdf",{method:"POST",headers:{authorization:`Bearer ${issued.token}`}}));
 assert.equal(pdfResponse.status,200);const pdfPath=path.join(cluster,"multi-quote.pdf");writeFileSync(pdfPath,Buffer.from(await pdfResponse.arrayBuffer()));
 const pdfText=execFileSync("python",["-c","from pypdf import PdfReader; import sys; print(' '.join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))",pdfPath],{encoding:"utf8"});
 for(const expected of [items[0].product,"CUSTOM-SALES-CODE","Requirement0","Requirement1","50.00","10","20"]) assert.ok(pdfText.replace(/\s/g,"").includes(expected),`missing PDF field: ${expected}`);
 assert.equal(await respondToQuotation(issued.token,confirmation,"ACCEPTED",""),true);
 const {updateSalesOrder}=require("../app/admin/inquiries/[id]/order-actions.ts");
 assert.equal(await updateSalesOrder(revision.id,"confirm","SYNTHETIC-PO"),true);
 assert.equal(await updateSalesOrder(revision.id,"ship","SYNTHETIC-SHIP"),true);
 assert.equal(await updateSalesOrder(revision.id,"deliver",""),true);
 const order=await prisma.salesOrder.findUniqueOrThrow({where:{quotationId:quote.id},include:{revision:true}});
 assert.equal(order.status,"DELIVERED");assert.equal(order.version,1);assert.deepEqual(order.revision.snapshot,revision.snapshot);
 assert.equal((await request(key,{...body,items:[items[0],{...items[1],requirements:"changed"}]})).status,409);
 await prisma.product.update({where:{id:products[0].id},data:{isPublished:false}});
 assert.equal((await request(key)).status,200);
 assert.equal((await request(randomUUID())).status,400);
 assert.equal(await prisma.company.count({where:{name:company}}),1);
 await prisma.product.update({where:{id:products[0].id},data:{isPublished:true}});
 const rollbackKey=randomUUID(), rollbackCompany=`Rollback ${tag}`;
 const rollbackBody={...body,company:rollbackCompany,items:[items[0],{...items[1],quantity:794127}]};
 await prisma.$executeRaw`ALTER TABLE inquiry_items ADD CONSTRAINT multi_fixture_failure CHECK (quantity <> 794127)`;
 try { assert.equal((await request(rollbackKey,rollbackBody)).status,500); assert.equal(await prisma.company.count({where:{name:rollbackCompany}}),0); assert.equal(await prisma.inquiry.count({where:{submissionKey:rollbackKey}}),0); }
 finally { await prisma.$executeRaw`ALTER TABLE inquiry_items DROP CONSTRAINT multi_fixture_failure`; }
 assert.equal((await request(rollbackKey,rollbackBody)).status,201);
 assert.equal((await request(rollbackKey,rollbackBody)).status,200);
});

test("item requirements migration preserves existing inquiry records", async () => {
 const {Client}=require("pg"); const database=`upgrade_${randomUUID().replaceAll("-","")}`;
 const control=new Client({connectionString:process.env.DATABASE_URL});await control.connect();
 try { await control.query(`CREATE DATABASE "${database}"`); } finally { await control.end(); }
 const target=new URL(process.env.DATABASE_URL);target.pathname=`/${database}`;
 const db=new Client({connectionString:target.toString()});await db.connect();
 try {
  const root=path.join(process.cwd(),"prisma","migrations");const dirs=readdirSync(root,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort();
  const migration="20261204110000_inquiry_item_requirements";const index=dirs.indexOf(migration);assert.equal(index,22);
  for(const directory of dirs.slice(0,index)) await db.query(readFileSync(path.join(root,directory,"migration.sql"),"utf8"));
  const company=randomUUID(),contact=randomUUID(),inquiry=randomUUID(),item=randomUUID(),quote=randomUUID(),line=randomUUID();
  await db.query('INSERT INTO companies (id,name,country,"updatedAt") VALUES ($1,$2,$3,now())',[company,"Historical fixture","ZZ"]);
  await db.query('INSERT INTO contacts (id,"companyId","fullName",email,"updatedAt") VALUES ($1,$2,$3,$4,now())',[contact,company,"Fixture","history@example.invalid"]);
  await db.query('INSERT INTO inquiries (id,"companyId","contactId",application,"updatedAt") VALUES ($1,$2,$3,$4,now())',[inquiry,company,contact,"Historical requirement"]);
  await db.query('INSERT INTO inquiry_items (id,"inquiryId","modelSnapshot","productNameSnapshot",quantity) VALUES ($1,$2,$3,$4,$5)',[item,inquiry,"OLD-MODEL","Historic product",4]);
  await db.query('INSERT INTO quotations (id,"inquiryId","quotationNumber","updatedAt") VALUES ($1,$2,$3,now())',[quote,inquiry,"HISTORIC-QUOTE"]);
  await db.query('INSERT INTO quotation_lines (id,"quotationId",description,quantity) VALUES ($1,$2,$3,$4)',[line,quote,"Historic line",4]);
  await db.query(readFileSync(path.join(root,migration,"migration.sql"),"utf8"));
  for(const directory of dirs.slice(index+1)) await db.query(readFileSync(path.join(root,directory,"migration.sql"),"utf8"));
  const row=(await db.query('SELECT "modelSnapshot","productNameSnapshot",quantity,requirements FROM inquiry_items WHERE id=$1',[item])).rows[0];
  assert.deepEqual(row,{modelSnapshot:"OLD-MODEL",productNameSnapshot:"Historic product",quantity:4,requirements:null});
  assert.deepEqual((await db.query('SELECT description,quantity,"inquiryItemId" FROM quotation_lines WHERE id=$1',[line])).rows[0],{description:"Historic line",quantity:4,inquiryItemId:null});
  for(const name of ["marketing_campaigns","traffic_events","traffic_conversions","resource_articles","product_metric_values","product_markets"]) assert.equal((await db.query('SELECT to_regclass($1) AS name',[name])).rows[0].name,name);
 } finally { await db.end(); }
});

test("campaign management persists valid public targets and rejects unauthorized edits", async () => {
 const {saveCampaign}=require("../app/admin/marketing/campaigns/actions.ts");
 const admin=await prisma.user.create({data:{id:randomUUID(),name:"Campaign admin",email:`campaign-${randomUUID()}@example.invalid`,role:"admin"}});
 const sales=await prisma.user.create({data:{id:randomUUID(),name:"Campaign sales",email:`campaign-${randomUUID()}@example.invalid`,role:"sales"}});
 const name=`Campaign ${randomUUID()}`;const form=new FormData();
 for(const [key,value] of Object.entries({name,targetPath:"/products?category=robotic-arms",source:"search",medium:"organic",content:"",term:"",status:"DRAFT"}))form.set(key,value);
 session={user:{id:sales.id,role:"sales"}};await assert.rejects(saveCampaign(form));assert.equal(await prisma.marketingCampaign.count({where:{name}}),0);
 session={user:{id:admin.id,role:"admin"}};await assert.rejects(saveCampaign(form),error=>error.digest?.includes("result=saved"));
 const campaign=await prisma.marketingCampaign.findFirstOrThrow({where:{name}});assert.equal(campaign.status,"DRAFT");assert.equal(campaign.createdById,admin.id);
 form.set("id",campaign.id);form.set("status","ACTIVE");await assert.rejects(saveCampaign(form),error=>error.digest?.includes("result=saved"));
 assert.equal((await prisma.marketingCampaign.findUniqueOrThrow({where:{id:campaign.id}})).status,"ACTIVE");
 for(const target of ["//evil.invalid", "/admin/users", "/products?email=buyer@example.invalid", "/products/nonexistent-fixture"]) { form.set("targetPath",target);await assert.rejects(saveCampaign(form),error=>error.digest?.includes("result=invalid")); }
 assert.equal((await prisma.marketingCampaign.findUniqueOrThrow({where:{id:campaign.id}})).targetPath,"/products?category=robotic-arms");
 await prisma.user.update({where:{id:admin.id},data:{banned:true}});form.set("targetPath","/products");await assert.rejects(saveCampaign(form));
 assert.equal((await prisma.marketingCampaign.findUniqueOrThrow({where:{id:campaign.id}})).targetPath,"/products?category=robotic-arms");
});

test("consented traffic is deduplicated, scoped and removable", async () => {
 const {POST:traffic}=require("../app/api/traffic/route.ts");
 const visitor=require("../lib/traffic-token.ts").issueTrafficToken();
 const event={action:"record",consent:true,visitor,id:randomUUID(),sessionId:randomUUID(),kind:"page_view",path:"/products",source:"search",medium:"organic",campaign:"fixture",device:"desktop"};
 const admin=await prisma.user.create({data:{id:randomUUID(),name:"Traffic fixture",email:`traffic-${randomUUID()}@example.invalid`,role:"admin"}});
 await prisma.marketingCampaign.create({data:{name:"fixture",source:"search",medium:"organic",targetPath:"/products",status:"ACTIVE",createdById:admin.id}});
 const send=(data,origin="http://localhost")=>traffic(new Request("http://localhost/api/traffic",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(data)}));
 assert.equal((await send({...event,consent:false})).status,400);
 assert.equal((await send(event,"https://untrusted.invalid")).status,403);
 assert.equal((await send({...event,path:"/admin/users"})).status,400);
 assert.equal((await send(event)).status,200); assert.equal((await send(event)).status,200);
 assert.equal(await prisma.trafficEvent.count({where:{id:event.id}}),1);
 assert.equal((await prisma.trafficEvent.findUniqueOrThrow({where:{id:event.id}})).campaign,"fixture");
 const {getTrafficReport}=require("../lib/traffic-report.ts");const filters={days:"7",source:"search",campaign:"fixture",interval:"week"};
 const report=await getTrafficReport(filters);assert.equal(report.total.views,1n);assert.equal(report.daily.reduce((sum,row)=>sum+row.count,0),1);
 const {GET:exportTraffic}=require("../app/api/admin/analytics/traffic/export/route.ts");const url="http://localhost/api/admin/analytics/traffic/export?days=7&source=search&campaign=fixture&interval=week";
 session={user:{id:admin.id,role:"admin"}};const csv=await exportTraffic(new Request(url+"&format=csv"));assert.equal(csv.status,200);assert.ok((await csv.text()).includes('"Page views","1"'));
 const xlsx=await exportTraffic(new Request(url+"&format=xlsx"));assert.equal(xlsx.status,200);const ExcelJS=require("exceljs-community");const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await xlsx.arrayBuffer());assert.equal(workbook.getWorksheet("Summary").getCell("B2").value,"1");
 session={user:{id:admin.id,role:"sales"}};await assert.rejects(exportTraffic(new Request(url+"&format=csv")));
 const pending={...event,id:randomUUID()};
 const [withdrawal,inFlight]=await Promise.all([send({action:"withdraw",visitor}),send(pending)]);
 assert.equal(withdrawal.status,200);assert.ok([200,403].includes(inFlight.status));
 assert.equal(await prisma.trafficEvent.count({where:{id:{in:[event.id,pending.id]}}}),0);
 assert.equal((await send({...event,id:randomUUID()})).status,403);
});

test("expired, forged and withdrawn traffic credentials cannot reactivate tracking", async () => {
 const {issueTrafficToken,validTrafficToken}=require("../lib/traffic-token.ts");const {POST:traffic}=require("../app/api/traffic/route.ts");
 const expired=issueTrafficToken(Date.now()-91*86400000), current=issueTrafficToken();
 assert.equal(validTrafficToken(expired),false);assert.equal(validTrafficToken(expired,Date.now(),true),true);
 const forged=current.slice(0,-1)+(current.endsWith("0")?"1":"0");assert.equal(validTrafficToken(forged),false);
 const send=data=>traffic(new Request("http://localhost/api/traffic",{method:"POST",headers:{origin:"http://localhost","content-type":"application/json"},body:JSON.stringify(data)}));
 const event={action:"record",consent:true,visitor:expired,id:randomUUID(),sessionId:randomUUID(),kind:"page_view",path:"/",device:"desktop"};
 assert.equal((await send(event)).status,403);assert.equal((await send({...event,visitor:forged})).status,403);
 assert.equal((await send({action:"withdraw",visitor:expired})).status,200);
 const hash=require("node:crypto").createHash("sha256").update(expired).digest("hex");
 await prisma.trafficVisitor.delete({where:{visitorHash:hash}});
 assert.equal((await send(event)).status,403);
});

test("keyword management validates public targets and administrator access", async () => {
 const {saveKeyword}=require("../app/admin/marketing/keywords/actions.ts");
 const admin=await prisma.user.create({data:{id:randomUUID(),name:"Keyword admin",email:`kw-${randomUUID()}@example.invalid`,role:"admin"}});
 const sales=await prisma.user.create({data:{id:randomUUID(),name:"Keyword sales",email:`kw-${randomUUID()}@example.invalid`,role:"sales"}});
 const form=new FormData();for(const [key,value] of Object.entries({keyword:`Robot ${randomUUID()}`,category:"Robotics",market:"EU",intent:"COMMERCIAL",target:"/products",operation:"save"}))form.set(key,value);
 session={user:{id:sales.id,role:"sales"}};await assert.rejects(saveKeyword(form));
 session={user:{id:admin.id,role:"admin"}};await assert.rejects(saveKeyword(form),e=>e.digest?.includes("result=saved"));
 const row=await prisma.marketingKeyword.findFirstOrThrow({where:{keyword:form.get("keyword")}});
 form.set("id",row.id);form.set("target","/admin/users");await assert.rejects(saveKeyword(form),e=>e.digest?.includes("result=invalid"));
 form.set("target","/solutions");await assert.rejects(saveKeyword(form),e=>e.digest?.includes("result=saved"));
 assert.equal((await prisma.marketingKeyword.findUniqueOrThrow({where:{id:row.id}})).target,"/solutions");
 form.set("operation","delete");await assert.rejects(saveKeyword(form),e=>e.digest?.includes("result=saved"));
 assert.equal(await prisma.marketingKeyword.findUnique({where:{id:row.id}}),null);
});

test("RFQ attribution requires consented session and withdrawal preserves business records", async () => {
 const {POST:traffic}=require("../app/api/traffic/route.ts");
 const visitor=require("../lib/traffic-token.ts").issueTrafficToken();const sessionId=randomUUID();
 const send=data=>traffic(new Request("http://localhost/api/traffic",{method:"POST",headers:{origin:"http://localhost","content-type":"application/json"},body:JSON.stringify(data)}));
 assert.equal((await send({action:"record",consent:true,visitor,id:randomUUID(),sessionId,kind:"page_view",path:"/products",device:"desktop"})).status,200);
 const key=randomUUID();const result=await POST(new Request("http://localhost/api/inquiries",{method:"POST",headers:{"Idempotency-Key":key,"X-Traffic-Visitor":visitor,"X-Traffic-Session":sessionId},body:JSON.stringify({...buyer,company:`Attribution ${key}`,email:`${key}@example.invalid`})}));
 assert.equal(result.status,201);const inquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:key}});
 assert.equal((await prisma.trafficConversion.findUniqueOrThrow({where:{inquiryId:inquiry.id}})).sessionId,sessionId);
 // Simulate a lost optional association after the RFQ committed; compensation is idempotent.
 await prisma.trafficConversion.delete({where:{inquiryId:inquiry.id}});
 const {POST:associate}=require("../app/api/traffic/associate/route.ts");
 const repair=(sid=sessionId)=>associate(new Request("http://localhost/api/traffic/associate",{method:"POST",headers:{origin:"http://localhost","content-type":"application/json"},body:JSON.stringify({submissionKey:key,visitor,sessionId:sid})}));
 assert.equal((await repair(randomUUID())).status,202);
 assert.equal((await repair()).status,200);assert.equal((await repair()).status,200);
 assert.equal(await prisma.trafficConversion.count({where:{inquiryId:inquiry.id}}),1);
 assert.equal((await send({action:"withdraw",visitor})).status,200);
 assert.equal(await prisma.trafficConversion.findUnique({where:{inquiryId:inquiry.id}}),null);
 assert.equal((await repair()).status,410);
 assert.ok(await prisma.inquiry.findUnique({where:{id:inquiry.id}}));
});

test("multi-touch campaign attribution and exports use real consented business records", async () => {
 const {POST:traffic}=require("../app/api/traffic/route.ts"),{getAttributionReport,getFunnelReport}=require("../lib/traffic-conversion-report.ts");
 const visitor=require("../lib/traffic-token.ts").issueTrafficToken(),tag=randomUUID();
 const requester=await prisma.user.create({data:{id:randomUUID(),name:"Journey requester",email:`jr-${tag}@example.invalid`,role:"admin",quotationApprovalRole:"REQUESTER"}}),reviewer=await prisma.user.create({data:{id:randomUUID(),name:"Journey reviewer",email:`jv-${tag}@example.invalid`,role:"admin",quotationApprovalRole:"REVIEWER"}});
 const campaigns=[`journey-a-${tag}`,`journey-b-${tag}`];for(let i=0;i<2;i++)await prisma.marketingCampaign.create({data:{name:campaigns[i],source:`channel-${i}`,medium:"organic",targetPath:"/products",status:"ACTIVE",createdById:requester.id}});
 const products=[];for(let i=0;i<2;i++)products.push(await prisma.product.create({data:{name:`Journey ${i}`,slug:`journey-${tag}-${i}`,modelCode:`JOURNEY-${tag}-${i}`,category:"robotic-arms",isPublished:true}}));
 const sessions=[randomUUID(),randomUUID(),randomUUID()];const send=async(event)=>{const response=await traffic(new Request("http://localhost/api/traffic",{method:"POST",headers:{origin:"http://localhost","content-type":"application/json"},body:JSON.stringify({action:"record",consent:true,visitor,id:randomUUID(),device:"desktop",...event})}));assert.equal(response.status,200);await new Promise(resolve=>setTimeout(resolve,5));};
 await send({sessionId:sessions[0],kind:"page_view",path:"/products",source:"channel-0",medium:"organic",campaign:campaigns[0]});
 await send({sessionId:sessions[1],kind:"page_view",path:"/products",source:"channel-1",medium:"organic",campaign:campaigns[1]});
 await send({sessionId:sessions[2],kind:"page_view",path:"/products"});await send({sessionId:sessions[2],kind:"product_view",path:`/products/${products[0].slug}`});
 const key=randomUUID(),items=products.map((p,i)=>({productId:p.id,product:p.modelCode,quantity:i+1,requirements:`Need ${i}`}));
 const result=await POST(new Request("http://localhost/api/inquiries",{method:"POST",headers:{"Idempotency-Key":key,"X-Traffic-Visitor":visitor,"X-Traffic-Session":sessions[2]},body:JSON.stringify({...buyer,company:`Journey ${tag}`,email:`journey-${tag}@example.invalid`,items})}));assert.equal(result.status,201);
 const inquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:key},include:{items:true}});session={user:{id:requester.id,role:"admin"}};
 const quoteForm=new FormData();const lines=items.map((it,i)=>({inquiryItemId:inquiry.items.find(row=>row.productId===it.productId).id,modelCode:it.product,description:products[i].name,quantity:it.quantity,unitPrice:"10"}));
 for(const [name,value] of Object.entries({inquiryId:inquiry.id,currency:"USD",incoterm:"FOB",deliveryPlace:"Shanghai",leadTime:"Four weeks",paymentTerms:"Bank transfer",validUntil:"2099-12-31",notes:"",lines:JSON.stringify(lines)}))quoteForm.set(name,value);
 assert.equal((await require("../app/admin/inquiries/[id]/quote/actions.ts").saveQuotation({ok:false,message:"",fieldErrors:{},reviewIssues:[]},quoteForm)).ok,true);
 const ready=new FormData();ready.set("inquiryId",inquiry.id);await assert.rejects(require("../app/admin/inquiries/[id]/quote/review-actions.ts").markQuotationReady(ready));
 const quote=await prisma.quotation.findUniqueOrThrow({where:{inquiryId:inquiry.id},include:{revisions:true}}),revision=quote.revisions[0];const {requestQuotationApproval,decideQuotationApproval}=require("../app/admin/inquiries/[id]/quote/approval/actions.ts");
 const ask=new FormData();for(const [k,v] of Object.entries({inquiryId:inquiry.id,revisionId:revision.id,internalOnly:"yes",requestNote:""}))ask.set(k,v);await assert.rejects(requestQuotationApproval(ask));
 const decision=new FormData();for(const [k,v] of Object.entries({inquiryId:inquiry.id,revisionId:revision.id,decision:"approve",decisionNote:"",checkedVersion:"yes",checkedScope:"yes"}))decision.set(k,v);session={user:{id:reviewer.id,role:"admin"}};await assert.rejects(decideQuotationApproval(decision));
 session={user:{id:requester.id,role:"admin"}};const {issueCustomerLink,confirmDelivery,respondToQuotation}=require("../app/quotation/actions.ts");const link=await issueCustomerLink(revision.id),code=await confirmDelivery(revision.id,link.generation,true);assert.equal(await respondToQuotation(link.token,code,"ACCEPTED",""),true);assert.equal(await require("../app/admin/inquiries/[id]/order-actions.ts").updateSalesOrder(revision.id,"confirm","JOURNEY-PO"),true);
 const first=await getAttributionReport({days:"7",product:products[0].slug,model:"first",campaign:campaigns[0]}),last=await getAttributionReport({days:"7",product:products[0].slug,model:"last",campaign:campaigns[1]});
 assert.equal(first.rows.length,1);assert.equal(last.rows.length,1);for(const report of [first,last])assert.deepEqual([report.rows[0].rfqs,report.rows[0].quotes,report.rows[0].accepted,report.rows[0].orders],[1n,1n,1n,1n]);
 const funnel=await getFunnelReport({days:"7",product:products[0].slug});assert.deepEqual(funnel.stages.filter(([label])=>["Visits","Product views","RFQ","Quotation","Customer accepted","Order"].includes(label)).map(([,count])=>count),[1n,1n,1n,1n,1n,1n]);

 // UTC_DECISION_BOUNDARY_REGRESSION
 const boundaryEnd=first.filters.end;
 const originalLink=await prisma.quotationCustomerLink.findUniqueOrThrow({
  where:{revisionId:revision.id}
 });
 assert.ok(originalLink.decidedAt);
 // UTC_EPOCH_RESTORE_REGRESSION
 const readDecisionEpoch=async()=>{
  const rows=await prisma.$queryRaw`
   SELECT
    (extract(epoch FROM "decidedAt") * 1000)::bigint AS "epochMs"
   FROM quotation_customer_links
   WHERE "revisionId"=${revision.id}::uuid
  `;
  assert.equal(rows.length,1);
  assert.equal(typeof rows[0].epochMs,"bigint");
  return rows[0].epochMs;
 };
 const originalDecisionEpoch=await readDecisionEpoch();

 // WORKER_UTC_SESSION_REGRESSION
 const {utcDatabaseUrl}=await import("../scripts/db-utc.mjs");
 const {Pool:UtcPool,Client:UtcClient}=require("pg");
 const workerUrl=new URL(process.env.DATABASE_URL);
 workerUrl.searchParams.set(
  "options",
  "-c TimeZone=Asia/Shanghai -c lock_timeout=5000"
 );
 const utcUrl=utcDatabaseUrl(workerUrl.toString());
 const utcPool=new UtcPool({
  connectionString:utcUrl,
  max:2,
  connectionTimeoutMillis:5000
 });
 const utcClient=new UtcClient({
  connectionString:utcUrl,
  connectionTimeoutMillis:5000
 });
 try {
  await utcClient.connect();
  for(const db of [utcPool,utcClient]){
   const result=await db.query(`
    SELECT
     current_setting('TimeZone') AS zone,
     current_setting('lock_timeout') AS lock_timeout,
     "decidedAt" AS decision_time,
     (extract(epoch FROM "decidedAt")*1000)::bigint AS epoch
    FROM quotation_customer_links
    WHERE "revisionId"=$1::uuid
   `,[revision.id]);
   assert.equal(result.rows.length,1);
   const row=result.rows[0];
   assert.equal(row.zone,"UTC");
   assert.equal(row.lock_timeout,"5s");
   assert.equal(Number(row.epoch),Number(originalDecisionEpoch));
   assert.equal(
    row.decision_time.getTime(),
    Number(originalDecisionEpoch)
   );
   console.log("Worker database timezone:",row.zone);
   console.log("Worker timestamp difference ms:",
    row.decision_time.getTime()-Number(originalDecisionEpoch)
   );
  }
  console.log("WORKER UTC SESSION PASSED");
  console.log("EXISTING STARTUP OPTIONS PRESERVED");
 } finally {
  await Promise.all([utcPool.end(),utcClient.end()]);
 }


 // APPLICATION_UTC_ADAPTER_REGRESSION
 const {execFileSync:runUtcProbe}=await import("node:child_process");
 runUtcProbe(process.execPath,[
  "--require","tsx/cjs","-e",
  "\nconst assert = require(\"node:assert/strict\");\nconst url = new URL(process.env.DATABASE_URL);\nassert.ok(\n  [\"localhost\", \"127.0.0.1\", \"[::1]\"].includes(url.hostname),\n  \"Probe must use an isolated local test database\"\n);\nurl.searchParams.set(\"options\", \"-c TimeZone=Asia/Shanghai\");\nprocess.env.DATABASE_URL = url.toString();\nconst { prisma } = require(\"./lib/prisma.ts\");\nconst revisionId = process.argv[1];\nconst expectedEpoch = Number(process.argv[2]);\nasync function main() {\n  const readEpoch = async (db) => {\n    const rows = await db.$queryRaw`\n      SELECT\n        (extract(epoch FROM \"decidedAt\") * 1000)::bigint AS epoch\n      FROM quotation_customer_links\n      WHERE \"revisionId\"=${revisionId}::uuid\n    `;\n    assert.equal(rows.length, 1);\n    return Number(rows[0].epoch);\n  };\n  const sessions = await Promise.all(\n    Array.from({length:4}, () => prisma.$transaction(async tx => {\n      const rows = await tx.$queryRaw`\n        SELECT current_setting('TimeZone') AS zone\n      `;\n      return rows[0].zone;\n    }))\n  );\n  assert.ok(sessions.every(zone => zone === \"UTC\"));\n  const record = await prisma.quotationCustomerLink.findUniqueOrThrow({\n    where:{revisionId}\n  });\n  assert.equal(await readEpoch(prisma), expectedEpoch);\n  assert.equal(record.decidedAt.getTime(), expectedEpoch);\n  console.log(\"Application database sessions:\", sessions);\n  console.log(\"Application Prisma decision UTC:\", record.decidedAt.toISOString());\n  console.log(\"Database timestamp difference ms:\",\n    record.decidedAt.getTime() - expectedEpoch);\n  const rollback = new Error(\"Intentional UTC probe rollback\");\n  await assert.rejects(\n    prisma.$transaction(async tx => {\n      const target = new Date(expectedEpoch - 1000);\n      const saved = await tx.quotationCustomerLink.update({\n        where:{revisionId},\n        data:{decidedAt:target}\n      });\n      assert.equal(saved.decidedAt.getTime(), target.getTime());\n      assert.equal(await readEpoch(tx), target.getTime());\n      throw rollback;\n    }),\n    error => error === rollback\n  );\n  assert.equal(await readEpoch(prisma), expectedEpoch);\n  console.log(\"APPLICATION UTC READ WRITE PASSED\");\n  console.log(\"UTC PROBE ROLLBACK PASSED\");\n}\nmain().catch(error => {\n  console.error(error.name, error.message);\n  process.exitCode = 1;\n}).finally(() => prisma.$disconnect());\n",
  revision.id,String(originalDecisionEpoch)
 ],{cwd:process.cwd(),stdio:"inherit",timeout:30000});
 const originalDecisionTime=new Date(Number(originalDecisionEpoch));
 console.log(
  "Prisma decision UTC:",
  originalLink.decidedAt.toISOString()
 );
 console.log(
  "Database decision UTC:",
  originalDecisionTime.toISOString()
 );
 console.log(
  "Unpinned test fixture timestamp difference ms:",
  originalLink.decidedAt.getTime()-Number(originalDecisionEpoch)
 );
 const boundaryQuery={
  days:"custom",
  start:first.filters.start.toISOString().slice(0,10),
  end:new Date(boundaryEnd.getTime()-1).toISOString().slice(0,10),
  product:products[0].slug
 };
 const setDecisionTime=async(value)=>{
  const updated=await prisma.$executeRaw`
   UPDATE quotation_customer_links
   SET "decidedAt"=${value.toISOString()}::timestamptz
   WHERE "revisionId"=${revision.id}::uuid
  `;
  assert.equal(updated,1);
 };
 try {
  for(const [decisionTime,expected] of [
   [new Date(boundaryEnd.getTime()-1),1n],
   [new Date(boundaryEnd.getTime()),0n]
  ]){
   await setDecisionTime(decisionTime);
   const boundaryFirst=await getAttributionReport({
    ...boundaryQuery,model:"first",campaign:campaigns[0]
   });
   const boundaryLast=await getAttributionReport({
    ...boundaryQuery,model:"last",campaign:campaigns[1]
   });
   const boundaryFunnel=await getFunnelReport(boundaryQuery);
   assert.equal(boundaryFirst.rows.length,1);
   assert.equal(boundaryLast.rows.length,1);
   assert.equal(boundaryFirst.rows[0].accepted,expected);
   assert.equal(boundaryLast.rows[0].accepted,expected);
   assert.equal(
    boundaryFunnel.stages.find(([label])=>label==="Customer accepted")?.[1],
    expected
   );
  }
 } finally {
  await setDecisionTime(originalDecisionTime);
  assert.equal(
   await readDecisionEpoch(),
   originalDecisionEpoch,
   "Decision timestamp must be restored exactly"
  );
  const restoredFirst=await getAttributionReport({
   ...boundaryQuery,model:"first",campaign:campaigns[0]
  });
  const restoredLast=await getAttributionReport({
   ...boundaryQuery,model:"last",campaign:campaigns[1]
  });
  const restoredFunnel=await getFunnelReport(boundaryQuery);
  assert.equal(restoredFirst.rows[0].accepted,1n);
  assert.equal(restoredLast.rows[0].accepted,1n);
  assert.equal(
   restoredFunnel.stages.find(
    ([label])=>label==="Customer accepted"
   )?.[1],
   1n
  );
  console.log("EXACT TIMESTAMP RESTORE PASSED");
 }
 console.log("UTC DECISION BOUNDARY PASSED");
 const {GET:download}=require("../app/api/admin/analytics/traffic/conversions/export/route.ts");const url=`http://localhost/api/admin/analytics/traffic/conversions/export?report=attribution&format=csv&days=7&model=last&product=${products[0].slug}&campaign=${campaigns[1]}`;const csv=await download(new Request(url));assert.equal(csv.status,200);assert.ok((await csv.text()).includes(campaigns[1]));
 const ExcelJS=require("exceljs-community");
 for (const reportName of ["attribution","funnel"]) {
  const options=new URLSearchParams({report:reportName,days:"7",product:products[0].slug,...(reportName==="attribution"?{model:"last",campaign:campaigns[1]}:{})});
  const csvResponse=await download(new Request(`http://localhost/api/admin/analytics/traffic/conversions/export?${options}&format=csv`));
  const text=await csvResponse.text();assert.equal(csvResponse.status,200);
  const xlsxResponse=await download(new Request(`http://localhost/api/admin/analytics/traffic/conversions/export?${options}&format=xlsx`));assert.equal(xlsxResponse.status,200);
  const book=new ExcelJS.Workbook();await book.xlsx.load(await xlsxResponse.arrayBuffer());
  assert.equal(book.getWorksheet("Summary").getCell("B6").value,products[0].slug);
  const results=book.getWorksheet("Results");
  if(reportName==="attribution") {assert.equal(results.getCell("B2").value,campaigns[1]);for(const cell of ["C2","D2","E2","F2"])assert.equal(String(results.getCell(cell).value),"1",`Attribution export cell ${cell}`);assert.ok(text.includes(campaigns[1]));}
  else {assert.equal(results.getCell("A2").value,"Visits");assert.equal(String(results.getCell("B2").value),"1");assert.ok(text.includes('"Visits","1"'));}
 }
 const withdrawal=await traffic(new Request("http://localhost/api/traffic",{method:"POST",headers:{origin:"http://localhost","content-type":"application/json"},body:JSON.stringify({action:"withdraw",visitor})}));assert.equal(withdrawal.status,200);assert.equal((await getAttributionReport({days:"7",product:products[0].slug,model:"last"})).rows.length,0);assert.ok(await prisma.inquiry.findUnique({where:{id:inquiry.id}}));
});

test("attribution outbox recovers failed claims and respects withdrawal", async () => {
 const {POST:traffic}=require("../app/api/traffic/route.ts");const {Pool}=require("pg");const {processNext}=await import("../scripts/attribution-worker.mjs");
 // OUTBOX_NON_UTC_REGRESSION
 const nonUtcUrl=new URL(process.env.DATABASE_URL);
 nonUtcUrl.searchParams.set("options","-c TimeZone=Asia/Shanghai");
 const pool=new Pool({
  connectionString:nonUtcUrl.toString(),
  max:4
 });const visitor=require("../lib/traffic-token.ts").issueTrafficToken();const sessionId=randomUUID();
 const send=data=>traffic(new Request("http://localhost/api/traffic",{method:"POST",headers:{origin:"http://localhost","content-type":"application/json"},body:JSON.stringify(data)}));
 const create=async sid=>{const key=randomUUID();const response=await POST(new Request("http://localhost/api/inquiries",{method:"POST",headers:{"Idempotency-Key":key,"X-Traffic-Visitor":visitor,"X-Traffic-Session":sid},body:JSON.stringify({...buyer,company:`Outbox ${key}`,email:`${key}@example.invalid`})}));assert.equal(response.status,201);return prisma.inquiry.findUniqueOrThrow({where:{submissionKey:key}})};
 try {
  assert.equal((await send({action:"record",consent:true,visitor,id:randomUUID(),sessionId,kind:"page_view",path:"/products",device:"desktop"})).status,200);
  await prisma.$executeRaw`ALTER TABLE traffic_conversions ADD CONSTRAINT attribution_fixture_failure CHECK (false) NOT VALID`;
  let inquiry;
  try {
   inquiry=await create(sessionId);assert.equal(inquiry.attributionStatus,"PENDING");

   const timing=await pool.query(`
    SELECT
     current_setting('TimeZone') AS zone,
     pg_typeof(e."createdAt")::text AS event_type,
     pg_typeof(i."createdAt")::text AS inquiry_type,
     e."createdAt"<=i."createdAt" AS implicit_match,
     e."createdAt"<=(i."createdAt" AT TIME ZONE 'UTC') AS utc_match
    FROM traffic_events e
    JOIN inquiries i ON i.id=$1
    WHERE e."sessionId"=$2::uuid
      AND e.kind='page_view'
   `,[inquiry.id,sessionId]);
   assert.equal(timing.rows.length,1);
   const timestampCheck=timing.rows[0];
   console.log("OUTBOX TIMESTAMP DIAGNOSTIC:",timestampCheck);
   assert.equal(timestampCheck.zone,"Asia/Shanghai");
   assert.equal(timestampCheck.event_type,"timestamp with time zone");
   assert.equal(timestampCheck.inquiry_type,"timestamp without time zone");
   assert.equal(timestampCheck.utc_match,true);
   console.log("OUTBOX CROSS-TIMEZONE COMPARISON PASSED");

   await Promise.all([processNext(pool),processNext(pool),processNext(pool)]);
   const failed=await prisma.trafficAttributionJob.findUniqueOrThrow({where:{inquiryId:inquiry.id}});assert.equal(failed.status,"PENDING");assert.equal(failed.lastError,"processing-error");assert.equal(failed.attempts,1);
  } finally {await prisma.$executeRaw`ALTER TABLE traffic_conversions DROP CONSTRAINT attribution_fixture_failure`;}
  await prisma.trafficAttributionJob.update({where:{inquiryId:inquiry.id},data:{status:"PROCESSING",leaseUntil:new Date(0),leaseToken:randomUUID(),dueAt:new Date(0)}});
  await processNext(pool);const completed=await prisma.trafficAttributionJob.findUniqueOrThrow({where:{inquiryId:inquiry.id}});assert.equal(completed.status,"COMPLETED");assert.equal(await prisma.trafficConversion.count({where:{inquiryId:inquiry.id}}),1);
  const missing=await create(randomUUID());await prisma.trafficAttributionJob.update({where:{inquiryId:missing.id},data:{attempts:7,dueAt:new Date(0)}});await processNext(pool);
  assert.equal((await prisma.trafficAttributionJob.findUniqueOrThrow({where:{inquiryId:missing.id}})).status,"FAILED");
  const admin=await prisma.user.create({data:{id:randomUUID(),name:"Task admin",email:`task-${randomUUID()}@example.invalid`,role:"admin"}});
  const seller=await prisma.user.create({data:{id:randomUUID(),name:"Task sales",email:`task-${randomUUID()}@example.invalid`,role:"sales"}});
  const form=new FormData();form.set("id",missing.id);const {retryJob}=require("../app/admin/analytics/traffic/tasks/actions.ts");
  session={user:{id:seller.id,role:"sales"}};await assert.rejects(retryJob(form));assert.equal((await prisma.trafficAttributionJob.findUniqueOrThrow({where:{inquiryId:missing.id}})).status,"FAILED");
  session={user:{id:admin.id,role:"admin"}};await assert.rejects(retryJob(form),error=>error.digest?.includes("result=queued"));assert.equal((await prisma.trafficAttributionJob.findUniqueOrThrow({where:{inquiryId:missing.id}})).status,"PENDING");
  // A withdrawal racing a claimed or pending task must win without recreating a link.
  await prisma.trafficConversion.delete({where:{inquiryId:inquiry.id}});
  await prisma.trafficAttributionJob.update({where:{inquiryId:inquiry.id},data:{status:"PENDING",dueAt:new Date(0)}});
  const [,withdrawal]=await Promise.all([processNext(pool),send({action:"withdraw",visitor})]);assert.equal(withdrawal.status,200);
  assert.equal((await prisma.trafficAttributionJob.findUniqueOrThrow({where:{inquiryId:inquiry.id}})).status,"CANCELLED");
  await assert.rejects(retryJob(form),error=>error.digest?.includes("result=invalid"));
  await processNext(pool);assert.equal(await prisma.trafficConversion.count({where:{inquiryId:inquiry.id}}),0);assert.ok(await prisma.inquiry.findUnique({where:{id:inquiry.id}}));
 } finally {await pool.end();}
});

test("tracking outbox storage failure does not block RFQ", async () => {
 const {POST:traffic}=require("../app/api/traffic/route.ts");const visitor=require("../lib/traffic-token.ts").issueTrafficToken();const sessionId=randomUUID();
 const event={action:"record",consent:true,visitor,id:randomUUID(),sessionId,kind:"page_view",path:"/",device:"desktop"};
 assert.equal((await traffic(new Request("http://localhost/api/traffic",{method:"POST",headers:{origin:"http://localhost","content-type":"application/json"},body:JSON.stringify(event)}))).status,200);
 await prisma.$executeRaw`ALTER TABLE traffic_attribution_jobs ADD CONSTRAINT attribution_job_fixture_failure CHECK (false) NOT VALID`;
 await prisma.$executeRaw`ALTER TABLE traffic_conversions ADD CONSTRAINT attribution_link_fixture_failure CHECK (false) NOT VALID`;
 try {const key=randomUUID();const response=await POST(new Request("http://localhost/api/inquiries",{method:"POST",headers:{"Idempotency-Key":key,"X-Traffic-Visitor":visitor,"X-Traffic-Session":sessionId},body:JSON.stringify({...buyer,company:`Unavailable ${key}`,email:`${key}@example.invalid`})}));assert.equal(response.status,201);assert.equal((await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:key}})).attributionStatus,"UNAVAILABLE");}
 finally {await prisma.$executeRaw`ALTER TABLE traffic_conversions DROP CONSTRAINT attribution_link_fixture_failure`;await prisma.$executeRaw`ALTER TABLE traffic_attribution_jobs DROP CONSTRAINT attribution_job_fixture_failure`;}
});

test("scheduled traffic cleanup removes expired tracking without deleting inquiries", async () => {
 const hash=randomUUID().replaceAll("-","")+randomUUID().replaceAll("-","");const sessionId=randomUUID();
 const old=new Date(Date.now()-91*86400000), eventId=randomUUID();const key=randomUUID();
 assert.equal((await submit(key,{company:`Retention ${key}`,email:`ret-${key}@example.invalid`})).status,201);
 const inquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:key}});
 await prisma.trafficVisitor.create({data:{visitorHash:hash,updatedAt:old}});
 await prisma.trafficEvent.create({data:{id:eventId,visitorHash:hash,sessionId,kind:"page_view",path:"/",source:"",medium:"",campaign:"",device:"unknown",createdAt:old}});
 await prisma.trafficConversion.create({data:{inquiryId:inquiry.id,visitorHash:hash,sessionId,createdAt:old}});
 execFileSync(process.execPath,["scripts/traffic-cleanup.mjs"],{env:process.env,stdio:"pipe",timeout:30000});
 assert.equal(await prisma.trafficEvent.findUnique({where:{id:eventId}}),null);assert.equal(await prisma.trafficVisitor.findUnique({where:{visitorHash:hash}}),null);assert.equal(await prisma.trafficConversion.findUnique({where:{inquiryId:inquiry.id}}),null);assert.ok(await prisma.inquiry.findUnique({where:{id:inquiry.id}}));
});

test("resource publishing respects authorization, visibility and text escaping", async () => {
 const {saveResource}=require("../app/admin/marketing/content/actions.ts");
 const page=require("../app/(site)/resources/[slug]/page.tsx");
 const admin=await prisma.user.create({data:{id:randomUUID(),name:"Content admin",email:`content-${randomUUID()}@example.invalid`,role:"admin"}});
 const sales=await prisma.user.create({data:{id:randomUUID(),name:"Content sales",email:`content-${randomUUID()}@example.invalid`,role:"sales"}});
 const slug=`content-${randomUUID()}`;const form=new FormData();
 for(const [key,value] of Object.entries({slug,title:"Synthetic guide",kind:"GUIDE",summary:"Test summary",body:"<script>alert(1)</script>",author:"Test author",source:"",seoTitle:"Test guide",seoDescription:"Test description",status:"DRAFT",productId:"",keywordId:""}))form.set(key,value);
 session={user:{id:sales.id,role:"sales"}};await assert.rejects(saveResource(form));
 session={user:{id:admin.id,role:"admin"}};await assert.rejects(saveResource(form),e=>e.digest?.includes("result=saved"));
 const article=await prisma.resourceArticle.findUniqueOrThrow({where:{slug}});form.set("id",article.id);
 await assert.rejects(page.default({params:Promise.resolve({slug})}),e=>String(e.digest??"").includes("404"));
 form.set("status","PUBLISHED");await assert.rejects(saveResource(form),e=>e.digest?.includes("result=saved"));
 const html=renderToStaticMarkup(await page.default({params:Promise.resolve({slug})}));assert.ok(!html.includes("<script>alert(1)</script>"));assert.ok(html.includes("&lt;script&gt;"));
 form.set("status","WITHDRAWN");await assert.rejects(saveResource(form),e=>e.digest?.includes("result=saved"));
 await assert.rejects(page.default({params:Promise.resolve({slug})}),e=>String(e.digest??"").includes("404"));
});
test("release upgrade preserves a populated 31-migration database", async () => {
  const { Client } = await import("pg");
  const { cpSync } = await import("node:fs");
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(startupConfirmed && url.hostname === "127.0.0.1" && url.username === "fixture" && url.port !== "5432");
  await prisma.$executeRawUnsafe("CREATE DATABASE rc_upgrade");
  url.pathname = "/rc_upgrade";
  const db = new Client({connectionString:url.href});
  await db.connect();
  try {
    const migrations = path.join(cluster, "baseline");
    mkdirSync(migrations);
    const names = readdirSync("prisma/migrations").filter(n => /^\d/.test(n)).sort();
    for (const name of names.slice(0,31)) cpSync(path.join("prisma/migrations",name),path.join(migrations,name),{recursive:true});
    cpSync("prisma/migrations/migration_lock.toml",path.join(migrations,"migration_lock.toml"));
    const cfg = path.join(cluster,"baseline.config.mjs");
    writeFileSync(cfg,`export default {schema:${JSON.stringify(path.resolve("prisma/schema.prisma"))}, migrations:{path:${JSON.stringify(migrations)}}, datasource:{url:process.env.DATABASE_URL}}`);
    const migrate = args => execFileSync(process.execPath,[require.resolve("prisma/build/index.js"),"migrate","deploy",...args],{env:{...process.env,DATABASE_URL:url.href},stdio:"pipe",windowsHide:true});
    migrate(["--config",cfg]);
    const history = async () => (await db.query("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name")).rows.map(r=>r.migration_name);
    assert.deepEqual(await history(),names.slice(0,31));
    await db.query(`
      INSERT INTO "user"(id,name,email,"updatedAt") VALUES ('rc','RC','rc@example.invalid',now());
      INSERT INTO products(id,slug,"modelCode",name,category,"updatedAt") VALUES(gen_random_uuid(),'rc','RC','RC','RC',now());
      INSERT INTO companies(id,name,country,"updatedAt") VALUES(gen_random_uuid(),'RC','CN',now());
      INSERT INTO contacts(id,"companyId","fullName",email,"updatedAt") SELECT gen_random_uuid(),id,'RC','rc@example.invalid',now() FROM companies;
      INSERT INTO inquiries(id,"companyId","contactId",application,"updatedAt") SELECT gen_random_uuid(),"companyId",id,'RC',now() FROM contacts;
      INSERT INTO inquiry_items(id,"inquiryId","productId") SELECT gen_random_uuid(),i.id,p.id FROM inquiries i CROSS JOIN products p;
      INSERT INTO quotations(id,"inquiryId","quotationNumber","updatedAt") SELECT gen_random_uuid(),id,'RC',now() FROM inquiries;
      INSERT INTO quotation_revisions(id,"quotationId",version,snapshot,"reviewedById","createdAt") SELECT gen_random_uuid(),id,1,'{}','rc',now() FROM quotations;
      INSERT INTO sales_orders("quotationId",version,"purchaseReference") SELECT id,1,'RC' FROM quotations;
      INSERT INTO company_access_grants("userId","companyId",purpose) SELECT 'rc',id,'OPERATIONS' FROM companies;
      INSERT INTO admin_role_audits(id,"actorId","targetId","oldRole","newRole") VALUES(gen_random_uuid(),'rc','rc','user','admin');
    `);
    const tables = ["user","products","companies","contacts","inquiries","inquiry_items","quotations","quotation_revisions","sales_orders","company_access_grants","admin_role_audits"];
    const snapshot = async () => {
      const results = {};
      for (const name of tables) results[name]=(await db.query(`SELECT to_jsonb(t) AS data FROM "${name}" t`)).rows.map(r=>r.data);
      return results;
    };
    const before = await snapshot();
    migrate([]);
    assert.deepEqual(await history(), names);
    const after = await snapshot();
    assert.equal(after.companies[0].status,"ACTIVE");
    assert.equal(after.contacts[0].position,null);
    delete after.companies[0].status;
    delete after.contacts[0].position;
    assert.deepEqual(after,before);
  } finally { await db.end(); }
});

// Independent P25 showcase test. Default npm test also includes this test.
if (process.env.P25_TEST_PHASE !== "business") {
  test("P25 isolated populated catalog", async () => {
    const { verifyProductWorkflow } = await import("./product-browser.mjs");
    await verifyProductWorkflow(prisma, stop => { stopBrowserFixture = stop; }, { showcaseOnly: true });
  });
}
