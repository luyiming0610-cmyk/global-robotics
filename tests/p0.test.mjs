import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";

// Install doubles before loading any application module in this test worker.
const require = createRequire(import.meta.url);
function substitute(name, exports) {
  const id = require.resolve(name);
  const replacement = new Module(id);
  replacement.exports = exports;
  replacement.loaded = true;
  require.cache[id] = replacement;
}

process.env.NODE_ENV = "test";
process.env.BETTER_AUTH_URL = "http://localhost";
process.env.BETTER_AUTH_SECRET ??= crypto.randomUUID();
const fixture = {
  id: "product-fixture", name: "Fixture Robot", modelCode: "P0",
  slug: "fixture-robot", category: "robotics", media: [],
  isPublished: true, isDemo: false,
};
const product = { findMany: async () => [], findFirst: async () => fixture };
substitute("../lib/prisma.ts", { prisma: { product, $executeRaw: async () => 1, $transaction: callback => callback({ product,
  $queryRaw: async () => { const row = await product.findFirst(); return row ? [row] : []; },
  $executeRaw: async () => 1, inquiry: { findUnique: async () => null },
}) } });
let session;
substitute("../lib/auth.ts", { auth: { api: { getSession: async () => session } } });
substitute("next/headers", { headers: async () => new Headers() });
substitute("next/server", { ...require("next/server"), connection: async () => {} });
substitute("next/navigation", {
  ...require("next/navigation"), useSearchParams: () => new URLSearchParams(),
});

const pages = [
  ["", "Industrial Robotics"], ["about", "About Global Robotics"], ["contact", "Contact"],
  ["industries", "Industry Applications"], ["solutions", "Automation Solutions"],
  ["products", "Product Catalog"], ["products/[slug]", fixture.name],
  ["showcase", "Automation Concepts"], ["rfq", "Request a Quote"],
];

test("privacy contact is shown only for valid configured email", async () => {
  const Page = require("../app/(site)/privacy/page.tsx").default;
  const previous = process.env.PRIVACY_CONTACT_EMAIL;
  try {
    for (const [email, visible] of [["privacy@example.invalid", true], ["bad address", false], ["", false], ["x@example.invalid\nInjected", false], ["<x>@example.invalid", false]]) {
      process.env.PRIVACY_CONTACT_EMAIL = email;
      const stream = await renderToReadableStream(createElement(Page));
      await stream.allReady;
      const html = await new Response(stream).text();
      assert.equal(html.includes("mailto:"), visible);
      if (visible) assert.ok(html.includes("mailto:privacy@example.invalid"));
    }
    delete process.env.PRIVACY_CONTACT_EMAIL;
    const stream = await renderToReadableStream(createElement(Page));
    await stream.allReady;
    assert.ok(!(await new Response(stream).text()).includes("mailto:"));
  } finally {
    if (previous === undefined) delete process.env.PRIVACY_CONTACT_EMAIL;
    else process.env.PRIVACY_CONTACT_EMAIL = previous;
  }
});
for (const [route, heading] of pages) {
  test(`public page /${route} renders its heading`, async () => {
    const Page = require(`../app/(site)/${route}/page.tsx`).default;
    const stream = await renderToReadableStream(createElement(Page, {
      searchParams: Promise.resolve({}), params: Promise.resolve({ slug: fixture.slug }),
    }));
    await stream.allReady;
    const html = await new Response(stream).text();
    assert.ok(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1].includes(heading));
  });
}

const { GET } = require("../app/api/products/route.ts");
test("Product API returns the public projection and disables caching", async (t) => {
  const row = { id: fixture.id, name: fixture.name };
  const query = t.mock.method(product, "findMany", async () => [row]);
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const [args] = query.mock.calls[0].arguments;
  assert.deepEqual(args.where, { isPublished: true, isDemo: false });
  assert.deepEqual(args.select, { id: true, name: true, modelCode: true, slug: true,
    category: true, shortDescription: true, featured: true });
  assert.deepEqual(await response.json(), { success: true, count: 1, products: [row] });
});

test("Product API bounds each page and resumes at the last displayed product", async (t) => {
  const rows = Array.from({ length: 201 }, () => ({ id: crypto.randomUUID() }));
  const query = t.mock.method(product, "findMany", async () => rows);
  const first = await (await GET()).json();
  assert.equal(first.count, 200);
  assert.equal(first.nextCursor, rows[199].id);
  await GET(new Request("http://localhost/api/products?cursor=" + first.nextCursor));
  const args = query.mock.calls[1].arguments[0];
  assert.deepEqual(args.cursor, { id: rows[199].id });
  assert.equal(args.skip, 1);
  assert.equal(args.take, 201);
});

