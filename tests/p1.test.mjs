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
  for (const op of ["confirm","ship","deliver","cancel"]) assert.equal(await updateSalesOrder(id,op,"QA"),false);
  const audit=await prisma.quotationActivity.findMany({where:{quotationId:quote.id},orderBy:{createdAt:"asc"}});
  assert.deepEqual(audit.map(row=>[row.action,row.actorId]),[["ORDER_CONFIRMED",user.id],["ORDER_CANCELLED",user.id]]);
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
