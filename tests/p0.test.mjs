import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";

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
const product = { findMany: async () => [], findFirst: async () => fixture, count: async () => 0 };
const resourceArticle = { findMany: async () => [] };
substitute("../lib/prisma.ts", { prisma: { product, resourceArticle, $queryRaw: async () => [], $executeRaw: async () => 1, $transaction: callback => callback({ product,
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

test("Product suggestions remain public, bounded and validate input", async (t) => {
  const rows = Array.from({ length: 9 }, () => ({ id: crypto.randomUUID() }));
  const query = t.mock.method(product, "findMany", async () => rows);
  const response = await GET(new Request("http://localhost/api/products?q=robot"));
  const result = await response.json();
  assert.equal(result.count, 8);
  assert.equal(result.nextCursor, rows[7].id);
  const args = query.mock.calls[0].arguments[0];
  assert.equal(args.where.isPublished, true);
  assert.equal(args.where.isDemo, false);
  assert.equal(args.take, 9);
  assert.equal(args.where.OR[0].name.contains, "robot");
  assert.equal((await GET(new Request("http://localhost/api/products?q=" + "x".repeat(81)))).status, 400);
});

test("campaign URLs require a configured origin and reject private or external targets", () => {
  const { campaignLink } = require("../lib/campaign-links.ts");
  const { hasAdminPermission } = require("../lib/admin-permissions.ts");
  assert.equal(hasAdminPermission("admin", "marketing.manage"), true);
  for (const role of ["user", "sales", "sales_manager", "analyst", "finance"]) assert.equal(hasAdminPermission(role, "marketing.manage"), false);
  const params = { utm_source: "search", utm_medium: "cpc", utm_campaign: "robot arms" };
  assert.equal(campaignLink(null, "/products", params), "");
  assert.equal(campaignLink("https://example.invalid", "//evil.invalid", params), "");
  assert.equal(campaignLink("https://example.invalid", "/%61dmin/users", params), "");
  const url = new URL(campaignLink("https://example.invalid", "/products?category=robotic-arms", params));
  assert.equal(url.searchParams.get("utm_campaign"), "robot arms");
  assert.equal(url.searchParams.get("category"), "robotic-arms");
});

test("SEO configuration displays real product checks only to authorized admins", async (t) => {
  const counter = t.mock.method(product, "count", async () => 0);
  session = { user: { id: "test-admin", role: "admin" } };
  try {
    const SeoPage = require("../app/admin/marketing/seo/page.tsx").default;
    const element = SeoPage().props.children;
    const markup = renderToStaticMarkup(await element.type(element.props));
    assert.match(markup, /Published products/);
    assert.equal(counter.mock.callCount(), 3);
    for (const call of counter.mock.calls) { assert.equal(call.arguments[0].where.isPublished, true); assert.equal(call.arguments[0].where.isDemo, false); }
  } finally { session = null; }
});

test("product comparison rejects unpublished and mismatched products", async (t) => {
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const rows = ids.map((id, i) => ({ id, name: `Fixture ${i}`, slug: `fixture-${i}`, modelCode: `M${i}`, category: "robotic-arms", imageUrl: null, specifications: [{ label: "Payload", value: i + 1, unit: "kg" }], technicalAttributes: [], applications: [] }));
  const query = t.mock.method(product, "findMany", async () => rows);
  const ComparePage = require("../app/(site)/compare-products/page.tsx").default;
  const page = ComparePage({ searchParams: Promise.resolve({ product: ids }) });
  const child = page.props.children[2].props.children;
  const output = await child.type(child.props);
  const markup = renderToStaticMarkup(output);
  assert.match(markup, /Payload/);
  assert.match(markup, /1 kg/);
  assert.equal(query.mock.calls[0].arguments[0].where.isPublished, true);
  assert.equal(query.mock.calls[0].arguments[0].where.isDemo, false);
  rows[1].category = "machine-vision";
  const invalid = await child.type(child.props);
  assert.match(renderToStaticMarkup(invalid), /same category/);
});

test("rules-based product selection converts units and rejects missing or ambiguous values", () => {
  const { selectProduct, readProductMetric, metricForLabel } = require("../lib/product-selection.ts");
  const product = { id: crypto.randomUUID(), name: "Fixture", modelCode: "M", slug: "fixture", category: "robotic-arms", specifications: [{ label: "Payload", value: 22046.2262, unit: "g" }, { label: "Reach", value: 1.2, unit: "m" }, { label: "Repeatability", value: "0.01", unit: "mm" }], technicalAttributes: [], applications: ["Assembly"] };
  const criteria = { payloadKg: 20, reachMm: 1000, repeatabilityMm: 0.02, application: "assembly" };
  const result = selectProduct(product, criteria);
  assert.ok(result);
  assert.equal(result.reasons.length, 4);
  assert.equal(selectProduct(product, { ...criteria, reachMm: 1500 }), null);
  assert.equal(selectProduct({ ...product, applications: [] }, criteria), null);
  assert.equal(selectProduct({ ...product, specifications: product.specifications.slice(0, 2) }, criteria), null);
  assert.equal(selectProduct({ ...product, technicalAttributes: [{ label: "Payload", value: 2, unit: "kg" }] }, criteria), null);
  assert.equal(selectProduct({ ...product, specifications: [{ label: "Payload", value: 30 }] }, { payloadKg: 10 }), null);
  assert.equal(metricForLabel("Rated Payload"), "payloadKg");
  assert.equal(readProductMetric({ specifications: [{ label: "Reach", value: 1, unit: "m" }], technicalAttributes: [] }, "reachMm"), 1000);
});

test("quotation quantity bound matches RFQ and preserves exact large totals", () => {
  const { getQuotationReviewIssues } = require("../lib/quotation-review.ts");
  const { getSubtotal } = require("../lib/quotation-snapshot.ts");
  const line = { description: "Industrial robot", quantity: 1000000, unitPrice: "99999999.99" };
  const quote = { currency: "USD", incoterm: "FOB", deliveryPlace: "Port", leadTime: "8 weeks", paymentTerms: "Net 30", validUntil: new Date("2099-01-01"), lines: [line] };
  assert.ok(!getQuotationReviewIssues(quote).some(issue => issue.includes("quantity")));
  assert.ok(getQuotationReviewIssues({ ...quote, lines: [{ ...line, quantity: 1000001 }] }).some(issue => issue.includes("quantity")));
  assert.equal(getSubtotal({ ...quote, lines: [line] }), 9999999999000000n);
});

test("traffic date filters enforce UTC boundaries and retention range", () => {
  const {trafficFilters}=require("../lib/traffic-filters.ts");const now=new Date("2026-12-05T18:00:00Z");
  const days=trafficFilters({days:"7"},now);assert.equal(days.start.toISOString(),"2026-11-29T00:00:00.000Z");assert.equal(days.end.toISOString(),"2026-12-06T00:00:00.000Z");
  const custom=trafficFilters({days:"custom",start:"2026-12-01",end:"2026-12-05",interval:"week",campaign:"Robot Arms"},now);assert.equal(custom.interval,"week");assert.equal(custom.campaign,"Robot Arms");
  assert.equal(trafficFilters({days:"custom",start:"2026-01-01",end:"2026-12-05"},now),null);
  assert.equal(trafficFilters({days:"custom",start:"2026-12-06",end:"2026-12-07"},now),null);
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
    for (const path of ["../app/admin/orders/page.tsx","../app/admin/orders/[id]/page.tsx", "../app/admin/marketing/seo/page.tsx"]) {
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


test("product catalog loading fallback exposes a busy state without product data", async () => {
  const Page=require("../app/(site)/products/loading.tsx").default;
  const stream=await renderToReadableStream(createElement(Page));await stream.allReady;
  const html=await new Response(stream).text();assert.match(html,/aria-busy="true"/);assert.ok(!html.includes("fixture-robot"));
});


test("dynamic selection rejects unknown values and checks all typed conditions", () => {
  const {selectProduct}=require("../lib/product-selection.ts");
  const product={id:"x",name:"Fixture",modelCode:"M",slug:"fixture",category:"robotic-arms",specifications:[],technicalAttributes:[],applications:[],attributeValues:[{attributeId:"n",numberValue:{toString:()=>"25.4"},textValue:null,boolValue:null},{attributeId:"e",numberValue:null,textValue:"steel",boolValue:null},{attributeId:"b",numberValue:null,textValue:null,boolValue:true},{attributeId:"t",numberValue:null,textValue:"IP67",boolValue:null}]};
  const criteria={attributes:[{id:"n",kind:"NUMBER",min:25,max:26},{id:"e",kind:"ENUM",value:"steel"},{id:"b",kind:"BOOLEAN",value:"true"},{id:"t",kind:"TEXT",value:"ip67"}]};
  assert.ok(selectProduct(product,criteria));
  assert.equal(selectProduct({...product,attributeValues:product.attributeValues.slice(1)},criteria),null);
  assert.equal(selectProduct(product,{attributes:[{id:"n",kind:"NUMBER",min:26}]}),null);
  assert.equal(selectProduct(product,{attributes:[{id:"b",kind:"BOOLEAN",value:"false"}]}),null);
});