test("Product API returns 503 when catalog storage is unavailable", async (t) => {
  t.mock.method(product, "findMany", async () => { throw new Error("fixture failure"); });
  t.mock.method(console, "error", () => {});
  const response = await GET();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).success, false);
});

const { POST } = require("../app/api/inquiries/route.ts");
const rfq = { company: "Fixture", contact: "Fixture", country: "CN", email: "a@example.invalid",
  application: "Test application", product: "Not sure yet", quantity: 1 };
for (const [name, body, status] of [
  ["malformed JSON", "{", 400], ["array", "[]", 400], ["required fields", "{}", 400],
  ["oversized UTF-8 body", "测".repeat(5400), 413],
  ["invalid email", JSON.stringify({ ...rfq, email: "invalid" }), 400],
  ["fractional quantity", JSON.stringify({ ...rfq, quantity: 1.5 }), 400],
  ["unpublished product", JSON.stringify({ ...rfq, product: "unavailable" }), 400],
]) {
  test(`RFQ rejects ${name}`, async (t) => {
    const lookup = t.mock.method(product, "findFirst", async () => null);
    const response = await POST(new Request("http://localhost/api/inquiries", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body }));
    assert.equal(response.status, status);
    assert.equal((await response.json()).success, false);
    assert.equal(lookup.mock.callCount(), name === "unpublished product" ? 1 : 0);
  });
}

const { requireAdmin } = require("../lib/require-admin.ts");
test("valid RFQs require a UUIDv4 key and production submission stays disabled", async () => {
  function request(key) {
    return new Request("http://localhost/api/inquiries", { method: "POST",
      headers: key ? { "Idempotency-Key": key } : {}, body: JSON.stringify(rfq) });
  }
  for (const key of [null, "invalid"]) assert.equal((await POST(request(key))).status, 400);
  process.env.NODE_ENV = "production";
  try {
    assert.equal((await POST(request(crypto.randomUUID()))).status, 503);
  } finally {
    process.env.NODE_ENV = "test";
  }
});
for (const [name, user, destination, status] of [
  ["guest", null, "/admin/login", 401], ["member", { role: "user" }, "/", 403],
  ["banned admin", { role: "admin", banned: true }, "/admin/login", 401],
]) {
  test(`admin pages and media mutations deny ${name}`, async () => {
    session = user && { user };
    await assert.rejects(requireAdmin(), error =>
      error.digest === `NEXT_REDIRECT;replace;${destination};307;`);
    for (const path of ["../app/admin/orders/page.tsx","../app/admin/orders/[id]/page.tsx"]) {
      const child = require(path).default({params:Promise.resolve({id:"1"}),searchParams:Promise.resolve({})}).props.children;
      await assert.rejects(child.type(child.props),error => error.digest === `NEXT_REDIRECT;replace;${destination};307;`);
    }
    const exportReport = require("../app/api/admin/analytics/export/route.ts").GET;
    await assert.rejects(exportReport(new Request("http://localhost/api/admin/analytics/export?format=xlsx")), error =>
      error.digest === `NEXT_REDIRECT;replace;${destination};307;`);
    for (const route of ["product-images", "product-media"]) {
      const handlers = require(`../app/api/admin/${route}/route.ts`);
      for (const [method, handler] of Object.entries(handlers)) {
        const response = await handler(new Request(`http://localhost/api/admin/${route}`, {
          method, headers: { origin: "http://localhost" },
        }));
        assert.equal(response.status, status, `${method} ${route}`);
      }
    }
  });
}
test("admin guard accepts the administrator role", async () => {
  session = { user: { role: "user, admin" } };
  assert.equal(await requireAdmin(), session);
});

test("SEO omits unconfigured public URLs and escapes structured data", () => {
  const previous = process.env.PUBLIC_SITE_ORIGIN;
  try {
    delete process.env.PUBLIC_SITE_ORIGIN;
    const { publicMetadata, structuredData } = require("../lib/site-seo.ts");
    const meta = publicMetadata("/products","Products","Catalog");
    assert.equal(meta.alternates,undefined);
    assert.equal(meta.robots.index,false);
    assert.equal(require("../app/robots.ts").default().rules.disallow,"/");
    assert.ok(!structuredData({name:"</script>"}).__html.includes("<"));
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_SITE_ORIGIN;
    else process.env.PUBLIC_SITE_ORIGIN = previous;
  }
});
