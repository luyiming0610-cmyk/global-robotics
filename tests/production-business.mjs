// Candidate-image business acceptance. Invoked only by compose-rc.py with an
// isolated Docker project, disposable database and trusted HTTPS origin.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const schedulerStatusSelector = page => page.getByRole("combobox", { name: "Status", exact: true });
function chromiumPath() {
  const executablePath = [process.env.CHROMIUM_PATH, chromium.executablePath(),
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => p && existsSync(p));
  assert.ok(executablePath, "Chromium unavailable");
  return executablePath;
}
// Runs independently of Compose and cannot touch a database. The nested label
// matches the actual P22.4 JSX. getByLabel(exact) includes option text in this
// structure; the combobox's accessible name correctly remains Status.
if (process.argv.includes("--scheduler-selector-check")) {
  const checkBrowser = await chromium.launch({ executablePath: chromiumPath(), headless: true });
  try {
    const checkPage = await checkBrowser.newPage();
    await checkPage.setContent('<form><label>Task<select name="job"><option value="">All tasks</option><option value="system.monitor">Operational monitoring</option></select></label><label>Status<select name="status"><option value="">All statuses</option><option value="RUNNING">RUNNING</option><option value="SUCCEEDED">SUCCEEDED</option><option value="FAILED">FAILED</option><option value="TIMED_OUT">TIMED_OUT</option></select></label><button type="submit">Apply filters</button></form>');
    assert.equal(await schedulerStatusSelector(checkPage).count(), 1, "history status combobox must be unique");
    await schedulerStatusSelector(checkPage).selectOption("SUCCEEDED");
    assert.equal(await checkPage.locator('select[name="status"]').inputValue(), "SUCCEEDED");
    assert.equal(await checkPage.getByRole("button", {name:"Apply filters",exact:true}).count(),1);
    console.log("P22.6 CHROMIUM SCHEDULER FILTER SELECTOR REGRESSION PASS");
  } finally { await checkBrowser.close(); }
  process.exit(0);
}

