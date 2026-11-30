import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { hashPassword } from "better-auth/crypto";
import sharp from "sharp";
import ExcelJS from "exceljs-community";

// Run the real Next app with its own source copy, caches, media, auth secret and database.
export async function verifyProductWorkflow(prisma, registerCleanup) {
  const root = process.cwd();
  mkdirSync(path.join(root, ".next"), { recursive: true });
  const dir = mkdtempSync(path.join(root, ".next", "p2-browser-"));
  let server, browser, browserServer;
  function stop() {
    const chrome = browserServer?.process();
    if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/PID", String(chrome.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      } else chrome.kill("SIGTERM");
    }
    if (server && server.exitCode === null && server.signalCode === null) {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      } else process.kill(-server.pid, "SIGTERM");
    }
    server = undefined;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  registerCleanup(stop);
  try {
    for (const entry of ["app", "components", "config", "lib", "types", "data", "generated",
      "tsconfig.json", "package.json", "package-lock.json"]) {
      cpSync(path.join(root, entry), path.join(dir, entry), { recursive: true });
    }
    const config = readFileSync("next.config.ts", "utf8").replace("turbopack: {",
      `turbopack: { root: ${JSON.stringify(root)},`);
    writeFileSync(path.join(dir, "next.config.ts"), config);
    mkdirSync(path.join(dir, "public/product-images"), { recursive: true });
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#102a43" } })
      .png().toFile(path.join(dir, "public/product-images/qa-fixture.png"));
    const socket = createServer();
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    const base = `http://127.0.0.1:${port}`;
    const password = randomUUID();
    const user = await prisma.user.create({ data: { id: randomUUID(), name: "QA", email: "admin@example.invalid",
      role: "admin", emailVerified: true } });
    await prisma.account.create({ data: { id: randomUUID(), userId: user.id, accountId: user.id,
      providerId: "credential", password: await hashPassword(password) } });
    server = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "dev",
      "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: dir, windowsHide: true, detached: process.platform !== "win32", stdio: "ignore",
      env: { ...process.env, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1",
        PUBLIC_SITE_ORIGIN: base.replace("http:", "https:"), BETTER_AUTH_SECRET: randomUUID() + randomUUID(), BETTER_AUTH_URL: base },
    });
    const deadline = Date.now() + 60000;
    while (true) {
      const response = await fetch(base + "/api/products").catch(() => null);
      if (response) { assert.equal(response.status, 200, "isolated Next server startup"); break; }
      assert.ok(server.exitCode === null && Date.now() < deadline, "Next server must start");
      await delay(250);
    }
    const executablePath = [process.env.CHROMIUM_PATH, chromium.executablePath(),
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(p => p && existsSync(p));
    assert.ok(executablePath, "Install Chromium or set CHROMIUM_PATH");
    browserServer = await chromium.launchServer({ executablePath, headless: true,
      env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir } });
    browser = await chromium.connect(browserServer.wsEndpoint());
    const staff = await browser.newContext({ baseURL: base });
    const buyer = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 } });
    const login = await staff.request.post("/api/auth/sign-in/email", {
      headers: { origin: base }, data: { email: user.email, password },
    });
    assert.equal(login.status(), 200, "administrator sign-in");
    const deniedRoleEndpoint = await staff.request.post("/api/auth/admin/set-role", { headers: { origin: base }, data: { userId: user.id, role: "admin" } });
    assert.equal(deniedRoleEndpoint.status(), 404);
    const admin = await staff.newPage();
    const page = await buyer.newPage();
    await admin.setViewportSize({ width: 1440, height: 900 });
    await admin.goto("/admin");
    await admin.getByRole("button", { name: "Collapse sidebar" }).click();
    await admin.waitForFunction(() => Math.abs(document.querySelector("aside").getBoundingClientRect().width - 64) < 1);
    await admin.getByRole("button", { name: "Products", exact: true }).click();
    assert.ok(await admin.getByRole("navigation", { name: "Admin navigation" }).getByRole("link", { name: "Products", exact: true }).isVisible());
    await admin.reload();
    await admin.waitForFunction(() => Math.abs(document.querySelector("aside").getBoundingClientRect().width - 64) < 1);
    await admin.getByRole("button", { name: "Expand sidebar" }).click();
    await admin.waitForFunction(() => Math.abs(document.querySelector("aside").getBoundingClientRect().width - 240) < 1);
    await admin.setViewportSize({ width: 390, height: 900 });
    await admin.getByRole("button", { name: "Open navigation", exact: true }).click();
    assert.ok(await admin.getByRole("navigation", { name: "Admin navigation" }).last().getByRole("button", { name: "System" }).isVisible());
    await admin.getByRole("button", { name: "Close navigation", exact: true }).last().click();
    const productUser = await prisma.user.create({ data: { id: randomUUID(), name: "QA Product", email: "product-role@example.invalid", role: "product_manager", emailVerified: true } });
    await prisma.account.create({ data: { id: randomUUID(), userId: productUser.id, accountId: productUser.id, providerId: "credential", password: await hashPassword(password) } });
    const productStaff = await browser.newContext({ baseURL: base });
    assert.equal((await productStaff.request.post("/api/auth/sign-in/email", { headers: { origin: base }, data: { email: productUser.email, password } })).status(), 200);
    const productPage = await productStaff.newPage();
    await productPage.goto("/admin");
    await productPage.waitForURL("**/admin/products");
    assert.equal(await productPage.getByRole("navigation", { name: "Admin navigation" }).getByText("System", { exact: true }).count(), 0);
    await productPage.goto("/admin/system/users");
    await productPage.waitForURL(base + "/");
    assert.equal(await productPage.getByRole("heading", { name: "Users & Roles" }).count(), 0);
    const forbiddenExport = await productStaff.request.get("/api/admin/analytics/export?format=csv", { maxRedirects: 0 });
    assert.equal(forbiddenExport.status(), 307);
    await productStaff.close();
    await admin.goto("/admin/analytics");
    await admin.getByRole("heading", { name: "Analytics", exact: true }).waitFor();
    for (const [width, columns] of [[390, 1], [768, 2], [1440, 4]]) {
      await admin.setViewportSize({ width, height: 900 });
      assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "analytics overflow " + width);
      const cards = admin.locator("section").filter({ has: admin.getByRole("heading", { name: /^(RFQs Received|Quotations Created|Pending Approvals|Orders Confirmed|RFQ-to-Order Conversion|Published Products|Active Markets|Order Value)$/ }) });
      await cards.nth(7).waitFor({ state: "visible" });
      const positions = await cards.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().y));
      assert.equal(positions.length, 8);
      assert.ok(positions[columns] > positions[0], "analytics KPI columns " + width);
    }
    await admin.getByLabel("Period").selectOption("7");
    await admin.getByRole("button", { name: "Apply" }).click();
    await admin.waitForURL(/days=7/);
    await admin.getByRole("link", { name: "Reset" }).click();
    await admin.waitForURL("**/admin/analytics");
    await admin.getByRole("link", { name: "14 Days", exact: true }).click();
    await admin.waitForURL(/horizon=14/);
    assert.equal(await admin.getByRole("heading", { name: "RFQ Forecast" }).count(), 1);
    assert.equal(await admin.getByRole("heading", { name: "Order Forecast" }).count(), 1);
    const report = await staff.request.get("/api/admin/analytics/export?format=xlsx&days=7");
    assert.equal(report.status(), 200);
    assert.match(report.headers()["content-type"], /spreadsheetml/);
    const reportBody = await report.body();
    assert.equal(reportBody.subarray(0, 2).toString(), "PK");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(reportBody);
    assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ["Overview", "Trends", "Funnel", "Markets", "Products", "Orders", "Forecast"]);
    const csvReport = await staff.request.get("/api/admin/analytics/export?format=csv&days=7");
    assert.equal(csvReport.status(), 200);
    assert.ok((await csvReport.text()).includes("Overview"));
    const oversizedReport = await staff.request.get("/api/admin/analytics/export?format=xlsx&days=custom&start=2020-01-01&end=2022-01-01");
    assert.equal(oversizedReport.status(), 400);
    const deniedReport = await buyer.request.get("/api/admin/analytics/export?format=xlsx", { maxRedirects: 0 });
    assert.equal(deniedReport.status(), 307);
    await admin.goto("/admin/analytics");
    const origin = base.replace("http:","https:");
    const sitemap = async () => (await buyer.request.get("/sitemap.xml")).text();
    assert.equal((await buyer.request.get("/api/health")).status(),200);
    const robotRules = await (await buyer.request.get("/robots.txt")).text();
    assert.ok(robotRules.includes("Disallow: /admin") && robotRules.includes(origin+"/sitemap.xml"));
    async function responsive(tab, label) {
      for (const width of [390,768,1440]) {
        await tab.setViewportSize({width,height:900});
        assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth),label+" width "+width);
      }
    }
    let idleChatRequests = 0;
    page.on("request", req => { if (req.url().endsWith("/api/assistant/chat")) idleChatRequests++; });
    for (const route of ["/","/solutions","/industries","/about","/contact","/products","/rfq"]) {
      await page.goto(route);
      await page.locator("main h1").first().waitFor();
      await responsive(page,route);
      if (route !== "/rfq") assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"),origin+route);
    }
    assert.equal(idleChatRequests,0);
    await page.setViewportSize({width:390,height:844});
    await page.getByLabel("Open navigation menu").click();
    await page.getByRole("navigation",{name:"Mobile navigation"}).getByRole("link",{name:"Products",exact:true}).click();
    await page.waitForURL("**/products");
    assert.equal(await page.locator("header details[open]").count(),0);
    for (const route of ["/admin","/admin/products","/admin/customers","/admin/inquiries","/admin/work-queue","/admin/analytics","/admin/orders","/admin/system/users"]) {
      const res = await admin.goto(route);
      assert.match(res.headers()["x-robots-tag"],/noindex/);
      await admin.locator("main h1").first().waitFor();
      await responsive(admin,route);
      if (route === "/admin") {
        const cards = admin.getByRole("navigation", { name: "Admin modules" }).getByRole("link");
        for (const [width, columns] of [[390, 1], [768, 2], [1440, 3]]) {
          await admin.setViewportSize({ width, height: 900 });
          const boxes = await cards.evaluateAll(links => links.map(link => {
            return { x: link.offsetLeft, y: link.offsetTop, width: link.offsetWidth, height: link.offsetHeight };
          }));
          assert.equal(boxes.length, 6);
          assert.equal(new Set(boxes.map(box => box.x)).size, columns);
          assert.equal(new Set(boxes.map(box => box.y)).size, 6 / columns, `workspace positions ${JSON.stringify(boxes)}`);
          assert.ok(boxes.every(box => Math.abs(box.width - boxes[0].width) <= 1 && box.height === boxes[0].height));
        }
      }
    }
    const slug = "qa-browser-fixture";
    const name = "QA workflow fixture";
    const model = "QA-BROWSER";
    await admin.goto("/admin/products");
    await admin.getByText("Add a Product", { exact: true }).click();
    const form = admin.locator("form").filter({ has: admin.locator("#create-product-image") });
    for (const [field, value] of Object.entries({ name, modelCode: model, slug, shortDescription: "QA fixture",
      description: "Synthetic description used only in this isolated workflow.",
      specifications: "Fixture field | QA value", applications: "QA application", highlights: "QA highlight",
      imageUrl: "/product-images/qa-fixture.png" })) await form.locator(`[name="${field}"]`).fill(value);
    await form.locator("select[name=category]").selectOption("robotic-arms");
    await form.getByRole("button", { name: /Save Product as Draft/ }).click();
    await admin.waitForURL(/result=created/);
    const draft = await prisma.product.findUniqueOrThrow({ where: { slug } });
    const attachment = Buffer.from("%PDF-1.4\n% QA attachment fixture\n%%EOF\n");
    const imagePath = "/product-images/qa-fixture.png";
    assert.equal((await buyer.request.get(imagePath)).status(),404);
    assert.equal((await staff.request.get(imagePath)).status(),200);
    const invalidPdf = await staff.request.post("/api/admin/product-media",{headers:{origin:base},multipart:{
      productId:draft.id,kind:"DATASHEET",file:{name:"fixture.pdf",mimeType:"application/pdf",buffer:Buffer.from("invalid")}
    }});
    assert.equal(invalidPdf.status(),415);
    const upload = await staff.request.post("/api/admin/product-media", { headers: { origin: base },
      multipart: { productId: draft.id, kind: "DATASHEET",
        file: { name: "qa-fixture.pdf", mimeType: "application/pdf", buffer: attachment } } });
    assert.equal(upload.status(), 201, upload.ok() ? "PDF upload" : (await upload.json()).error);
    const download = `/api/products/${slug}/datasheets/${(await upload.json()).media.id}`;
    assert.equal((await buyer.request.get(download)).status(), 404);
    const catalog = async () => (await (await buyer.request.get("/api/products")).json()).products;
    assert.ok(!(await catalog()).some(p => p.id === draft.id || p.modelCode === "DEMO"));
    await page.goto("/products/" + slug);
    assert.equal(await page.getByRole("heading", { name, exact: true }).count(), 0);
    const row = admin.locator("#product-records details").filter({ has: admin.locator(`input[value="${draft.id}"]`) }).first();
    async function openRow() {
      if (!(await row.getAttribute("open") === "")) await row.locator(":scope > summary").click();
    }
    await openRow();
    await row.locator('summary').filter({ hasText: /Edit Product/i }).first().click();
    const edit = row.locator('form:has([name=specifications])');
    await edit.locator('[name=shortDescription]').fill("Updated QA summary");
    await edit.locator('button[type=submit]').click();
    await admin.waitForURL(/result=updated/);
    await openRow();
    await row.getByText(/Review and Publish/).click();
    await row.locator("[name=verified]").check();
    await row.locator("form:has([name=verified]) button[type=submit]").click();
    await admin.waitForURL(/result=published/);
    assert.ok((await catalog()).some(p => p.id === draft.id));
    const publicImage = await buyer.request.get(imagePath);
    assert.equal(publicImage.status(),200);
    assert.match(publicImage.headers()["cache-control"],/no-store/);
    const pdf = await buyer.request.get(download);
    assert.equal(pdf.status(), 200);
    assert.deepEqual(await pdf.body(), attachment);
    const invalidId = await buyer.request.post("/api/inquiries", {
      headers: { "Idempotency-Key": randomUUID() }, data: { productId: randomUUID(), product: model,
        application: "Synthetic requirement", country: "DE", contact: "QA", company: "QA", email: "qa@example.invalid", quantity: 1 },
    });
    assert.equal(invalidId.status(), 400);
    await page.goto("/products");
    const link = page.locator(`a[href="/products/${slug}"]`).first();
    assert.equal(await page.locator('a[href="/products/demo"], a[href="/products/qa-incomplete"]').count(), 0);
    await link.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "mobile catalog");
    await link.click();
    await page.waitForURL("**/products/" + slug);
    assert.ok((await sitemap()).includes(origin+"/products/"+slug));
    await page.waitForFunction(name=>document.title.includes(name),name);
    const data = await page.locator('main script[type="application/ld+json"]').evaluate(el => JSON.parse(el.textContent));
    assert.equal(data.model,model);
    assert.equal(data.offers,undefined);
    await responsive(page,"public product");
    await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
    const image = page.getByAltText(name + " - main product view");
    await image.waitFor();
    assert.ok(await image.evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
    await page.getByRole("button", { name: "Enlarge product image" }).click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "product detail width " + width);
      assert.ok(await image.evaluate(img => getComputedStyle(img).objectFit === "contain"));
    }
    await page.locator(`a[href*="productId=${draft.id}"]`).click();
    await page.waitForFunction(id => document.querySelector("#product")?.value === id, draft.id);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "mobile RFQ");
    for (const [field, value] of Object.entries({ company: "QA buyer", contact: "QA contact", country: "DE",
      email: "buyer@example.invalid", quantity: "3", application: "Browser workflow acceptance" })) {
      await page.locator(`[name="${field}"]`).fill(value);
    }
    const sent = page.waitForRequest(r => r.url().endsWith("/api/inquiries") && r.method() === "POST");
    await page.getByRole("button", { name: /Submit Inquiry/ }).click();
    const request = await sent;
    await page.getByText("Inquiry received", { exact: true }).waitFor();
    const key = request.headers()["idempotency-key"];
    const payload = request.postDataJSON();
    assert.equal(payload.productId, draft.id);
    const inquiry = await prisma.inquiry.findUniqueOrThrow({ where: { submissionKey: key }, include: { items: true } });
    assert.deepEqual(inquiry.items.map(i => [i.productId, i.modelSnapshot, i.productNameSnapshot, i.quantity]),
      [[draft.id, model, name, 3]]);
    await openRow();
    await row.getByRole("button", { name: "Unpublish Product" }).click();
    await admin.waitForURL(/result=unpublished/);
    assert.ok(!(await sitemap()).includes("/products/"+slug));
    assert.ok(!(await catalog()).some(p => p.id === draft.id));
    assert.equal((await buyer.request.get(download)).status(), 404);
    assert.equal((await buyer.request.get(imagePath)).status(),404);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(() => document.querySelector("#product")?.value === "");
    for (const [token, status] of [[key, 200], [randomUUID(), 400]]) {
      const result = await buyer.request.post("/api/inquiries", { headers: { "Idempotency-Key": token }, data: payload });
      assert.equal(result.status(), status);
    }
    assert.equal(await prisma.inquiryItem.count({ where: { productId: draft.id } }), 1);
    await page.goto("/products/" + slug);
    assert.equal(await page.getByRole("heading", { name, exact: true }).count(), 0);
    await admin.goto("/admin/inquiries/" + inquiry.id);
    await admin.getByText(model, { exact: true }).waitFor();
    await admin.getByText(name, { exact: true }).waitFor();
    await responsive(admin,"inquiry detail");
    assert.equal((await buyer.request.post("/api/quotation/pdf")).status(),404);
    const quote = await prisma.quotation.create({data:{quotationNumber:"QA-BROWSER-Q", inquiryId:inquiry.id}});
    const snapshot = {quotationNumber:quote.quotationNumber, companyName:"QA buyer", contactName:"QA contact",
      companyCountry:"DE", currency:"USD", validUntil:"2099-11-30", paymentTerms:"QA terms",
      lines:[{modelCode:model,description:name,quantity:3,unitPrice:"19.95"}]};
    for (const [version,decision] of [[1,"DECLINED"],[2,"ACCEPTED"]]) {
      const revision = await prisma.quotationRevision.create({data:{quotationId:quote.id,version,snapshot,reviewedById:user.id}});
      await prisma.quotationApproval.create({data:{revisionId:revision.id,requestedById:user.id,status:"INTERNAL_APPROVED"}});
      await admin.goto("/admin/inquiries/" + inquiry.id + "/quote/approval");
      await responsive(admin,"quotation approval");
      const article = admin.locator("article").filter({has:admin.getByRole("button",{name:"Generate new customer link"})}).first();
      await article.getByText("Generate new customer link").click();
      const url = await article.getByLabel("Customer quotation link").inputValue();
      await article.getByRole("checkbox").check();
      await article.getByText("Issue separate confirmation code").click();
      const code = await article.getByLabel("Buyer confirmation code").inputValue();
      await page.goto(url);
      await page.getByText("Total USD 59.85",{exact:true}).waitFor();
      for (const width of [390,768,1440]) {
        await page.setViewportSize({width,height:900});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "quotation width " + width);
      }
      if (version === 1) {
        const received = page.waitForEvent("download");
        await page.getByRole("button",{name:"Download PDF"}).click();
        const file = path.join(dir,"approved-quote.pdf");
        await (await received).saveAs(file);
        const pdfText = execFileSync("python",["-c","from pypdf import PdfReader; import sys; print(' '.join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))",file],{encoding:"utf8"});
        for (const expected of ["QA-BROWSER-Q","19.95","59.85","QA terms"]) assert.ok(pdfText.includes(expected),"PDF field " + expected);
      }
      await page.getByRole("button",{name:decision === "DECLINED" ? "Decline Quote" : "Accept Quote"}).click();
      await page.getByLabel("Confirmation code").fill(code);
      if (decision === "DECLINED") await page.getByLabel("Reason (optional)").fill("Delivery window");
      await page.getByRole("button",{name:"Confirm feedback"}).click();
      await page.getByRole("status").filter({hasText:"Feedback: " + decision}).waitFor();
      await admin.goto("/admin/inquiries/" + inquiry.id);
      await admin.getByRole("heading",{name:"Quotation delivery"}).waitFor();
      await admin.locator("article p").filter({hasText:decision}).first().waitFor();
      if (decision === "ACCEPTED") {
        await admin.getByLabel("Customer PO number").fill("QA-PO-17");
        await admin.getByRole("button",{name:"Confirm order",exact:true}).click();
        await admin.getByLabel("Shipment reference").waitFor();
        const confirmed = await prisma.salesOrder.findUniqueOrThrow({where:{quotationId:quote.id}});
        // Add newer list fixtures so that the accepted order appears on the second page.
        for (let i=0; i<10; i++) {
          const rfq = await prisma.inquiry.create({data:{companyId:inquiry.companyId,contactId:inquiry.contactId,application:"QA pagination"}});
          const fixture = await prisma.quotation.create({data:{inquiryId:rfq.id,quotationNumber:"QA-PAGE-"+i}});
          await prisma.quotationRevision.create({data:{quotationId:fixture.id,version:1,reviewedById:user.id,
            snapshot:{...snapshot,quotationNumber:fixture.quotationNumber,companyName:"QA list fixture"}}});
          await prisma.salesOrder.create({data:{quotationId:fixture.id,version:1,purchaseReference:"QA-PO-PAGE-"+i}});
        }
        await prisma.quotation.update({where:{id:quote.id},data:{currency:"EUR"}});
        const guest = await buyer.newPage();
        for (const url of ["/admin/orders","/admin/orders/"+confirmed.id]) {
          await guest.goto(url);
          await guest.waitForURL("**/admin/login");
        }
        await guest.close();
        await admin.goto("/admin");
        await admin.locator('a[href="/admin/orders"]').click();
        await admin.getByRole("link",{name:"Next",exact:true}).click();
        await admin.getByText("Page 2 of 2").waitFor();
        const orderLink=admin.getByRole("link",{name:"SO-"+confirmed.id,exact:true});
        await orderLink.waitFor();
        await admin.getByLabel("Search",{exact:true}).fill("qa-po-17");
        await admin.getByLabel("Status",{exact:true}).selectOption("DELIVERED");
        await admin.getByRole("button",{name:"Search orders"}).click();
        await admin.getByText("No matching orders.").waitFor();
        await admin.getByLabel("Status",{exact:true}).selectOption("CONFIRMED");
        await admin.getByRole("button",{name:"Search orders"}).click();
        await orderLink.waitFor();
        await admin.setViewportSize({width:390,height:844});
        assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth),"mobile orders list");
        await orderLink.click();
        await admin.getByText("Total USD 59.85",{exact:true}).waitFor();
        await admin.getByText(model+" "+name,{exact:true}).waitFor();
        await admin.locator('a[href$="/buyer-preview?version=2"]').waitFor();
        await admin.locator('a[href="/admin/customers/'+inquiry.companyId+'"]').waitFor();
        await responsive(admin,"order detail");
        await admin.getByLabel("Shipment reference").fill("QA-SHIP-17");
        await admin.getByRole("button",{name:"Mark shipped"}).click();
        await admin.getByRole("button",{name:"Mark delivered"}).click();
        await admin.locator("header strong").filter({hasText:"DELIVERED"}).waitFor();
        assert.deepEqual(await admin.locator("ol li strong").allTextContents(),["CONFIRMED","SHIPPED","DELIVERED"]);
        const order = await prisma.salesOrder.findUniqueOrThrow({where:{quotationId:quote.id}});
        assert.equal(order.version,version);
        assert.equal(order.shipmentReference,"QA-SHIP-17");
        assert.equal(await prisma.quotationActivity.count({where:{quotationId:quote.id,action:{startsWith:"ORDER_"}}}),3);
        const forecastCompany = await prisma.company.create({ data: { name: "Forecast fixture", country: "Forecast Fixture" } });
        const forecastContact = await prisma.contact.create({ data: { companyId: forecastCompany.id, fullName: "Fixture", email: "forecast@example.invalid" } });
        const today = new Date();
        const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
        const samples = Array.from({ length: 70 }, (_, i) => ({ inquiry: randomUUID(), quote: randomUUID(), revision: randomUUID(), createdAt: new Date(midnight - (i + 1) * 86400000) }));
        await prisma.inquiry.createMany({ data: samples.map(row => ({ id: row.inquiry, companyId: forecastCompany.id, contactId: forecastContact.id, application: "Fixture", createdAt: row.createdAt })) });
        await prisma.quotation.createMany({ data: samples.map((row, i) => ({ id: row.quote, inquiryId: row.inquiry, quotationNumber: `BROWSER-FORECAST-${i}`, createdAt: row.createdAt })) });
        await prisma.quotationRevision.createMany({ data: samples.map(row => ({ id: row.revision, quotationId: row.quote, version: 1, reviewedById: user.id, snapshot: { currency: "USD", lines: [{ quantity: 1, unitPrice: "1.00" }] } })) });
        await prisma.salesOrder.createMany({ data: samples.map(row => ({ quotationId: row.quote, version: 1, purchaseReference: "FIXTURE", createdAt: row.createdAt })) });
        await admin.goto("/admin/analytics?country=Forecast%20Fixture&horizon=14");
        for (const title of ["RFQ Forecast", "Order Forecast"]) {
          const panel = admin.getByRole("heading", { name: title, exact: true }).locator("..");
          await panel.locator("p").filter({ hasText: /MAE \d+\.\d{2} · RMSE \d+\.\d{2}/ }).waitFor({ state: "visible" });
          await panel.getByRole("img", { name: "History and forecast" }).waitFor({ state: "visible" });
        }
        await responsive(admin,"analytics forecasts");
        const shownRfqs = Number((await admin.locator("section").filter({ has: admin.getByRole("heading", { name: "RFQs Received" }) }).locator("p").innerText()).replaceAll(",", ""));
        const filteredReport = await staff.request.get("/api/admin/analytics/export?format=xlsx&country=Forecast%20Fixture&horizon=14");
        assert.equal(filteredReport.status(), 200);
        const filteredWorkbook = new ExcelJS.Workbook();
        await filteredWorkbook.xlsx.load(await filteredReport.body());
        assert.equal(filteredWorkbook.getWorksheet("Overview").getCell("B2").value, shownRfqs);
        const forecastSheet = filteredWorkbook.getWorksheet("Forecast");
        let forecastRows = 0;
        forecastSheet.eachRow(row => { if (row.getCell(2).value === "Forecast") forecastRows++; });
        assert.equal(forecastRows, 28);
        const filteredCsv = await (await staff.request.get("/api/admin/analytics/export?format=csv&country=Forecast%20Fixture&horizon=14")).text();
        assert.ok(!filteredCsv.includes("forecast@example.invalid"));
        await admin.goto("/admin/analytics");
        await admin.getByRole("img", { name: /Order status/ }).waitFor();
        await responsive(admin,"analytics with orders");
      } else assert.equal(await admin.getByRole("button",{name:"Confirm order",exact:true}).count(),0);
      await admin.goto("/admin/inquiries/" + inquiry.id + "/quote/approval");
      await article.getByRole("button",{name:"Revoke link"}).click();
      await article.getByText("Customer access revoked.").waitFor();
      await page.reload();
      await page.getByText("Quotation unavailable.",{exact:true}).waitFor();
      assert.equal((await buyer.request.post("/api/quotation/pdf",{headers:{authorization:"Bearer " + new URL(url).hash.slice(1)}})).status(),404);
    }
  } finally {
    try { await browser?.close(); await browserServer?.close(); } finally { stop(); registerCleanup(undefined); }
  }
}