const stages = ["login", "rfq", "quotation", "feedback", "order"];
const target = process.env.GR_TEST_STAGE || "order";
const expectedDecision = process.env.GR_TEST_BUYER_DECISION || "ACCEPTED";
assert.ok(["ACCEPTED", "DECLINED"].includes(expectedDecision));
assert.ok(expectedDecision === "ACCEPTED" || target === "feedback");
assert.ok(stages.includes(target), "unknown production stage");
const origin = process.env.GR_TEST_ORIGIN;
const compose = JSON.parse(process.env.GR_TEST_COMPOSE_COMMAND || "null");
const password = process.env.GR_TEST_PASSWORD;
assert.ok(origin?.startsWith("https://localhost:") && Array.isArray(compose) && password, "isolated environment required");
const projectIndex = compose.indexOf("-p");
assert.ok(
  compose[0] === "compose" &&
  projectIndex >= 0 &&
  /^grrc[a-f0-9]{10}$/.test(compose[projectIndex + 1] || ""),
  "disposable Compose project required"
);
const prefix = "p17" + randomBytes(6).toString("hex");
let stage = "setup";
let step = "fixture";
let lastHttpStatus = null;
let actionStatuses = [];
let browser;
const results = [];
const fixtureSource = readFileSync(new URL("./production-fixture.mjs", import.meta.url), "utf8");
function fixture(action) {
  const output = execFileSync("docker", [...compose, "exec", "-T",
    "-e", "GR_FIXTURE_ACTION", "-e", "GR_TEST_PREFIX", "-e", "GR_TEST_KEY",
    "-e", "GR_TEST_PASSWORD", "web", "node", "--import", "tsx", "--input-type=module", "-"], {
    input: fixtureSource, encoding: "utf8", windowsHide: true, timeout: 60000,
    env: { ...process.env, GR_FIXTURE_ACTION: action, GR_TEST_PREFIX: prefix, GR_TEST_KEY: process.env.GR_TEST_KEY || "" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  return JSON.parse(output.trim().split(/\r?\n/).at(-1));
}
async function login(context, email) {
  const response = await context.request.post("/api/auth/sign-in/email", {
    headers: { origin }, data: { email, password },
  });
  lastHttpStatus = response.status();
  step += "/login-http";
  assert.equal(response.status(), 200, "login HTTP status");
  const cookie = response.headersArray().filter(h => h.name.toLowerCase() === "set-cookie");
  assert.ok(cookie.some(h => /secure/i.test(h.value) && /httponly/i.test(h.value)), "secure session cookie");
  const session = await context.request.get("/api/auth/get-session");
  lastHttpStatus = session.status();
  step += "/session-http";
  assert.equal(session.status(), 200, "session HTTP status");
  step += "/session-identity";
  assert.equal((await session.json()).user?.email, email, "session identity");
}
function record(name, value) { results.push({ stage: name, ...value }); console.log(JSON.stringify(results.at(-1))); }
try {
  const health = await fetch(origin + "/api/health"); // Node trusts the supplied isolated Caddy CA.
  assert.equal(health.status, 200, "trusted HTTPS health");
  const seed = fixture("setup");
  browser = await chromium.launch({ executablePath: chromiumPath(), headless: true });
  // Caddy CA was verified above with Node TLS. This separate browser context
  // uses the disposable Caddy certificate for UI operations only.
  const staff = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: true, acceptDownloads: true });
  const reviewer = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: true });
  const buyer = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: true, acceptDownloads: true });
  const limited = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: true });
  for (const context of [staff, reviewer, buyer, limited]) {
    await context.addInitScript(() => localStorage.setItem("gr-locale", "en"));
  }

  workflow: {
  stage = "login";
  step = "login-page";
  const loginPage = await staff.newPage();
  await loginPage.goto("/admin/login");
  await loginPage.getByRole("heading", { name: "Admin Sign In" }).waitFor();
  step = "admin-api-session";
  await login(staff, "rc@example.invalid");
  step = "admin-dashboard";
  await loginPage.goto("/admin");
  await loginPage.getByRole("heading", { name: "Operations Dashboard", exact: true }).waitFor();
  assert.equal(new URL(loginPage.url()).pathname, "/admin");
  await loginPage.reload();
  await loginPage.getByRole("heading", { name: "Operations Dashboard", exact: true }).waitFor();
  step = "reviewer-session";
  await login(reviewer, seed.reviewerEmail);
  step = "limited-session";
  await login(limited, seed.limitedEmail);
  step = "limited-permission";
  const restrictedPath = "/admin/system/users";
  // Confirm that the fixture really represents a sales user.
  const limitedSession = await limited.request.get(
    "/api/auth/get-session"
  );
  assert.equal(limitedSession.status(), 200);
  const limitedIdentity = await limitedSession.json();
  assert.equal(
    limitedIdentity.user?.email,
    seed.limitedEmail
  );
  assert.equal(
    limitedIdentity.user?.role,
    "sales"
  );
  console.log("RESTRICTED ROLE VERIFIED: sales");
  // Positive control: an administrator must actually
  // be able to read the protected user management page.
  const controlPage = await staff.newPage();
  await controlPage.goto(restrictedPath);
  await controlPage.getByRole("heading", {
    name: "Users & Roles",
    exact: true
  }).waitFor();
  await controlPage.getByText(
    seed.reviewerEmail,
    { exact: true }
  ).waitFor();
  console.log("ADMIN USER MANAGEMENT ACCESS PASSED");
  await controlPage.close();
  // Check the raw HTTP response for unauthorized data.
  const direct = await limited.request.get(
    restrictedPath,
    { maxRedirects: 0 }
  );
  const directBody = await direct.text();
  const privateDataVisible =
    directBody.includes("rc@example.invalid") ||
    directBody.includes(seed.reviewerEmail);
  console.log(JSON.stringify({
    check: "restricted-http-response",
    status: direct.status(),
    privateDataVisible
  }));
  assert.ok(
    [200, 301, 302, 303, 307, 308, 403].includes(
      direct.status()
    ),
    "unexpected authorization response"
  );
  assert.equal(
    privateDataVisible,
    false,
    "restricted response exposes private user data"
  );
  // Next.js may perform redirects after streaming
  // the initial page response. Wait for the final URL.
  const limitedPage = await limited.newPage();
  await limitedPage.goto(restrictedPath);
  try {
    await limitedPage.waitForURL(
      url => url.origin === origin && url.pathname === "/",
      { timeout: 15000 }
    );
  } finally {
    console.log(JSON.stringify({
      check: "restricted-browser-navigation",
      finalPath: new URL(limitedPage.url()).pathname
    }));
  }
  const restrictedHeading = await limitedPage.getByRole(
    "heading",
    { name: "Users & Roles", exact: true }
  ).count();
  assert.equal(restrictedHeading, 0);
  assert.equal(
    new URL(limitedPage.url()).pathname,
    "/"
  );
  console.log("RESTRICTED USER ACCESS DENIED PASSED");
  record(stage, {
    passed: true,
    loginStatus: 200,
    session: true,
    secureCookie: true,
    title: "Operations Dashboard",
    restrictedRole: "sales",
    restrictedAccessDenied: true,
    privateDataExposed: false
  });
  stage = "scheduler-admin";
  lastHttpStatus = null;
  const schedulerPage = await staff.newPage();
  // Name each UI operation, never print a full DOM, cookie or URL query.
  async function schedulerStep(name, operation) {
    step = name;
    console.log("SCHEDULER BROWSER STEP:", name);
    try {
      await operation();
    } catch (error) {
      const pathname = new URL(schedulerPage.url()).pathname;
      const safePath = /^\/admin\/system\/(?:status|jobs(?:\/(?:system\.(?:monitor|cleanup|backup)|runs))?)$/.test(pathname) || pathname === "/" || pathname === "/admin/login" ? pathname : "other";
      console.error(JSON.stringify({check:"scheduler-browser",step:name,path:safePath,dataUnavailable:await schedulerPage.getByText("Scheduler data is unavailable.",{exact:false}).count().catch(()=>0)>0,errorType:error?.name||"Error"}));
      throw error;
    }
  }
  async function schedulerHeading(page, title) {
    await page.getByRole("heading", {name:title,exact:true}).waitFor();
    assert.equal(await page.getByText("Scheduler data is unavailable.",{exact:false}).count(),0,"Scheduler data unavailable");
  }
  await schedulerStep("system-status-entry", async () => {
    const response = await schedulerPage.goto("/admin/system/status");
    lastHttpStatus = response?.status() ?? null;
    assert.equal(lastHttpStatus,200,"system status HTTP response");
    await schedulerPage.getByRole("link", {name:"Scheduler management",exact:true}).click();
    await schedulerPage.waitForURL(url=>url.origin===origin&&url.pathname==="/admin/system/jobs");
  });
  await schedulerStep("scheduler-overview-data", async () => {
    await schedulerHeading(schedulerPage,"Scheduler");
    await schedulerHeading(schedulerPage,"Scheduled tasks");
    await schedulerPage.getByRole("img", {name:"Execution status counts by UTC day, last seven calendar days",exact:true}).waitFor();
    await schedulerHeading(schedulerPage,"Worker instances");
    for (const name of ["Operational monitoring","Traffic retention","Database backup"]) {
      await schedulerPage.getByRole("link",{name,exact:true}).first().waitFor();
    }
  });
  await schedulerStep("scheduler-monitor-detail", async () => {
    await schedulerPage.getByRole("link", {name:"Operational monitoring",exact:true}).first().click();
    await schedulerPage.waitForURL(url=>url.pathname==="/admin/system/jobs/system.monitor");
    await schedulerHeading(schedulerPage,"Task configuration");
    await schedulerHeading(schedulerPage,"Scheduling controls");
    await schedulerPage.getByRole("link", {name:"View all runs",exact:true}).click();
    await schedulerPage.waitForURL(url=>url.pathname==="/admin/system/jobs/runs"&&url.searchParams.get("job")==="system.monitor");
  });
  await schedulerStep("scheduler-history-status-filter", async () => {
    await schedulerHeading(schedulerPage,"Run history");
    await schedulerStatusSelector(schedulerPage).selectOption("SUCCEEDED");
    assert.equal(await schedulerStatusSelector(schedulerPage).inputValue(),"SUCCEEDED");
    await schedulerPage.getByRole("button", {name:"Apply filters",exact:true}).click();
    await schedulerPage.waitForURL(url=>url.pathname==="/admin/system/jobs/runs"&&url.searchParams.get("job")==="system.monitor"&&url.searchParams.get("status")==="SUCCEEDED");
    await schedulerHeading(schedulerPage,"Run history");
    // Confirm real matching data was rendered, not merely a heading or URL.
    const matching = schedulerPage.getByRole("row").filter({has:schedulerPage.getByRole("link",{name:"Operational monitoring",exact:true})});
    await matching.first().waitFor();
    const statuses = await matching.locator("td:nth-child(2)").allTextContents();
    assert.ok(statuses.length>0&&statuses.every(status=>status.trim()==="SUCCEEDED"),"Filtered history contains an unexpected run status");
    assert.equal(await schedulerStatusSelector(schedulerPage).inputValue(),"SUCCEEDED");
  });
  await schedulerStep("scheduler-mobile-history", async () => {
    await schedulerPage.setViewportSize({width:390,height:844});
    await schedulerHeading(schedulerPage,"Run history");
    await schedulerStatusSelector(schedulerPage).waitFor();
    assert.equal(await schedulerStatusSelector(schedulerPage).inputValue(),"SUCCEEDED");
  });
  await schedulerPage.close();
  for (const route of ["/admin/system/jobs","/admin/system/jobs/system.monitor","/admin/system/jobs/runs"]) {
    step = "scheduler-restricted:" + route;
    console.log("SCHEDULER BROWSER STEP:",step);
    const denied = await limited.newPage();
    try {
      const direct = await limited.request.get(route,{maxRedirects:0});
      assert.ok([200,301,302,303,307,308,403].includes(direct.status()));
      const body = await direct.text();
      assert.ok(!body.includes("Scheduled tasks")&&!body.includes("Scheduling controls")&&!body.includes("Execution status counts by UTC day"),"Restricted scheduler response exposes management data");
      await denied.goto(route);
      await denied.waitForURL(url=>url.origin===origin&&url.pathname==="/",{timeout:15000});
      assert.equal(await denied.getByRole("heading",{name:"Scheduling controls",exact:true}).count(),0);
      assert.equal(await denied.getByRole("heading",{name:"Scheduled tasks",exact:true}).count(),0);
    } finally { await denied.close(); }
  }
  record(stage,{passed:true,historyFiltered:true,mobileViewport:true,restrictedAccessDenied:true});
  console.log("P22.4 SCHEDULER ADMIN NAVIGATION + FILTERS + MOBILE VIEWPORT + RESTRICTED ACCESS PASS");
  if (target === "login") break workflow;

  stage = "rfq";
  step = "product-and-inquiry";
  lastHttpStatus = null;
  const page = await buyer.newPage();
  await page.goto(`/products/${seed.slug}`);
  await page.getByRole("link", { name: "Request a Quote →", exact: true }).click();
  for (const [field, value] of Object.entries({ company: "P17 synthetic buyer", contact: "P17 contact",
    country: "DE", email: `${prefix}-buyer@example.invalid`, quantity: "3", application: "Synthetic production acceptance" })) {
    await page.locator(field === "application" ? "#application" : `[name="${field}"]`).fill(value);
  }
  const posted = page.waitForRequest(r => r.url().endsWith("/api/inquiries") && r.method() === "POST");
  await page.getByRole("button", { name: /Submit Inquiry/ }).click();
  const submitted = await posted;
  assert.match(submitted.headers()["idempotency-key"], /^[0-9a-f-]{36}$/i);
  // Browser-generated key is the database lookup key. Reuse it for assertions.
  process.env.GR_TEST_KEY = submitted.headers()["idempotency-key"];
  await page.getByText("Inquiry received", { exact: true }).waitFor();
  const inquiry = fixture("inspect");
  assert.equal(inquiry.itemCount, 1);
  assert.equal(inquiry.model, seed.model);
  record(stage, { passed: true, inquiryId: inquiry.inquiryId, itemCount: inquiry.itemCount });
  if (target === stage) break workflow;


  async function runStep(name, operation) {
    step = name;
    console.log("STEP:", name);
    return await operation();
  }
  async function submit(page, button) {
    const pathname = new URL(page.url()).pathname;
    lastHttpStatus = null;
    const [response] = await Promise.all([
      page.waitForResponse(response =>
        response.request().method() === "POST" &&
        new URL(response.url()).origin === origin &&
        new URL(response.url()).pathname === pathname
      ),
      button.click()
    ]);
    lastHttpStatus = response.status();
    console.log(JSON.stringify({
      step,
      httpStatus: lastHttpStatus
    }));
    assert.ok(
      lastHttpStatus >= 200 && lastHttpStatus < 400,
      "business submission HTTP failure"
    );
  }
  const base = `/admin/inquiries/${inquiry.inquiryId}`;
  const admin = await staff.newPage();
  // ========================================
  // QUOTATION DRAFT
  // ========================================
  stage = "quotation";
  lastHttpStatus = null;
  await runStep("open-quotation-editor", async () => {
    await admin.goto(`${base}/quote`);
    await admin.locator("#quote-currency").waitFor();
  });
  await runStep("quotation-currency", async () => {
    await admin.locator("#quote-currency").selectOption("USD");
  });
  await runStep("quotation-incoterm", async () => {
    await admin.locator("#quote-incoterm").selectOption("FOB");
  });
  await runStep("quotation-validity", async () => {
    const validUntil = new Date(
      Date.now() + 30 * 86400000
    ).toISOString().slice(0, 10);
    await admin.locator("#quote-expiry").fill(validUntil);
  });
  await runStep("quotation-delivery-place", async () => {
    await admin.locator("#quote-place").fill("Hamburg terminal");
  });
  await runStep("quotation-lead-time", async () => {
    await admin.locator('[name="leadTime"]').fill("30 calendar days");
  });
  await runStep("quotation-payment-terms", async () => {
    await admin.locator('[name="paymentTerms"]').fill(
      "Payment within 30 days"
    );
  });
  await runStep("quotation-description", async () => {
    await admin.locator('[id^="description-"]').first().fill(
      "P17 synthetic industrial robot"
    );
  });
  await runStep("quotation-quantity", async () => {
    await admin.locator('[id^="quantity-"]').first().fill("3");
  });
  await runStep("quotation-unit-price", async () => {
    await admin.locator('[id^="price-"]').first().fill("19.95");
  });
  await runStep("quotation-form-values", async () => {
    const lines = JSON.parse(
      await admin.locator('input[name="lines"]').inputValue()
    );
    assert.equal(lines.length, 1);
    assert.equal(Number(lines[0].quantity), 3);
    assert.equal(Number(lines[0].unitPrice), 19.95);
  });
  await runStep("save-quotation-draft", async () => {
    await submit(
      admin,
      admin.getByRole("button", {
        name: "Save Draft",
        exact: true
      })
    );
  });
  await runStep("verify-draft-saved", async () => {
    await admin.getByRole("status").filter({
      hasText: "Draft saved."
    }).waitFor();
    const draft = fixture("inspect");
    assert.equal(draft.quoteStatus, "DRAFT");
    console.log("DRAFT DATABASE VERIFIED");
  });
  await runStep("verify-review-requirements", async () => {
    assert.equal(
      await admin.getByText(
        "Draft saved, but not ready for review:",
        { exact: true }
      ).count(),
      0,
      "quotation review requirements incomplete"
    );
  });
  // ========================================
  // QUOTATION REVIEW AND VERSION
  // ========================================
  await runStep("open-quotation-review", async () => {
    await admin.goto(`${base}/quote/review`);
  });
  await runStep("mark-quotation-ready", async () => {
    await submit(
      admin,
      admin.getByRole("button", {
        name: "Mark as Ready",
        exact: true
      })
    );
  });
  await runStep("verify-reviewed-version", async () => {
    await admin.waitForURL(url =>
      url.pathname === `${base}/quote/review` &&
      url.searchParams.get("notice") === "ready"
    );
    const ready = fixture("inspect");
    assert.equal(ready.version, 1);
    assert.ok(ready.revisionId);
    console.log("QUOTATION VERSION VERIFIED:", ready.version);
  });
  // ========================================
  // REQUEST APPROVAL
  // ========================================
  await runStep("open-approval-request", async () => {
    await admin.goto(`${base}/quote/approval`);
  });
  await runStep("approval-request-acknowledgement", async () => {
    await admin.locator(
      'input[name="internalOnly"]'
    ).check();
  });
  await runStep("approval-request-submit", async () => {
    const requestForm = admin.locator("form").filter({
      has: admin.locator('input[name="internalOnly"]')
    });
    await submit(
      admin,
      requestForm.locator('button[type="submit"]')
    );
  });
  await runStep("verify-pending-approval", async () => {
    await admin.waitForURL(url =>
      url.pathname === `${base}/quote/approval` &&
      url.searchParams.has("notice")
    );
    const pending = fixture("inspect");
    assert.equal(pending.approval, "PENDING");
    console.log("PENDING APPROVAL VERIFIED");
  });
  // ========================================
  // INDEPENDENT APPROVER
  // ========================================
  const reviewerPage = await reviewer.newPage();
  await runStep("open-independent-reviewer-page", async () => {
    await reviewerPage.goto(`${base}/quote/approval`);
  });
  await runStep("reviewer-version-acknowledgement", async () => {
    await reviewerPage.locator(
      'input[name="checkedVersion"]'
    ).check();
  });
  await runStep("reviewer-scope-acknowledgement", async () => {
    await reviewerPage.locator(
      'input[name="checkedScope"]'
    ).check();
  });
  await runStep("reviewer-decision-notes", async () => {
    await reviewerPage.locator("#decision-note").fill(
      "Independent synthetic review complete"
    );
  });
  await runStep("reviewer-approve-internally", async () => {
    await submit(
      reviewerPage,
      reviewerPage.getByRole("button", {
        name: "Approve Internally",
        exact: true
      })
    );
  });
  const approved = await runStep(
    "verify-internal-approval",
    async () => {
      await reviewerPage.waitForURL(url =>
        url.pathname === `${base}/quote/approval` &&
        url.searchParams.has("notice")
      );
      const state = fixture("inspect");
      assert.equal(state.approval, "INTERNAL_APPROVED");
      assert.equal(state.version, 1);
      return state;
    }
  );
  record(stage, {
    passed: true,
    revisionId: approved.revisionId,
    approval: approved.approval
  });
  if (target === stage) break workflow;
  // ========================================
  // CUSTOMER DELIVERY
  // ========================================
  stage = "feedback";
  lastHttpStatus = null;
  await runStep("open-approved-customer-link", async () => {
    await admin.goto(`${base}/quote/approval`);
  });
  const article = admin.locator("article").filter({
    has: admin.getByRole("button", {
      name: "Generate new customer link",
      exact: true
    })
  }).first();
  await runStep("generate-customer-link", async () => {
    await submit(
      admin,
      article.getByRole("button", {
        name: "Generate new customer link",
        exact: true
      })
    );
  });
  const customerUrl = await runStep(
    "verify-customer-link",
    async () => {
      const input = article.getByLabel("Customer quotation link");
      await input.waitFor();
      const value = await input.inputValue();
      const url = new URL(value);
      assert.equal(url.origin, origin);
      assert.equal(url.pathname, "/quotation");
      assert.ok(url.hash.length > 1);
      return value;
    }
  );
  await runStep("attest-independent-buyer-verification", async () => {
    await article.getByRole("checkbox").check();
  });
  await runStep("issue-confirmation-code", async () => {
    await submit(
      admin,
      article.getByRole("button", {
        name: "Issue separate confirmation code",
        exact: true
      })
    );
  });
  const code = await runStep(
    "verify-confirmation-code",
    async () => {
      const input = article.getByLabel("Buyer confirmation code");
      await input.waitFor();
      const value = await input.inputValue();
      assert.match(value, /^[a-f0-9]{32}$/);
      return value;
    }
  );
  await runStep("open-customer-quotation", async () => {
    await page.goto(customerUrl);
    await page.getByText(
      "Total USD 59.85",
      { exact: true }
    ).waitFor();
  });
  await runStep("download-customer-pdf", async () => {
    const [pdf, response] = await Promise.all([
      page.waitForEvent("download"),
      page.waitForResponse(response =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/quotation/pdf"
      ),
      page.getByRole("button", {
        name: "Download PDF",
        exact: true
      }).click()
    ]);
    lastHttpStatus = response.status();
    assert.equal(lastHttpStatus, 200);
    const pdfPath = await pdf.path();
    assert.ok(pdfPath);
    assert.ok(pdf.suggestedFilename().endsWith(".pdf"));
    assert.equal(
      readFileSync(pdfPath).subarray(0, 5).toString(),
      "%PDF-"
    );
    console.log("CUSTOMER PDF VERIFIED");
  });
  // ========================================
  // CUSTOMER ACCEPTANCE
  // ========================================
  actionStatuses = [];
  page.on("response", response => {
    if (
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/quotation"
    ) {
      actionStatuses.push(response.status());
    }
  });
  const decisionButton = expectedDecision === "ACCEPTED"
    ? "Accept Quote"
    : "Decline Quote";
  const declineReason = "P17 synthetic decline";
  let staleBuyer;
  if (expectedDecision === "DECLINED") {
    await runStep("prepare-stale-buyer-page", async () => {
      staleBuyer = await buyer.newPage();
      await staleBuyer.goto(customerUrl);
      await staleBuyer.getByRole("button", {
        name: "Decline Quote",
        exact: true
      }).waitFor();
    });
  }
  await runStep("choose-buyer-feedback", async () => {
    await page.getByRole("button", {
      name: decisionButton,
      exact: true
    }).click();
    if (expectedDecision === "DECLINED") {
      await page.getByLabel("Reason (optional)").fill(declineReason);
    }
  });
  await runStep("enter-buyer-confirmation-code", async () => {
    await page.getByLabel("Confirmation code").fill(code);
  });
  await runStep("submit-buyer-feedback", async () => {
    await submit(
      page,
      page.getByRole("button", {
        name: "Confirm feedback",
        exact: true
      })
    );
  });
  const decided = await runStep(
    "verify-buyer-decision",
    async () => {
      const result = page.getByRole("status").filter({
        hasText: /Feedback: (ACCEPTED|DECLINED)|Unable to record feedback|Confirmation failed/
      });
      await result.waitFor();
      assert.ok(
        (await result.innerText()).includes("Feedback: " + expectedDecision)
      );
      const state = fixture("inspect");
      assert.equal(state.decision, expectedDecision);
      if (expectedDecision === "DECLINED") {
        assert.equal(state.reason, declineReason);
        assert.ok(state.decidedAt);
        assert.equal(state.orderStatus, null);
      }
      assert.equal(state.confirmationConsumed, true);
      assert.equal(state.deliveryRecorded, true);
      assert.ok(actionStatuses.includes(200));
      assert.ok(!actionStatuses.some(status => status >= 500));
      return state;
    }
  );
  let replayProtected = null;
  if (expectedDecision === "DECLINED") {
    await runStep("replay-consumed-confirmation-code", async () => {
      await staleBuyer.getByRole("button", {
        name: "Decline Quote",
        exact: true
      }).click();
      await staleBuyer.getByLabel("Confirmation code").fill(code);
      await staleBuyer.getByLabel("Reason (optional)").fill(
        "P17 replay must not overwrite original reason"
      );
      await submit(
        staleBuyer,
        staleBuyer.getByRole("button", {
          name: "Confirm feedback",
          exact: true
        })
      );
    });
    await runStep("verify-replay-protection", async () => {
      await staleBuyer.getByRole("status").filter({
        hasText: "Feedback: DECLINED"
      }).waitFor();
      const state = fixture("inspect");
      assert.equal(state.decision, "DECLINED");
      assert.equal(state.reason, decided.reason);
      assert.equal(state.decidedAt, decided.decidedAt);
      assert.equal(state.confirmationConsumed, true);
      assert.equal(state.orderStatus, null);
      replayProtected = true;
      console.log("REPLAY PROTECTION VERIFIED");
    });
    await staleBuyer.close();
  }
  record(stage, {
    passed: true,
    actionStatuses,
    decision: decided.decision,
    pdf: true,
    replayProtected
  });
  if (target === stage) break workflow;
  // ========================================
  // ORDER CONFIRMATION
  // ========================================
  stage = "order";
  lastHttpStatus = null;
  await runStep("open-order-workspace", async () => {
    await admin.goto(base);
  });
  await runStep("enter-customer-purchase-reference", async () => {
    await admin.getByLabel("Customer PO number").fill("P17-PO");
  });
  await runStep("confirm-sales-order", async () => {
    await submit(
      admin,
      admin.getByRole("button", {
        name: "Confirm order",
        exact: true
      })
    );
  });
  await runStep("verify-confirmed-order", async () => {
    await admin.getByLabel("Shipment reference").waitFor();
    const state = fixture("inspect");
    assert.equal(state.orderStatus, "CONFIRMED");
    console.log("ORDER CONFIRMED VERIFIED");
  });
  // ========================================
  // SHIPMENT
  // ========================================
  await runStep("enter-shipment-reference", async () => {
    await admin.getByLabel("Shipment reference").fill("P17-SHIP");
  });
  await runStep("mark-order-shipped", async () => {
    await submit(
      admin,
      admin.getByRole("button", {
        name: "Mark shipped",
        exact: true
      })
    );
  });
  await runStep("verify-shipped-order", async () => {
    await admin.getByRole("button", {
      name: "Mark delivered",
      exact: true
    }).waitFor();
    const state = fixture("inspect");
    assert.equal(state.orderStatus, "SHIPPED");
    assert.equal(state.shipmentReference, "P17-SHIP");
    console.log("ORDER SHIPPED VERIFIED");
  });
  // ========================================
  // DELIVERY
  // ========================================
  await runStep("mark-order-delivered", async () => {
    await submit(
      admin,
      admin.getByRole("button", {
        name: "Mark delivered",
        exact: true
      })
    );
  });
  const delivered = await runStep(
    "verify-final-delivered-order",
    async () => {
      await admin.getByRole("button", {
        name: "Mark delivered",
        exact: true
      }).waitFor({ state: "hidden" });
      const state = fixture("inspect");
      assert.equal(state.orderStatus, "DELIVERED");
      assert.equal(state.shipmentReference, "P17-SHIP");
      assert.equal(state.decision, "ACCEPTED");
      assert.equal(state.approval, "INTERNAL_APPROVED");
      return state;
    }
  );
  record(stage, {
    passed: true,
    orderId: delivered.orderId,
    status: delivered.orderStatus
  });
  }
} catch (error) {
  // Do not print Playwright locator snapshots: customer URL fragments and codes
  // can occur in them. The stage, error class and prior safe assertions suffice.
  let databaseState = null;
  if (process.env.GR_TEST_KEY && ["quotation", "feedback", "order"].includes(stage)) {
    try {
      const saved = fixture("inspect");
      databaseState = {
        quoteStatus: saved.quoteStatus,
        version: saved.version,
        approval: saved.approval,
        decision: saved.decision,
        confirmationConsumed: saved.confirmationConsumed,
        deliveryRecorded: saved.deliveryRecorded,
        orderStatus: saved.orderStatus
      };
    } catch {
      databaseState = "unavailable";
    }
  }
  console.error(JSON.stringify({
    failedStage: stage,
    failedStep: step,
    httpStatus: lastHttpStatus,
    errorType: error?.name || "Error",
    actionStatuses,
    databaseState,
    completed: results
  }));
  process.exitCode = 1;
} finally {
  await browser?.close();
}
