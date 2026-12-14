import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { hashPassword } from "better-auth/crypto";
import sharp from "sharp";
import ExcelJS from "exceljs-community";
import { seedShowcase, showcaseProducts } from "../prisma/seed-demo.mjs";

// Explicit stage budgets: page.evaluate can otherwise wait forever on a lazy image or font.
async function withinBrowserBudget(label, ms, work, announce = false) {
  let timer;
  const start = Date.now();
  if (announce) console.log("P25 TEST STAGE START:", label);
  try {
    const result = await Promise.race([
      Promise.resolve().then(work),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`P25 test stage timeout (${ms} ms): ${label}`)), ms); }),
    ]);
    if (announce) console.log("P25 TEST STAGE PASS:", label, `${Date.now()-start} ms`);
    return result;
  } finally { clearTimeout(timer); }
}

async function capturePage(tab, options) {
  return withinBrowserBudget(`capture ${path.basename(options.path)}`, 30000,
    () => tab.screenshot({ ...options, timeout: 25000, animations: "disabled" }));
}

// Only the five known catalogue images are required. Do not wait for unrelated lazy images.
async function verifyShowcaseImages(tab, rows, width) {
  const alts = rows.map(row => `${row.name} - ${row.modelCode}`);
  await withinBrowserBudget(`catalogue ${width}: make five images eager`, 15000, async () => {
    for (const alt of alts) {
      const image = tab.locator("main").getByAltText(alt, { exact: true });
      await image.waitFor({ state: "visible", timeout: 12000 });
      assert.equal(await image.count(), 1, `one showcase image ${alt}`);
      await image.evaluate(el => { el.loading = "eager"; }, undefined, { timeout: 10000 });
    }
  }, true);
  try { await withinBrowserBudget(`catalogue ${width}: image readiness`, 25000, async () => {
    // Scroll the actual five cards into view as well, for lazy-loading and responsive srcset.
    for (const alt of alts) await tab.locator("main").getByAltText(alt,{exact:true}).scrollIntoViewIfNeeded({timeout:10000});
    await tab.waitForFunction(expected => expected.every(alt => {
      const images = [...document.querySelectorAll("main img")].filter(img => img.alt === alt);
      return images.length === 1 && images[0].complete && images[0].naturalWidth > 0 && images[0].naturalHeight > 0;
    }), alts, { timeout: 15000 });
    await tab.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  }, true); } catch (error) {
    const state = await withinBrowserBudget("showcase image diagnosis", 3000, () => tab.evaluate(expected => expected.map(alt => {
      const img = [...document.querySelectorAll("main img")].find(node => node.alt === alt);
      return img ? { alt, present: true, complete: img.complete, naturalWidth: img.naturalWidth, loading: img.loading } : { alt, present: false };
    }), alts)).catch(() => "browser not responding");
    console.error("P25 SHOWCASE IMAGE DIAGNOSTIC", width, JSON.stringify(state));
    throw error;
  }
}

async function verifyPopulatedShowcase(browser, base, rows) {
  const showcase = await withinBrowserBudget("showcase context", 15000, () => browser.newContext({baseURL:base,viewport:{width:1440,height:900}}));
  try {
    const tab = await showcase.newPage();
    await tab.addInitScript(() => { localStorage.setItem("gr-locale","en"); localStorage.setItem("gr-traffic-consent","no"); });
    for (const width of [390,768,1440]) {
      await withinBrowserBudget(`catalogue ${width}: route and five products`, 45000, async () => {
        await tab.setViewportSize({width,height:900});
        const response = await tab.goto("/products?q=DEMO-", {waitUntil:"domcontentloaded",timeout:30000});
        assert.equal(response?.status(),200,`catalogue HTTP ${width}`);
        for (const row of rows) await tab.getByRole("heading",{name:row.name,exact:true}).waitFor({timeout:15000});
        const models=await tab.locator('main a[href^="/products/p25-showcase-"]').evaluateAll(links => [...new Set(links.map(link=>link.getAttribute("href")))]);
        assert.deepEqual(models.sort(),rows.map(row=>`/products/${row.slug}`).sort(),`five showcase destinations ${width}`);
      }, true);
      await verifyShowcaseImages(tab,rows,width);
      await assertNoHorizontalOverflow(tab,`populated catalog ${width}`);
      if(width===1440){await assertPublicHeaderFits(tab,"populated catalog desktop");await assertCompactMenu(tab,"populated catalog desktop");}
      if(process.env.P25_CAPTURE_DIR) await capturePage(tab,{path:path.join(process.env.P25_CAPTURE_DIR,`catalog-populated-${width}.png`),fullPage:true});
      console.log("P25 POPULATED CATALOG PASS:",width,"5 products + 5 loaded images");
    }
    console.log("P25 ISOLATED POPULATED SYNTHETIC CATALOG PASS");
  } finally { await withinBrowserBudget("showcase context close", 15000, () => showcase.close(), true); }
}

// Assert the complete module inventory and every row, including an incomplete final row.
function assertWorkspaceLayout(boxes, expectedModules, columns, width) {
  assert.deepEqual(boxes.map(box => box.href).sort(), [...expectedModules].sort(), `workspace destinations ${width}`);
  assert.equal(boxes.length, expectedModules.length, `workspace card count ${width}`);
  const xs = [...new Set(boxes.map(box => box.x))].sort((a, b) => a - b);
  const ys = [...new Set(boxes.map(box => box.y))].sort((a, b) => a - b);
  assert.equal(xs.length, columns, `workspace columns ${width}`);
  assert.equal(ys.length, Math.ceil(expectedModules.length / columns), `workspace rows ${width}`);
  for (let index = 0; index < boxes.length; index++) {
    const box = boxes[index];
    assert.equal(box.x, xs[index % columns], `workspace cell column ${width}/${index}`);
    assert.equal(box.y, ys[Math.floor(index / columns)], `workspace cell row ${width}/${index}`);
    assert.ok(box.width > 0 && box.height > 0 && Math.abs(box.width - boxes[0].width) <= 1 && box.height === boxes[0].height, `workspace card dimensions ${width}/${index}`);
  }
}

// Measure the actual page after streamed content and local font layout have settled.
// Keep strict no-overflow assertion and report structural details, never form values.
async function assertNoHorizontalOverflow(tab, label) {
  const details = await withinBrowserBudget(`overflow geometry ${label}`, 15000, () => tab.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const width = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const offenders = scrollWidth > width ? Array.from(document.querySelectorAll("body *")).flatMap(el => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (!box.width || !box.height || style.visibility === "hidden" || style.display === "none" || (box.right <= width + 0.5 && box.left >= -0.5)) return [];
      return [{ tag: el.tagName, id: el.id, className: (el.getAttribute("class") ?? "").slice(0, 220), left: Math.round(box.left), right: Math.round(box.right), width: Math.round(box.width), position: style.position, minWidth: style.minWidth, overflowX: style.overflowX, parent: el.parentElement?.tagName, parentClass: (el.parentElement?.getAttribute("class") ?? "").slice(0, 180) }];
    }).sort((a,b) => Math.max(b.right-width,-b.left)-Math.max(a.right-width,-a.left)).slice(0, 16) : [];
    return { width, scrollWidth, bodyWidth: document.body.scrollWidth, offenders };
  }));
  if (details.scrollWidth > details.width) {
    console.error("P25 OVERFLOW DIAGNOSTIC", label, JSON.stringify(details));
    if (process.env.P25_CAPTURE_DIR) {
      const safe = label.replace(/[^a-zA-Z0-9_-]/g, "-");
      await capturePage(tab,{path:path.join(process.env.P25_CAPTURE_DIR, `overflow-${safe}.png`), fullPage:true}).catch(() => {});
    }
  }
  assert.ok(details.scrollWidth <= details.width, `overflow ${label}: ${details.scrollWidth} > ${details.width}`);
}

// Check the shared header itself, not merely the document width: no clipped links or actions.
async function assertPublicHeaderFits(tab, label) {
  const viewport=tab.viewportSize();
  assert.ok(viewport, `explicit viewport required ${label}`);
  await tab.waitForFunction(({width,height})=>innerWidth===width&&innerHeight===height,viewport,{timeout:5000});
  const result = await withinBrowserBudget(`header geometry ${label}`, 15000, () => tab.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const header = document.querySelector('header[data-gr-header="public"]');
    if (!header) return { present: false, errors: [] };
    const row = header.querySelector('[class~="min-h-20"][class~="max-w-7xl"][class~="sm:flex-nowrap"]');
    if (!row) return { present: true, errors: ["expected header row missing"] };
    const actions = row.querySelector(':scope > [class~="sm:shrink-0"][class~="sm:flex-nowrap"]');
    if (!actions) return { present: true, errors: ["expected header actions missing"] };
    const bounds = row.getBoundingClientRect();
    const errors = [];
    if (bounds.left < -1 || bounds.right > innerWidth + 1 || bounds.width > 1281) errors.push("header container exceeds public width");
    const nodes = [actions, ...Array.from(row.children), ...row.querySelectorAll('a,button,summary')];
    for (const el of new Set(nodes)) {
      const rect = el.getBoundingClientRect(), style = getComputedStyle(el);
      if (!rect.width || !rect.height || style.visibility === "hidden" || style.display === "none") continue;
      // Menus/popovers are independently tested; this is the closed, in-flow header.
      if (el.closest('details:not([open])') && !el.closest('summary')) continue;
      if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1) errors.push({tag:el.tagName, className:(el.getAttribute('class') ?? '').slice(0,220), left:Math.round(rect.left), right:Math.round(rect.right), rowLeft:Math.round(bounds.left), rowRight:Math.round(bounds.right)});
    }
    if (innerWidth >= 1280) {
      if (bounds.height > 66 || getComputedStyle(row).flexWrap !== "nowrap") errors.push("desktop header is not a single 64px row");
      const nav=row.querySelector(":scope > .gr-header-compact-nav");
      const menus=row.querySelectorAll(".gr-header-more summary");
      const visible=el=>!!el&&el.getBoundingClientRect().width>0&&el.getBoundingClientRect().height>0&&getComputedStyle(el).visibility!=="hidden";
      if(!visible(nav)||menus.length!==1||!visible(menus[0])) errors.push("More navigation missing or hidden");
      if(nav&&JSON.stringify([...nav.querySelectorAll(":scope > a")].map(a=>a.getAttribute("href")))!==JSON.stringify(["/products","/solutions","/about"])) errors.push("Compact primary routes differ");
      if(row.querySelector(":scope > .gr-header-legacy-nav")&&getComputedStyle(row.querySelector(":scope > .gr-header-legacy-nav")).display!=="none") errors.push("Duplicate legacy desktop navigation");
    } else {
      if(getComputedStyle(row).flexWrap!=="wrap") errors.push("small header cannot wrap");
      const nav=row.querySelector(":scope > .gr-header-compact-nav");
      if(!nav||getComputedStyle(nav).display!=="none") errors.push("desktop navigation visible below breakpoint");
    }
    return { present: true, errors };
  }));
  if (!result.present || result.errors.length) {
    console.error("P25 HEADER DIAGNOSTIC",label,JSON.stringify(result));
    if (process.env.P25_CAPTURE_DIR) {
      const safe = label.replace(/[^a-zA-Z0-9_-]/g, "-");
      await capturePage(tab,{path:path.join(process.env.P25_CAPTURE_DIR,`header-${safe}.png`),fullPage:false}).catch(()=>{});
    }
  }
  assert.equal(result.present, true, `public header missing ${label}`);
  assert.deepEqual(result.errors, [], `public header clipping ${label}`);
}

// Verify actual accessible navigation rather than accepting a hidden menu marker.
async function assertCompactMenu(tab,label) {
  const menu=tab.locator("header[data-gr-header='public'] .gr-header-compact-nav .gr-header-more");
  const summary=menu.locator("summary");
  await summary.waitFor({state:"visible"});
  await tab.locator("header[data-gr-header='public'] .gr-header-compact-nav .gr-header-more[data-gr-menu-ready='true']").waitFor({state:"visible"});
  assert.equal(await menu.getAttribute("open"),null,`initial closed menu ${label}`);
  await summary.focus();await summary.press("Enter");
  const links=menu.locator(".gr-header-more-list a");
  const destinations=["/product-selection","/showcase","/industries","/resources","/contact"];
  assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(n=>n.getAttribute("href"))),destinations,`more destinations ${label}`);
  for(let i=0;i<destinations.length;i++) {
    await links.nth(i).waitFor({state:"visible"});
    const bounds=await links.nth(i).boundingBox();
    assert.ok(bounds&&bounds.x>=0&&bounds.x+bounds.width<=tab.viewportSize().width+1,`more link clipping ${label}`);
  }
  await links.first().focus();await links.first().press("Escape");
  assert.equal(await menu.getAttribute("open"),null,`Escape closes menu ${label}`);
  assert.equal(await summary.evaluate(el=>document.activeElement===el),true,`focus returns ${label}`);
}

// Verify the live consent region, including Tailwind's independent transforms.
async function assertConsentPlacement(tab, panel, label) {
  const expectedViewport = tab.viewportSize();
  assert.ok(expectedViewport, `explicit viewport required ${label}`);
  await tab.waitForFunction(({width,height}) => innerWidth === width && innerHeight === height, expectedViewport, {timeout:5000});
  const result = await withinBrowserBudget(`consent geometry ${label}`, 15000, () => panel.evaluate(async el => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    // Chromium may serialize an identity transform as a matrix rather than "none".
    const identityTransform = style.transform === "none" || new DOMMatrixReadOnly(style.transform).isIdentity;
    const ancestors = [];
    for (let node = el; node && ancestors.length < 8; node = node.parentElement) {
      const s = getComputedStyle(node), b = node.getBoundingClientRect();
      ancestors.push({tag:node.tagName, className:(node.getAttribute("class") ?? "").slice(0,240), position:s.position, transform:s.transform, translate:s.translate, rotate:s.rotate, scale:s.scale, contain:s.contain, filter:s.filter, left:b.left, right:b.right, top:b.top, bottom:b.bottom});
    }
    return {x:box.x,y:box.y,width:box.width,height:box.height,right:box.right,bottom:box.bottom,viewportWidth:innerWidth,viewportHeight:innerHeight,stableClass:el.classList.contains("gr-consent-panel"),position:style.position,translate:style.translate,transform:style.transform,identityTransform,rotate:style.rotate,scale:style.scale,ancestors};
  }));
  const {viewportWidth:w,viewportHeight:h,x,y,right,bottom,width,height}=result;
  const expectedBottom = w < 640 ? 16 : 76;
  const valid = result.stableClass === true && w === expectedViewport.width && h === expectedViewport.height && result.position === "fixed" && result.translate === "none" && result.identityTransform === true && result.rotate === "none" && result.scale === "none" && x >= 0 && y >= 0 && width > 0 && width <= 336.5 && height > 0 && height <= 160.5 && Math.abs(w-right-16) <= 1 && Math.abs(h-bottom-expectedBottom) <= 1;
  if (!valid) {
    console.error("P25 CONSENT GEOMETRY", label, JSON.stringify(result));
    if (process.env.P25_CAPTURE_DIR) await capturePage(tab,{path:path.join(process.env.P25_CAPTURE_DIR,`consent-${label.replace(/[^a-zA-Z0-9_-]/g,"-")}.png`),fullPage:false}).catch(()=>{});
  }
  assert.ok(valid, `consent bottom-right ${label}: ${JSON.stringify({x,y,right,bottom,w,h,translate:result.translate,transform:result.transform,identityTransform:result.identityTransform,position:result.position})}`);
  return result;
}

// Run the real Next app with its own source copy, caches, media, auth secret and database.
export async function verifyProductWorkflow(prisma, registerCleanup, { showcaseOnly = false } = {}) {
  const root = process.cwd();
  mkdirSync(path.join(root, ".next"), { recursive: true });
  const dir = mkdtempSync(path.join(root, ".next", "p2-browser-"));
  let server, browser, browserServer;
  let serverOutput = "";
  const collectServerOutput = chunk => {
    serverOutput = (serverOutput + chunk.toString("utf8")).slice(-131072);
  };
  function stop() {
    const chrome = browserServer?.process();
    if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/PID", String(chrome.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 15000 });
      } else chrome.kill("SIGTERM");
    }
    if (server && server.exitCode === null && server.signalCode === null) {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 15000 });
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
    for (const asset of ["robotics-concept-hero.webp","mobile-robot-concept.webp","automation-concept.webp","cobot-concept.webp","vision-concept.webp"]) cpSync(path.join(root,"public",asset),path.join(dir,"public",asset));
    cpSync(path.join(root,"public/demo-assets"),path.join(dir,"public/demo-assets"),{recursive:true});
    for(const [asset] of showcaseProducts) cpSync(path.join(root,`public/demo-assets/${asset}.webp`),path.join(dir,`public/product-images/p25-showcase-${asset}.webp`));
    await sharp({ create: { width: 64, height: 48, channels: 3, background: "#102a43" } })
      .png().toFile(path.join(dir, "public/product-images/qa-fixture.png"));
    const socket = createServer();
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    const base = `http://127.0.0.1:${port}`;
    const password = randomUUID();
    let user, showcaseRows;
    if (showcaseOnly) {
      showcaseRows = await withinBrowserBudget("seed five isolated showcase products", 30000, () => seedShowcase(prisma), true);
      assert.equal(showcaseRows.length,5);
    } else {
      user = await prisma.user.create({ data: { id: randomUUID(), name: "QA", email: "admin@example.invalid", role: "admin", emailVerified: true } });
      await prisma.account.create({ data: { id: randomUUID(), userId: user.id, accountId: user.id, providerId: "credential", password: await hashPassword(password) } });
    }
    server = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "dev",
      "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: dir, windowsHide: true, detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1",
        GR_BUYER_FEEDBACK_DIAGNOSTICS: "1",
        PUBLIC_SITE_ORIGIN: base.replace("http:", "https:"), BETTER_AUTH_SECRET: randomUUID() + randomUUID(), BETTER_AUTH_URL: base },
    });
    server.stdout.on("data", collectServerOutput);
    server.stderr.on("data", collectServerOutput);
    const deadline = Date.now() + 60000;
    while (true) {
      const response = await fetch(base + "/api/products", { signal: AbortSignal.timeout(5000) }).catch(() => null);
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
    browser = await chromium.connect(browserServer.wsEndpoint(), { timeout: 30000 });
    console.log("P25 BROWSER FIXTURE READY:",showcaseOnly ? "showcase" : "business");
    if (showcaseOnly) {
      await verifyPopulatedShowcase(browser, base, showcaseRows);
      return;
    }
    const staff = await browser.newContext({ baseURL: base });
    const buyer = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 } });
    const login = await staff.request.post("/api/auth/sign-in/email", {
      headers: { origin: base }, data: { email: user.email, password },
    });
    assert.equal(login.status(), 200, "administrator sign-in");
    const deniedRoleEndpoint = await staff.request.post("/api/auth/admin/set-role", { headers: { origin: base }, data: { userId: user.id, role: "admin" } });
    assert.equal(deniedRoleEndpoint.status(), 404);
    const admin = await staff.newPage();
    const hydrationErrors = [];
    admin.on("pageerror", error => { if (/hydrat/i.test(error.message)) hydrationErrors.push(error.message); });
    admin.on("console", message => { if (message.type() === "error" && /hydrat/i.test(message.text())) hydrationErrors.push(message.text()); });
    const page = await buyer.newPage();
    for (const width of [390,768,1440,1920]) {
      const context=await browser.newContext({baseURL:base,viewport:{width,height:900}});
      const check=await context.newPage();const errors=[];let tracking=0;
      check.on("pageerror",error=>{if(/hydrat/i.test(error.message))errors.push(error.message)});
      check.on("console",message=>{if(message.type()==="error"&&/hydrat/i.test(message.text()))errors.push(message.text())});
      check.on("request",request=>{if(request.url().endsWith("/api/traffic")&&request.method()==="POST")tracking++});
      await check.goto("/");let panel=check.getByRole("region",{name:"Analytics privacy"});await panel.getByRole("button",{name:"Accept"}).waitFor();
      await check.reload();await panel.getByRole("button",{name:"Decline"}).waitFor();assert.equal(tracking,0);
      const bounds=await assertConsentPlacement(check,panel,`home-${width}`);
      const buttons=await panel.getByRole("button").all();const a=await buttons[0].boundingBox(),b=await buttons[1].boundingBox();assert.ok(Math.abs(a.width-b.width)<2);
      if(width>=768){const assistant=await check.getByRole("button",{name:"Open AI chat"}).boundingBox();assert.ok(bounds.x+bounds.width<=assistant.x||assistant.x+assistant.width<=bounds.x||bounds.y+bounds.height<=assistant.y||assistant.y+assistant.height<=bounds.y,`assistant overlap ${width}`)}
      await panel.getByRole("button",{name:"Decline"}).click();await panel.waitFor({state:"detached"});assert.equal(await check.evaluate(()=>localStorage.getItem("gr-traffic-consent")),"no");
      await check.getByRole("button",{name:"Open AI chat"}).click();await check.getByRole("button",{name:"Close AI assistant"}).click();
      for(const route of ["/product-selection","/rfq"]){
        await check.goto(route);
        await check.locator("main h1").first().waitFor();
        if (route === "/product-selection") {
          await check.locator(".gr-selection-grid").waitFor();
          await assertNoHorizontalOverflow(check, `${route} ${width}`);
          const metrics = await check.locator(".gr-selection-metric").evaluateAll(rows => rows.map(row => {
            const parent = row.getBoundingClientRect(), input = row.querySelector("input").getBoundingClientRect(), select = row.querySelector("select").getBoundingClientRect();
            return input.width > 0 && select.width > 0 && input.left >= parent.left - 0.5 && input.right <= select.left + 0.5 && select.right <= parent.right + 0.5;
          }));
          assert.deepEqual(metrics, [true,true,true], `selection metric controls ${width}`);
          if (process.env.P25_CAPTURE_DIR) await capturePage(check,{path:path.join(process.env.P25_CAPTURE_DIR,`selection-${width}.png`),fullPage:false});
        } else await assertNoHorizontalOverflow(check, `${route} ${width}`);
        await assertPublicHeaderFits(check, `${route} ${width}`);
        if(width>=1280) await assertCompactMenu(check,`${route} ${width}`);
      }
      await check.evaluate(()=>localStorage.removeItem("gr-traffic-consent"));await check.reload();await check.getByRole("button",{name:"Accept",exact:true}).waitFor();
      const resizedWidth=width===390?768:390;
      await check.setViewportSize({width:resizedWidth,height:900});
      await check.waitForFunction(w=>innerWidth===w,resizedWidth,{timeout:5000});
      await assertNoHorizontalOverflow(check, `consent resize ${width}->${resizedWidth}`);
      await assertConsentPlacement(check,panel,`rfq-resize-${width}-to-${resizedWidth}`);
      await check.setViewportSize({width,height:900});
      await assertConsentPlacement(check,panel,`rfq-resize-${resizedWidth}-back-to-${width}`);
      const record=check.waitForResponse(response=>response.url().endsWith("/api/traffic")&&response.request().postDataJSON()?.action==="record");
      await check.getByRole("button",{name:"Accept",exact:true}).click();assert.equal((await record).status(),200);await check.getByRole("region",{name:"Analytics privacy"}).waitFor({state:"detached"});
      await check.goto("/privacy");const withdrawn=check.waitForResponse(response=>response.url().endsWith("/api/traffic")&&response.request().postDataJSON()?.action==="withdraw");await check.getByRole("button",{name:"Withdraw analytics consent"}).click();assert.equal((await withdrawn).status(),200);
      assert.deepEqual(errors,[],`hydration ${width}`);await context.close();
    }
    console.log("P25 SHARED HEADER + CONSENT GEOMETRY + SELECTION + RFQ: 390/768/1440/1920 PASS");
    const privacyContext=await browser.newContext({baseURL:base,viewport:{width:390,height:844}});
    const privacy=await privacyContext.newPage();await privacy.goto("/");
    const privacyPanel=privacy.getByRole("region",{name:"Analytics privacy"});
    await privacyPanel.getByRole("button",{name:"Accept",exact:true}).waitFor();
    assert.equal(await prisma.trafficEvent.count(),0);
    const recorded=privacy.waitForResponse(response=>response.url().endsWith("/api/traffic") && response.request().postDataJSON()?.action==="record");
    await privacyPanel.getByRole("button",{name:"Accept",exact:true}).click();assert.equal((await recorded).status(),200);
    const secret=await privacy.evaluate(()=>localStorage.getItem("gr-traffic-visitor"));
    const visitorHash=createHash("sha256").update(secret).digest("hex");
    assert.equal(await prisma.trafficEvent.count({where:{visitorHash}}),1);
    const trafficSession=await privacy.evaluate(()=>sessionStorage.getItem("gr-traffic-session"));
    const trafficKey=randomUUID();
    const attributed=await privacyContext.request.post("/api/inquiries",{headers:{origin:base,"Idempotency-Key":trafficKey,"X-Traffic-Visitor":secret,"X-Traffic-Session":trafficSession},data:{company:"Traffic browser fixture",contact:"Fixture",country:"DE",email:"traffic-browser@example.invalid",application:"Synthetic requirements",quantity:1,product:"Not sure yet"}});
    assert.equal(attributed.status(),201);const trafficInquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:trafficKey}});
    assert.equal(await prisma.trafficConversion.count({where:{inquiryId:trafficInquiry.id}}),1);
    await admin.goto("/admin/analytics/traffic");await admin.getByRole("heading",{name:"Traffic Analytics"}).waitFor();
    await admin.goto("/admin/analytics/traffic/funnel");await admin.getByRole("heading",{name:"Conversion Funnel"}).waitFor();
    await admin.goto("/admin/analytics/traffic/attribution");await admin.getByRole("heading",{name:"Marketing Attribution"}).waitFor();
    await admin.goto("/admin/marketing/geo");await admin.getByRole("heading",{name:"GEO Checks"}).waitFor();
    await admin.goto("/admin/marketing/content");await admin.getByRole("heading",{name:"Content",exact:true}).waitFor();
    await privacy.goto("/privacy");
    const removed=privacy.waitForResponse(response=>response.url().endsWith("/api/traffic") && response.request().postDataJSON()?.action==="withdraw");
    await privacy.getByRole("button",{name:"Withdraw analytics consent"}).click();assert.equal((await removed).status(),200);
    assert.equal(await prisma.trafficEvent.count({where:{visitorHash}}),0);assert.equal(await prisma.trafficConversion.count({where:{inquiryId:trafficInquiry.id}}),0);assert.ok(await prisma.inquiry.findUnique({where:{id:trafficInquiry.id}}));await privacyContext.close();
    const Loading=createRequire(import.meta.url)("../app/(site)/products/loading.tsx").default;
    const loadingPage=await buyer.newPage();await loadingPage.setContent(renderToStaticMarkup(createElement(Loading)));
    assert.equal(await loadingPage.locator('main[aria-busy="true"]').count(),1);await loadingPage.close();
    await admin.setViewportSize({ width: 1440, height: 900 });
    await admin.goto("/admin");
    await admin.getByRole("navigation", {name:"Admin navigation"}).waitFor();
    assert.ok(await admin.getByRole("navigation", {name:"Admin navigation"}).locator("svg").count() >= 7);
    assert.equal(await admin.getByRole("button", { name: "Collapse sidebar" }).locator("svg").count(), 1);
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
    await admin.getByRole("dialog").waitFor();
    await admin.keyboard.press("Escape");
    await admin.getByRole("dialog").waitFor({state:"hidden"});
    assert.equal(await admin.getByRole("button", { name: "Open navigation", exact: true }).evaluate(el=>el===document.activeElement),true);
    await admin.getByRole("button", { name: "Open navigation", exact: true }).click();
    await admin.getByRole("button", { name: "Close navigation", exact: true }).last().click();
    await admin.getByRole("dialog").waitFor({state:"hidden"});
    await admin.goto("/admin/system/status");
    await admin.getByRole("heading",{name:"System Status"}).waitFor();
    await admin.getByText("Database response",{exact:true}).waitFor();
    for(const width of [390,768,1440,1920]) {await admin.setViewportSize({width,height:900});assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`system status overflow ${width}`);}
    await admin.goto("/admin/marketing/seo");
    await admin.getByRole("button", { name: "Check pages" }).click();
    await admin.getByRole("button", { name: "Check pages" }).waitFor({ state: "visible" });
    await admin.waitForFunction(() => [...document.querySelectorAll("table")].some(table => table.querySelectorAll("tbody tr").length === 12));
    const auditTable = admin.getByRole("table").last();
    assert.ok((await auditTable.locator("tbody tr").count()) === 12);
    assert.ok(!(await auditTable.innerText()).includes("Unable to inspect response"));
    const productUser = await prisma.user.create({ data: { id: randomUUID(), name: "QA Product", email: "product-role@example.invalid", role: "product_manager", emailVerified: true } });
    await prisma.account.create({ data: { id: randomUUID(), userId: productUser.id, accountId: productUser.id, providerId: "credential", password: await hashPassword(password) } });
    await admin.goto("/admin/system/users");
    await admin.getByRole("heading", { name: "Users & Roles" }).waitFor();
    const productRow = admin.locator("div").filter({ has: admin.getByText("product-role@example.invalid", { exact: true }) }).filter({ has: admin.getByRole("button", { name: "Disable", exact: true }) }).last();
    await productRow.getByRole("button", { name: "Disable", exact: true }).click();
    await admin.getByRole("button", { name: "Restore", exact: true }).waitFor();
    await admin.getByRole("button", { name: "Restore", exact: true }).click();
    await admin.getByRole("button", { name: "Disable", exact: true }).waitFor();
    assert.deepEqual(hydrationErrors, []);
    const productStaff = await browser.newContext({ baseURL: base });
    assert.equal((await productStaff.request.post("/api/auth/sign-in/email", { headers: { origin: base }, data: { email: productUser.email, password } })).status(), 200);
    const productPage = await productStaff.newPage();
    await productPage.goto("/admin");
    await productPage.getByRole("heading",{name:"Dashboard"}).waitFor();
    await productPage.getByRole("link",{name:"Products",exact:true}).click();
    await productPage.waitForURL("**/admin/products");
    assert.equal(await productPage.getByRole("navigation", { name: "Admin navigation" }).getByText("System", { exact: true }).count(), 0);
    await productPage.goto("/admin/system/users");
    await productPage.waitForURL(base + "/");
    assert.equal(await productPage.getByRole("heading", { name: "Users & Roles" }).count(), 0);
    const forbiddenExport = await productStaff.request.get("/api/admin/analytics/export?format=csv", { maxRedirects: 0 });
    assert.equal(forbiddenExport.status(), 307);
    await productStaff.close();
    const salesUser = await prisma.user.create({ data: { id: randomUUID(), name: "QA Sales", email: "sales-role@example.invalid", role: "sales", emailVerified: true } });
    await prisma.account.create({ data: { id: randomUUID(), userId: salesUser.id, accountId: salesUser.id, providerId: "credential", password: await hashPassword(password) } });
    const own = await prisma.company.create({data:{name:"Scope Own Fixture",country:"ZZ",ownerId:salesUser.id}});
    const hidden = await prisma.company.create({data:{name:"Scope Hidden Fixture",country:"ZZ"}});
    const salesStaff = await browser.newContext({baseURL:base});
    assert.equal((await salesStaff.request.post("/api/auth/sign-in/email", {headers:{origin:base},data:{email:salesUser.email,password}})).status(),200);
    const salesPage=await salesStaff.newPage();
    await salesPage.goto("/admin"); await salesPage.getByRole("heading",{name:"Dashboard"}).waitFor();
    assert.equal(await salesPage.getByRole("heading",{name:"My Customers"}).locator("..").locator("p").innerText(),"1");
    await salesPage.getByRole("link",{name:"Companies",exact:true}).click(); await salesPage.waitForURL("**/admin/customers");
    await salesPage.getByText("Scope Own Fixture", {exact:true}).waitFor();
    assert.equal(await salesPage.getByText("Scope Hidden Fixture", {exact:true}).count(),0);
    await salesPage.goto("/admin/customers/"+own.id); await salesPage.getByRole("heading",{name:"Scope Own Fixture"}).waitFor();
    await salesPage.goto("/admin/customers/"+hidden.id);
    assert.equal(await salesPage.getByText("Scope Hidden Fixture", {exact:true}).count(),0);
    const ownContact=await prisma.contact.create({data:{companyId:own.id,fullName:"Own fixture",email:"own@example.invalid"}});
    const hiddenContact=await prisma.contact.create({data:{companyId:hidden.id,fullName:"Hidden fixture",email:"hidden@example.invalid"}});
    const ownInquiry=await prisma.inquiry.create({data:{companyId:own.id,contactId:ownContact.id,application:"Synthetic scope test"}});
    const hiddenInquiry=await prisma.inquiry.create({data:{companyId:hidden.id,contactId:hiddenContact.id,application:"Synthetic private fixture"}});
    await prisma.inquiryItem.createMany({data:[{inquiryId:ownInquiry.id,productNameSnapshot:"Authorized demand fixture",modelSnapshot:"ALLOWED",quantity:3},{inquiryId:hiddenInquiry.id,productNameSnapshot:"Private demand fixture",modelSnapshot:"HIDDEN",quantity:9}]});
    await prisma.companyAccessGrant.create({data:{userId:productUser.id,companyId:own.id,purpose:"PRODUCT_DEMAND"}});
    const scopedProductStaff=await browser.newContext({baseURL:base});
    assert.equal((await scopedProductStaff.request.post("/api/auth/sign-in/email",{headers:{origin:base},data:{email:productUser.email,password}})).status(),200);
    const scopedProductPage=await scopedProductStaff.newPage();
    for(const width of [390,768,1440]) { await scopedProductPage.setViewportSize({width,height:900}); await scopedProductPage.goto("/admin/product-demand"); await scopedProductPage.getByText("Authorized demand fixture").waitFor(); assert.equal(await scopedProductPage.getByText("Private demand fixture").count(),0); assert.ok(await scopedProductPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"product demand overflow "+width); }
    await scopedProductPage.goto("/admin"); assert.equal(await scopedProductPage.getByRole("heading",{name:"Product Demand"}).locator("..").locator("p").innerText(),"3");
    await scopedProductStaff.close();
    await salesPage.goto("/admin/inquiries"); await salesPage.getByText("Scope Own Fixture",{exact:true}).waitFor();
    assert.equal(await salesPage.getByText("Scope Hidden Fixture",{exact:true}).count(),0);
    await salesPage.goto("/admin/inquiries/"+ownInquiry.id); await salesPage.getByRole("heading",{name:"Inquiry Details"}).waitFor();
    const statusForm=salesPage.locator("form").filter({has:salesPage.getByRole("button",{name:"Save Status"})});
    await statusForm.locator("select").selectOption("REVIEWING"); await statusForm.getByRole("button",{name:"Save Status"}).click();
    await salesPage.waitForTimeout(500); assert.equal((await prisma.inquiry.findUniqueOrThrow({where:{id:ownInquiry.id}})).status,"REVIEWING");
    await statusForm.locator('input[name="inquiryId"]').evaluate((el,value)=>{el.value=value;},hiddenInquiry.id);
    await statusForm.locator("select").selectOption("CLOSED");
    await statusForm.getByRole("button",{name:"Save Status"}).click();
    await salesPage.waitForTimeout(500);
    assert.equal((await prisma.inquiry.findUniqueOrThrow({where:{id:hiddenInquiry.id}})).status,"NEW");
    await salesPage.goto("/admin/inquiries/"+hiddenInquiry.id);
    assert.equal(await salesPage.getByText("Synthetic private fixture",{exact:true}).count(),0);
    assert.equal((await salesStaff.request.get("/api/admin/analytics/export?format=csv",{maxRedirects:0})).status(),307);
    await salesStaff.close();
    const opsUser=await prisma.user.create({data:{id:randomUUID(),name:"QA Operations",email:"operations-role@example.invalid",role:"operations",emailVerified:true}});
    const financeUser=await prisma.user.create({data:{id:randomUUID(),name:"QA Finance",email:"finance-role@example.invalid",role:"finance",emailVerified:true}});
    const analystUser=await prisma.user.create({data:{id:randomUUID(),name:"QA Analyst",email:"analyst-role@example.invalid",role:"analyst",emailVerified:true}});
    for(const u of [opsUser,financeUser,analystUser]) await prisma.account.create({data:{id:randomUUID(),userId:u.id,accountId:u.id,providerId:"credential",password:await hashPassword(password)}});
    await prisma.companyAccessGrant.createMany({data:[{userId:opsUser.id,companyId:own.id,purpose:"OPERATIONS"},{userId:financeUser.id,companyId:own.id,purpose:"FINANCE"},{userId:analystUser.id,companyId:own.id,purpose:"ANALYST"}]});
    const scopeQuote=await prisma.quotation.create({data:{inquiryId:ownInquiry.id,quotationNumber:"BROWSER-SCOPE"}});
    await prisma.quotationRevision.create({data:{quotationId:scopeQuote.id,version:1,reviewedById:user.id,snapshot:{quotationNumber:"BROWSER-SCOPE",companyName:own.name,contactName:"Secret Contact",currency:"USD",lines:[{quantity:1,unitPrice:"73.00"}]}}});
    const scopeOrder=await prisma.salesOrder.create({data:{quotationId:scopeQuote.id,version:1,purchaseReference:"BROWSER-PO"}});
    async function roleContext(u){const ctx=await browser.newContext({baseURL:base});assert.equal((await ctx.request.post("/api/auth/sign-in/email",{headers:{origin:base},data:{email:u.email,password}})).status(),200);return ctx;}
    const ops=await roleContext(opsUser);const opsPage=await ops.newPage();await opsPage.goto("/admin/orders/"+scopeOrder.id);
    await opsPage.getByRole("heading",{name:"SO-"+scopeOrder.id}).waitFor();assert.equal(await opsPage.getByText("Secret Contact").count(),0);assert.equal(await opsPage.getByText("USD 73.00").count(),0);
    await opsPage.getByLabel("Shipment reference").fill("TRACK-FIXTURE");await opsPage.getByRole("button",{name:"Mark shipped"}).click();
    await opsPage.waitForFunction(()=>document.body.innerText.includes("SHIPPED"));assert.equal((await prisma.salesOrder.findUniqueOrThrow({where:{id:scopeOrder.id}})).status,"SHIPPED");
    assert.equal((await ops.request.get("/api/admin/analytics/export?format=csv",{maxRedirects:0})).status(),307);await ops.close();
    const finance=await roleContext(financeUser);const financePage=await finance.newPage();await financePage.goto("/admin/analytics");await financePage.getByRole("heading",{name:"Order Value"}).waitFor();
    assert.equal((await finance.request.get("/api/admin/analytics/export?format=csv")).status(),200);await finance.close();
    const managerUser=await prisma.user.create({data:{id:randomUUID(),name:"QA Manager",email:"manager-role@example.invalid",role:"sales_manager",emailVerified:true}});
    await prisma.account.create({data:{id:randomUUID(),userId:managerUser.id,accountId:managerUser.id,providerId:"credential",password:await hashPassword(password)}});
    await prisma.salesTeamMember.create({data:{managerId:managerUser.id,memberId:salesUser.id}});
    const manager=await roleContext(managerUser);const managerPage=await manager.newPage();await managerPage.goto("/admin/customers");
    await managerPage.getByText("Scope Own Fixture",{exact:true}).waitFor();assert.equal(await managerPage.getByText("Scope Hidden Fixture",{exact:true}).count(),0);
    await managerPage.goto("/admin/inquiries/"+ownInquiry.id+"/quote");await managerPage.getByRole("heading",{name:"Quotation Workspace"}).waitFor();
    await prisma.salesTeamMember.delete({where:{managerId_memberId:{managerId:managerUser.id,memberId:salesUser.id}}});
    await managerPage.reload();assert.equal(await managerPage.getByRole("heading",{name:"Quotation Workspace"}).count(),0);await manager.close();
    const analyst=await roleContext(analystUser);const analystPage=await analyst.newPage();await analystPage.goto("/admin/analytics");await analystPage.getByRole("heading",{name:"Analytics",exact:true}).waitFor();
    assert.equal(await analystPage.getByRole("heading",{name:"Order Value"}).count(),0);
    const analystCsv=await (await analyst.request.get("/api/admin/analytics/export?format=csv")).text();assert.ok(!analystCsv.includes("Order Value") && !analystCsv.includes("73.00"));
    const analystXlsx=await analyst.request.get("/api/admin/analytics/export?format=xlsx");assert.equal(analystXlsx.status(),200);const analystBook=new ExcelJS.Workbook();await analystBook.xlsx.load(await analystXlsx.body());
    const analystRows=JSON.stringify(analystBook.worksheets.map(sheet=>sheet.getSheetValues()));assert.ok(!analystRows.includes("Order Value") && !analystRows.includes("Associated order value"));await analyst.close();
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
        await assertNoHorizontalOverflow(tab,label+" width "+width);
        if (!new URL(tab.url()).pathname.startsWith("/admin")) await assertPublicHeaderFits(tab, label+" width "+width);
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
    if (process.env.P25_CAPTURE_DIR) {
      for (const width of [390,768,1440]) {
        await page.setViewportSize({width,height:900}); await page.goto("/");
        await page.locator("main h1").first().waitFor();
        assert.equal(await page.locator(".gr-hero").count(),1,"V2 homepage hero");
        await capturePage(page,{path:path.join(process.env.P25_CAPTURE_DIR,`home-${width}.png`),fullPage:false});
        await page.goto("/products"); await page.locator("main h1").first().waitFor();
        await capturePage(page,{path:path.join(process.env.P25_CAPTURE_DIR,`catalog-${width}.png`),fullPage:false});
        await admin.setViewportSize({width,height:900}); await admin.goto("/admin");
        await admin.locator("main h1").first().waitFor();
        await capturePage(admin,{path:path.join(process.env.P25_CAPTURE_DIR,`admin-${width}.png`),fullPage:false});
      }
      await page.goto("/rfq");await page.locator("main h1").first().waitFor();
      await capturePage(page,{path:path.join(process.env.P25_CAPTURE_DIR,"rfq-1440.png"),fullPage:false});
    }
    await page.setViewportSize({width:390,height:844});
    await page.getByLabel("Open navigation menu").click();
    await page.getByRole("navigation",{name:"Mobile navigation"}).getByRole("link",{name:"Products",exact:true}).click();
    await page.waitForURL("**/products");
    assert.equal(await page.locator("header details[open]").count(),0);
    for (const route of ["/admin","/admin/products","/admin/customers","/admin/inquiries","/admin/work-queue","/admin/analytics","/admin/orders","/admin/system/users","/admin/contacts","/admin/leads","/admin/followups"]) {
      const res = await admin.goto(route);
      assert.match(res.headers()["x-robots-tag"],/noindex/);
      await admin.locator("main h1").first().waitFor();
      await responsive(admin,route);
      if (route === "/admin") {
        const cards = admin.getByRole("navigation", { name: "Admin modules" }).getByRole("link");
        const expectedModules = ["/admin/cpq", "/admin/inquiries?view=quotations", "/admin/customers", "/admin/inquiries", "/admin/orders", "/admin/work-queue", "/admin/products", "/admin/analytics"];
        await cards.last().waitFor({ state: "visible" });
        for (const [width, columns] of [[390, 1], [768, 2], [1440, 3]]) {
          await admin.setViewportSize({ width, height: 900 });
          const boxes = await cards.evaluateAll(links => links.map(link => {
            return { href: link.getAttribute("href"), x: link.offsetLeft, y: link.offsetTop, width: link.offsetWidth, height: link.offsetHeight };
          }));
          assertWorkspaceLayout(boxes, expectedModules, columns, width);
        }
        const metric=admin.getByRole("region",{name:"Inquiry statistics"});
        assert.deepEqual((await metric.getByRole("link").evaluateAll(nodes=>nodes.map(n=>n.getAttribute("href")))).sort(),["/admin/inquiries","/admin/inquiries?status=NEW","/admin/inquiries?status=QUOTED","/admin/inquiries?status=REVIEWING"].sort());
        assert.equal(await admin.locator("main").getByRole("button",{name:"Sign Out",exact:true}).count(),0);
        console.log("P25 ADMIN WORKSPACE: 8 destinations, scoped statistics and no duplicate sign out PASS");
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
    await page.goto(`/products?q=${encodeURIComponent(model)}`);
    await page.getByRole("heading", { name, exact: true }).waitFor();
    if (process.env.P11_CAPTURE_DIR) {
      for (const width of [390, 768, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        await capturePage(page,{ path: path.join(process.env.P11_CAPTURE_DIR, `catalog-synthetic-${width}.png`), fullPage: true });
      }
    }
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
    assert.ok(await withinBrowserBudget("main product image decode", 15000, () => image.evaluate(async img => { await img.decode(); return img.naturalWidth > 0; })));
    await page.getByRole("button", { name: "Enlarge product image" }).click();
    await page.getByRole("dialog").waitFor();
    assert.equal(await page.evaluate(() => document.body.style.overflow), "hidden");
    assert.equal(await page.getByRole("button", {name:/^Close/}).evaluate(el => document.activeElement === el), true);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({state:"hidden"});
    assert.equal(await page.getByRole("button", {name:"Enlarge product image"}).evaluate(el => document.activeElement === el), true);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "product detail width " + width);
      assert.ok(await image.evaluate(img => getComputedStyle(img).objectFit === "contain"));
    }
    const detailQuote = page.getByRole("link", { name: "Request a Quote →", exact: true });
    assert.ok((await detailQuote.getAttribute("href")).includes(`productId=${draft.id}`));
    await detailQuote.click();
    await page.waitForFunction(id => document.querySelector("#product")?.value === id, draft.id);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "mobile RFQ");
    for (const [field, value] of Object.entries({ company: "QA buyer", contact: "QA contact", country: "DE",
      email: "buyer@example.invalid", quantity: "3", application: "Browser workflow acceptance" })) {
      await page.locator(field === "application" ? "#application" : `[name="${field}"]`).fill(value);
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
      // FINAL_BUYER_FEEDBACK_DIAGNOSTICS
      serverOutput = "";
      const diagnostics = {
        version,
        expectedDecision: decision,
        pageErrors: 0,
        failedRequests: 0,
        actionRequests: 0,
        actionResponses: []
      };
      const isQuotationPost = request =>
        request.method() === "POST" &&
        ["/quotation", "/quotation/"].includes(new URL(request.url()).pathname);
      const onPageError = () => {
        diagnostics.pageErrors++;
      };
      const onRequest = request => {
        if (isQuotationPost(request)) diagnostics.actionRequests++;
      };
      const onRequestFailed = request => {
        if (isQuotationPost(request)) diagnostics.failedRequests++;
      };
      const onResponse = response => {
        if (isQuotationPost(response.request())) {
          diagnostics.actionResponses.push(response.status());
        }
      };
      page.on("pageerror", onPageError);
      page.on("request", onRequest);
      page.on("requestfailed", onRequestFailed);
      page.on("response", onResponse);
      try {
        await page.getByRole("button",{name:decision === "DECLINED" ? "Decline Quote" : "Accept Quote"}).click();
        await page.getByLabel("Confirmation code").fill(code);
        if (decision === "DECLINED") await page.getByLabel("Reason (optional)").fill("Delivery window");
        await page.getByRole("button",{name:"Confirm feedback"}).click();
        await page.getByRole("status").filter({hasText:"Feedback: " + decision}).waitFor();
        const saved = await prisma.quotationCustomerLink.findUniqueOrThrow({
          where: { revisionId: revision.id },
          select: {
            decision: true,
            decidedAt: true,
            confirmationHash: true,
            reason: true
          }
        });
        assert.equal(saved.decision, decision);
        assert.ok(saved.decidedAt);
        assert.equal(saved.confirmationHash, null);
        if (decision === "DECLINED") {
          assert.equal(saved.reason, "Delivery window");
        }
        console.log("BUYER FEEDBACK DATABASE VERIFIED:", decision);
      } catch (error) {
        const failures = [];
        const marker = "[Buyer feedback failure]";
        for (const line of serverOutput.split(/\r?\n/)) {
          const position = line.indexOf(marker);
          if (position < 0) continue;
          const json = line.slice(position + marker.length)
            .match(/\{[^{}]*\}/)?.[0];
          if (!json) continue;
          try {
            const parsed = JSON.parse(json);
            if (![
              "transaction-start", "request-budget", "decision-update",
              "revision-lookup", "mail-outbox", "audit-event", "commit"
            ].includes(parsed.phase)) continue;
            const safeCode = value =>
              typeof value === "string" &&
              /^(?:P[0-9]{4}|[0-9A-Z]{5})$/.test(value)
                ? value : null;
            failures.push({
              phase: parsed.phase,
              elapsedMs: Number(parsed.elapsedMs),
              prismaCode: safeCode(parsed.prismaCode),
              databaseCode: safeCode(parsed.databaseCode),
              category: [
                "transaction-expired", "deadlock", "timeout",
                "unique-constraint", "foreign-key", "connection", "other"
              ].includes(parsed.category) ? parsed.category : "unknown"
            });
          } catch {
            // Never print unfiltered server output.
          }
        }
        console.error("BUYER FEEDBACK SERVER SUMMARY", JSON.stringify({
          actionEntered: serverOutput.includes("[Buyer feedback] ENTERED"),
          actionCompleted: serverOutput.includes("[Buyer feedback] COMPLETED"),
          failures,
          prismaCodes: [...new Set(
            serverOutput.match(/\bP[0-9]{4}\b/g) ?? []
          )],
          serverActionNotFound:
            /failed to find server action|server action.{0,100}not found/i.test(serverOutput),
          transactionExpired:
            /transaction already closed|expired transaction/i.test(serverOutput),
          transactionStartTimeout:
            /unable to start a transaction|transaction start timeout/i.test(serverOutput),
          connectionFailure:
            /connection terminated|connection refused|connection reset/i.test(serverOutput),
          deadlock:
            /deadlock detected/i.test(serverOutput),
          typeError:
            /TypeError:/i.test(serverOutput),
          capturedLogCharacters: serverOutput.length
        }));
        try {
          const state = await prisma.quotationCustomerLink.findUnique({
            where: { revisionId: revision.id },
            select: {
              decision: true,
              decidedAt: true,
              deliveredAt: true,
              viewedAt: true,
              confirmationHash: true
            }
          });
          const statuses = await page.getByRole("status").allTextContents();
          console.error("BUYER FEEDBACK DIAGNOSTICS", JSON.stringify({
            ...diagnostics,
            databaseDecision: state?.decision ?? null,
            decisionRecorded: Boolean(state?.decidedAt),
            deliveryRecorded: Boolean(state?.deliveredAt),
            viewRecorded: Boolean(state?.viewedAt),
            confirmationPending: Boolean(state?.confirmationHash),
            confirmationCodeValidFormat: /^[a-f0-9]{32}$/.test(code),
            uiConfirmationFailed: statuses.some(value =>
              value.includes("Confirmation failed")),
            uiFeedbackError: statuses.some(value =>
              value.includes("Unable to record feedback")),
            uiUnavailable: statuses.some(value =>
              value.includes("Quotation unavailable")),
            uiLoading: statuses.some(value =>
              value.includes("Loading quotation"))
          }));
        } catch {
          console.error("BUYER FEEDBACK DIAGNOSTICS UNAVAILABLE");
        }
        throw error;
      } finally {
        page.off("pageerror", onPageError);
        page.off("request", onRequest);
        page.off("requestfailed", onRequestFailed);
        page.off("response", onResponse);
      }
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
    for (const [index, category] of ["robotic-arms", "collaborative-robots"].entries()) {
      const definition=await prisma.productAttributeDefinition.create({data:{category,key:`qa-selection-${index}`,label:`Synthetic range ${index}`,kind:"NUMBER",standardUnit:"mm",allowedUnits:["mm","cm"],options:[],filterable:true}});
      const item=await prisma.product.create({data:{name:`Synthetic selection ${index}`,modelCode:`QA-SELECTION-${index}`,slug:`qa-selection-${index}`,category,isPublished:true,isDemo:false}});
      await prisma.productAttributeValue.create({data:{productId:item.id,attributeId:definition.id,numberValue:"25"}});
      await page.goto(`/product-selection?category=${category}`);
      await page.getByLabel(`Synthetic range ${index} minimum (mm)`).fill("20");
      await page.getByRole("button",{name:"Find products"}).click();
      await page.getByRole("link",{name:new RegExp(`Synthetic selection ${index}`)}).waitFor();
      assert.equal(await page.getByRole("link",{name:new RegExp(`Synthetic selection ${1-index}`)}).count(),0);
      if (process.env.P11_CAPTURE_DIR) for (const width of [390,768,1440,1920]) {await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`selection ${width}`);await capturePage(page,{path:path.join(process.env.P11_CAPTURE_DIR,`selection-synthetic-${index}-${width}.png`),fullPage:true});}
    }
    for (const index of [1, 2]) await prisma.product.create({ data: { name:`Multi browser ${index}`, modelCode:`MULTI-BROWSER-${index}`, slug:`multi-browser-${index}`, category:"robotic-arms", isPublished:true, isDemo:false } });
    const filteredProduct=await prisma.product.findUniqueOrThrow({where:{slug:"multi-browser-1"}});
    await prisma.product.update({where:{id:filteredProduct.id},data:{applications:["Welding"]}});
    await prisma.productMetricValue.create({data:{productId:filteredProduct.id,key:"payloadKg",value:"12.5"}});
    await prisma.productMarket.create({data:{productId:filteredProduct.id,country:"DE"}});
    if (process.env.P11_CAPTURE_DIR) {
      await prisma.resourceArticle.create({data:{slug:"synthetic-resource-acceptance",title:"Synthetic guide",kind:"GUIDE",summary:"Synthetic test content",body:"Synthetic test content for visual acceptance.",author:"Test fixture",source:"",seoTitle:"Synthetic guide",seoDescription:"Synthetic test content",status:"PUBLISHED",publishedAt:new Date(),productId:filteredProduct.id}});
      const routes=[
        ["home",page,"/"],["products",page,"/products"],["detail",page,"/products/multi-browser-1"],["compare",page,`/compare-products?product=${filteredProduct.id}&product=${(await prisma.product.findUniqueOrThrow({where:{slug:"multi-browser-2"}})).id}`],["selection",page,"/product-selection"],["rfq",page,"/rfq"],["solutions",page,"/solutions"],["resources",page,"/resources"],["article",page,"/resources/synthetic-resource-acceptance"],
        ["admin-dashboard",admin,"/admin"],["admin-products",admin,"/admin/products"],["admin-crm",admin,"/admin/customers"],["admin-sales",admin,"/admin/inquiries"],["admin-analytics",admin,"/admin/analytics"],["admin-marketing",admin,"/admin/marketing/seo"],["admin-system",admin,"/admin/system/users"]
      ];
      const visualErrors=[];const reportError=error=>visualErrors.push(error.message);page.on("pageerror",reportError);admin.on("pageerror",reportError);
      try {for (const [label,target,url] of routes) {for(const width of [390,768,1440,1920]) {await target.setViewportSize({width,height:900});await target.goto(url,{waitUntil:"domcontentloaded"});await target.locator("main").first().waitFor();if(label==="home"){const failures=await withinBrowserBudget("legacy concept image readiness",20000,()=>target.evaluate(async()=>{const images=[...document.images].filter(image=>image.getAttribute("src")?.includes("concept"));await Promise.all(images.map(image=>{image.loading="eager";return image.decode().catch(()=>{});}));return images.filter(image=>!image.naturalWidth).length}));assert.equal(failures,0,"home concept image loading");}assert.ok(await target.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${label} overflow ${width}`);await capturePage(target,{path:path.join(process.env.P11_CAPTURE_DIR,`${label}-synthetic-${width}.png`),fullPage:true});}}assert.deepEqual(visualErrors,[]);} finally {page.off("pageerror",reportError);admin.off("pageerror",reportError);}
    }
    await page.goto("/products?q=MULTI-BROWSER");
    await page.getByRole("button",{name:/^Filters/}).click();
    await page.getByLabel("Minimum payload (kg)").fill("10");await page.getByLabel("Market country code").fill("DE");await page.getByLabel("Application",{exact:true}).fill("Weld");
    await page.getByRole("button",{name:"Apply",exact:true}).click();
    await page.getByRole("heading",{name:"Multi browser 1"}).waitFor();assert.equal(await page.getByRole("heading",{name:"Multi browser 2"}).count(),0);
    await page.getByRole("button",{name:/^Filters/}).click();
    for(const width of [390,768,1440,1920]) {await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`filter width ${width}`);if(process.env.P11_CAPTURE_DIR)await capturePage(page,{path:path.join(process.env.P11_CAPTURE_DIR,`filters-synthetic-${width}.png`),fullPage:true});}
    await page.goto("/products?q=MULTI-BROWSER");
    await page.getByRole("heading",{name:"Multi browser 1"}).waitFor();
    await page.getByRole("button",{name:"Add to inquiry list +"}).first().click();
    await page.getByRole("button",{name:"Add to inquiry list +"}).last().click();
    await page.getByRole("link",{name:"Inquiry list, 2 products"}).click();
    await page.getByRole("heading",{name:"Inquiry list"}).waitFor();
    await page.getByLabel("Quantity for Multi browser 1").fill("3");
    await page.getByLabel("Requirements for Multi browser 1").fill("Synthetic line requirement");
    await page.reload();
    assert.equal(await page.getByLabel("Requirements for Multi browser 1").inputValue(),"Synthetic line requirement");
    for (const width of [390, 768, 1440, 1920]) {
      await page.setViewportSize({width,height:900});
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `multi RFQ width ${width}`);
      if (process.env.P11_CAPTURE_DIR) await capturePage(page,{path:path.join(process.env.P11_CAPTURE_DIR,`multi-rfq-synthetic-${width}.png`),fullPage:true});
    }
    for(const [field,value] of Object.entries({company:"Multi QA buyer",contact:"Fixture",country:"DE",email:"multi@example.invalid",application:"Synthetic multi-line requirement"})) await page.locator(field === "application" ? "#application" : `[name="${field}"]`).fill(value);
    const multiRequest=page.waitForRequest(r=>r.url().endsWith("/api/inquiries")&&r.method()==="POST");
    await page.getByRole("button",{name:/Submit Inquiry/}).click();
    const multiKey=(await multiRequest).headers()["idempotency-key"];
    await page.getByText("Inquiry received",{exact:true}).waitFor();
    const multiInquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:multiKey},include:{items:true}});
    assert.equal(multiInquiry.items.length,2);
    assert.equal(multiInquiry.items.find(item=>item.modelSnapshot==="MULTI-BROWSER-1").requirements,"Synthetic line requirement");
    await admin.goto(`/admin/inquiries/${multiInquiry.id}`);
    await admin.getByText("Synthetic line requirement",{exact:true}).waitFor();
    await admin.goto(`/admin/inquiries/${multiInquiry.id}/quote`);
    await admin.locator('input[value="MULTI-BROWSER-1"]').first().waitFor();
    await admin.locator('input[value="MULTI-BROWSER-2"]').first().waitFor();
    await admin.getByLabel("Unit Price").nth(0).fill("10.00");
    await admin.getByLabel("Unit Price").nth(1).fill("20.00");
    await admin.getByRole("button",{name:"Save Draft"}).click();
    await admin.waitForFunction(()=>document.body.innerText.includes("Draft saved"));
    const multiQuote=await prisma.quotation.findUniqueOrThrow({where:{inquiryId:multiInquiry.id},include:{lines:true}});
    assert.equal(multiQuote.lines.length,2);
    assert.deepEqual(multiQuote.lines.map(line=>Number(line.unitPrice)).sort((a,b)=>a-b),[10,20]);
    await admin.goto("/admin/marketing/seo");
    await admin.getByRole("button",{name:"Check pages"}).click();
    await admin.getByRole("button",{name:"Check pages"}).waitFor({state:"visible"});
    const productAudit=admin.getByRole("table").last();
    await productAudit.getByRole("link",{name:/\/products\/multi-browser-1/}).waitFor();
    assert.ok(!(await productAudit.innerText()).includes("Unable to inspect response"));
    // GR BILINGUAL ACCEPTANCE
    const localePage = await staff.newPage();
    const localeErrors = [];
    localePage.on("pageerror", error => {
      localeErrors.push(error.message);
    });
    localePage.on("console", message => {
      if (
        message.type() === "error" &&
        /hydrat/i.test(message.text())
      ) {
        localeErrors.push(message.text());
      }
    });
    const chinese = "\u7b80\u4f53\u4e2d\u6587";
    async function switchLanguage(name, expected) {
      await localePage.getByRole("button", {
        name, exact: true
      }).click();
      await localePage.waitForFunction(
        value => document.documentElement.lang === value,
        expected
      );
      await localePage.getByRole("button", {
        name, exact: true, pressed: true
      }).waitFor();
      assert.equal(
        await localePage.evaluate(
          () => localStorage.getItem("gr-locale")
        ),
        expected
      );
    }
    async function checkChineseHeading() {
      await localePage.locator("main h1").first().waitFor();
      await localePage.waitForFunction(() =>
        /[\u3400-\u9fff]/u.test(
          document.querySelector("main h1")?.textContent || ""
        )
      );
    }
    async function checkWidths(label) {
      for (const width of [390, 768, 1440, 1920]) {
        await localePage.setViewportSize({
          width, height: 900
        });
        await localePage.evaluate(() =>
          new Promise(resolve =>
            requestAnimationFrame(() =>
              requestAnimationFrame(resolve)
            )
          )
        );
        assert.ok(
          await localePage.evaluate(() =>
            document.documentElement.scrollWidth <= innerWidth
          ),
          label + " overflow " + width
        );
        if (!new URL(localePage.url()).pathname.startsWith("/admin")) {
          await assertPublicHeaderFits(localePage,label+" "+width);
          if(width>=1280) await assertCompactMenu(localePage,label+" "+width);
        }
      }
    }
    try {
      await localePage.setViewportSize({
        width: 1440, height: 900
      });
      await localePage.goto("/");
      await localePage.locator("main h1").first().waitFor();
      await switchLanguage("English", "en");
      const englishHeading =
        await localePage.locator("main h1").first().innerText();
      await switchLanguage(chinese, "zh-CN");
      await checkChineseHeading();
      assert.notEqual(
        await localePage.locator("main h1").first().innerText(),
        englishHeading
      );
      await checkWidths("Chinese homepage");
      console.log("PASS: public language switch");
      await localePage.reload();
      await checkChineseHeading();
      assert.equal(
        await localePage.evaluate(
          () => document.documentElement.lang
        ),
        "zh-CN"
      );
      console.log("PASS: locale persists after reload");
      await localePage.goto("/products");
      await checkChineseHeading();
      await checkWidths("Chinese catalog");
      console.log("PASS: public navigation preserves locale");
      await localePage.goto("/admin/orders");
      await checkChineseHeading();
      await checkWidths("Chinese admin orders");
      console.log("PASS: public and admin share locale");
      const statusSelect = localePage.locator("select").filter({
        has: localePage.locator('option[value="CONFIRMED"]')
      });
      await statusSelect.selectOption("CONFIRMED");
      const chineseOption = await statusSelect
        .locator("option:checked").innerText();
      assert.match(chineseOption, /[\u3400-\u9fff]/u);
      await switchLanguage("English", "en");
      assert.equal(
        await statusSelect.inputValue(),
        "CONFIRMED"
      );
      const englishOption = await statusSelect
        .locator("option:checked").innerText();
      assert.notEqual(chineseOption, englishOption);
      assert.equal(
        await statusSelect.evaluate(
          el => new FormData(el.form).get(el.name)
        ),
        "CONFIRMED"
      );
      console.log("PASS: translated options preserve business values");
      await localePage.reload();
      await localePage.getByRole("button", {
        name: "English", exact: true, pressed: true
      }).waitFor();
      assert.deepEqual(localeErrors, []);
      console.log("BILINGUAL ACCEPTANCE PASSED");
    } finally {
      await localePage.close();
    }

    // P23.4–5 real Chromium authoring and configured RFQ, using this existing isolated fixture.
    const cpqPage=await staff.newPage();await cpqPage.addInitScript(()=>localStorage.setItem("gr-locale","en"));const cpqBuyer=await browser.newContext({baseURL:base,viewport:{width:390,height:844}});
    await cpqBuyer.addInitScript(()=>{localStorage.setItem("gr-locale","en");localStorage.setItem("gr-traffic-consent","no");});
    const configuredBuyer=await cpqBuyer.newPage();
    try{
      console.log("CPQ BROWSER STEP: administrator overview and configuration authoring");
      await cpqPage.goto("/admin/cpq");await cpqPage.getByRole("heading",{name:"Configure, Price & Quote",exact:true}).waitFor();
      await cpqPage.goto("/admin/cpq/configurations");await cpqPage.getByRole("heading",{name:"New configuration version"}).waitFor();
      const configForm=cpqPage.locator("form").filter({has:cpqPage.locator('input[value="configuration.create"]')});
      await configForm.locator('select[name="productId"]').selectOption(filteredProduct.id);
      await configForm.locator('textarea[name="groups"]').fill("controller | Controller | 1 | 1");
      await configForm.locator('textarea[name="options"]').fill("advanced | controller | Advanced controller | 1 | 1\nbasic | controller | Standard controller | 1 | 1");
      await configForm.getByRole("button",{name:"Save draft",exact:true}).click();
      await cpqPage.getByText("Changes saved.",{exact:true}).waitFor();
      const cfg=await prisma.productConfiguration.findFirstOrThrow({where:{productId:filteredProduct.id,status:"DRAFT"}});
      await cpqPage.locator("article").filter({hasText:"MULTI-BROWSER-1"}).getByRole("button",{name:"Activate",exact:true}).click();
      await cpqPage.waitForFunction(()=>Array.from(document.querySelectorAll("article")).some(e=>e.textContent.includes("MULTI-BROWSER-1")&&e.textContent.includes("ACTIVE")));
      assert.equal((await prisma.productConfiguration.findUniqueOrThrow({where:{id:cfg.id}})).status,"ACTIVE");
      console.log("CPQ BROWSER STEP: price book draft and publication");
      await cpqPage.goto("/admin/cpq/price-books");await cpqPage.getByRole("heading",{name:"New price book version"}).waitFor();
      const bookForm=cpqPage.locator("form").filter({has:cpqPage.locator('input[value="book.create"]')});
      await bookForm.locator('select[name="configurationId"]').selectOption(cfg.id);
      await bookForm.locator('input[name="basePrice"]').fill("100.00");await bookForm.locator('input[name="effectiveFrom"]').fill(new Date(Date.now()-86400000).toISOString());
      await bookForm.locator('input[name="isPublic"]').check();await bookForm.locator('textarea[name="optionPrices"]').fill("advanced | 10.00\nbasic | 0.00");await bookForm.locator('textarea[name="tiers"]').fill("3 | 90.00");
      await bookForm.getByRole("button",{name:"Save draft",exact:true}).click();await cpqPage.getByText("Changes saved.",{exact:true}).waitFor();
      const book=await prisma.priceBook.findFirstOrThrow({where:{configurationId:cfg.id,status:"DRAFT"}});
      await cpqPage.locator("article").filter({hasText:"MULTI-BROWSER-1"}).getByRole("button",{name:"Activate",exact:true}).click();
      await cpqPage.waitForFunction(()=>Array.from(document.querySelectorAll("article")).some(e=>e.textContent.includes("MULTI-BROWSER-1")&&e.textContent.includes("ACTIVE")));
      assert.equal((await prisma.priceBook.findUniqueOrThrow({where:{id:book.id}})).status,"ACTIVE");
      console.log("CPQ BROWSER STEP: mobile configuration validation and public indicative total");
      // Synthetic image on the existing test product only.
      await prisma.product.update({where:{id:filteredProduct.id},data:{imageUrl:"/product-images/p25-showcase-arm.webp"}});
      await configuredBuyer.goto("/products/multi-browser-1");const panel=configuredBuyer.getByRole("region",{name:"Product configuration",exact:true});await panel.getByRole("heading",{name:"Configure your product"}).waitFor();
      const add=panel.getByRole("button",{name:"Add configuration to inquiry",exact:true});assert.equal(await add.isDisabled(),true);await panel.getByRole("checkbox",{name:"Advanced controller",exact:true}).check();
      await panel.getByLabel("Purchase quantity",{exact:true}).fill("3");
      await panel.getByText("Estimated total USD 300.00",{exact:true}).waitFor();
      await panel.getByLabel("Purchase quantity",{exact:true}).fill("0");
      assert.equal(await add.isDisabled(),true);
      assert.equal(await panel.getByText("Estimated total USD 300.00",{exact:true}).count(),0,"invalid quantity must hide stale estimate");
      await panel.getByLabel("Purchase quantity",{exact:true}).fill("3");
      await panel.getByRole("button",{name:"Check indicative price",exact:true}).click();await panel.getByText("Estimated total USD 300.00",{exact:true}).waitFor();
      await configuredBuyer.setViewportSize({width:1440,height:900});
      const summary=panel.locator(".gr-cpq-summary"),fields=panel.locator(".gr-cpq-fields");
      assert.equal(await summary.evaluate(el=>getComputedStyle(el).position),"sticky");
      assert.ok((await summary.boundingBox()).x>(await fields.boundingBox()).x,"configuration summary is on the right");
      if(process.env.P25_CAPTURE_DIR) {await panel.scrollIntoViewIfNeeded();await capturePage(configuredBuyer,{path:path.join(process.env.P25_CAPTURE_DIR,"cpq-1440.png"),fullPage:false});}
      assert.equal(await panel.locator(".gr-cpq-option[data-selected=true]").count(),1);
      const basicOption=panel.getByRole("checkbox",{name:"Standard controller",exact:true});
      assert.equal(await basicOption.isDisabled(),true,"group maximum must block incompatible selection");
      await configuredBuyer.setViewportSize({width:768,height:900});
      await panel.scrollIntoViewIfNeeded();
      await configuredBuyer.waitForFunction(()=>getComputedStyle(document.querySelector(".gr-cpq-summary")).position==="fixed");
      const pricingToggle=panel.getByRole("button",{name:/Pricing summary/});
      assert.equal(await pricingToggle.getAttribute("aria-expanded"),"false","tablet default collapsed");
      assert.ok((await summary.boundingBox()).height<=80,"collapsed summary must be compact");
      if(process.env.P25_CAPTURE_DIR) await capturePage(configuredBuyer,{path:path.join(process.env.P25_CAPTURE_DIR,"cpq-768-collapsed.png"),fullPage:false});
      await pricingToggle.click();assert.equal(await pricingToggle.getAttribute("aria-expanded"),"true");await add.waitFor({state:"visible"});
      assert.ok((await summary.boundingBox()).height<=900*.43,"expanded panel must not dominate viewport");
      assert.equal(await configuredBuyer.getByRole("button",{name:"Open AI chat"}).isVisible(),false,"assistant must not cover panel");
      if(process.env.P25_CAPTURE_DIR) await capturePage(configuredBuyer,{path:path.join(process.env.P25_CAPTURE_DIR,"cpq-768.png"),fullPage:false});
      await pricingToggle.click();assert.equal(await pricingToggle.getAttribute("aria-expanded"),"false");
      await configuredBuyer.setViewportSize({width:390,height:844});
      assert.equal(await summary.evaluate(el=>getComputedStyle(el).position),"static");
      if(process.env.P25_CAPTURE_DIR) {await summary.scrollIntoViewIfNeeded();await capturePage(configuredBuyer,{path:path.join(process.env.P25_CAPTURE_DIR,"cpq-390.png"),fullPage:false});}
      assert.equal(await add.evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(30, 64, 175)");
      assert.ok((await add.boundingBox()).height>=44);
      console.log("P25 APPROVED TOKENS + LIVE ESTIMATE + 1440/768/390 SUMMARY + MOBILE TOUCH PASS");
      assert.ok(await configuredBuyer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"CPQ mobile overflow");
      await add.click();await panel.getByText("Configuration saved to inquiry list.",{exact:true}).waitFor();await panel.getByRole("link",{name:"Open inquiry list",exact:true}).click();
      await configuredBuyer.getByText("Advanced controller × 1",{exact:true}).waitFor();
      for(const [field,value] of Object.entries({company:"Configured QA buyer",contact:"Fixture",country:"DE",email:"cpq-browser@example.invalid",application:"Synthetic configured purchase requirement"}))await configuredBuyer.locator(field==="application"?"#application":`[name="${field}"]`).fill(value);
      const cpqRequest=configuredBuyer.waitForRequest(r=>r.url().endsWith("/api/inquiries")&&r.method()==="POST");await configuredBuyer.getByRole("button",{name:/Submit Inquiry/}).click();const cpqKey=(await cpqRequest).headers()["idempotency-key"];
      await configuredBuyer.getByText("Inquiry received",{exact:true}).waitFor();const cpqInquiry=await prisma.inquiry.findUniqueOrThrow({where:{submissionKey:cpqKey},include:{items:{include:{cpqConfiguration:true}}}});assert.equal(cpqInquiry.items[0].cpqConfiguration.payload.selections[0].label,"Advanced controller");assert.equal(cpqInquiry.items[0].quantity,3);
      await cpqPage.goto(`/admin/inquiries/${cpqInquiry.id}`);await cpqPage.getByText("Advanced controller × 1",{exact:true}).waitFor();
      console.log("CPQ BROWSER STEP: sales creates server-priced configured draft");
      await cpqPage.goto(`/admin/inquiries/${cpqInquiry.id}/quote`);
      const draftPanel=cpqPage.getByRole("region",{name:"Configured quotation draft",exact:true});
      await draftPanel.getByRole("heading",{name:"Configured quotation draft",exact:true}).waitFor();
      await draftPanel.locator('select[name="incoterm"]').selectOption("DAP");
      await draftPanel.locator('input[name="deliveryPlace"]').fill("Berlin");
      await draftPanel.locator('input[name="leadTime"]').fill("30 days");
      await draftPanel.locator('input[name="paymentTerms"]').fill("30% deposit");
      await draftPanel.locator('input[name="validUntil"]').fill(new Date(Date.now()+86400000).toISOString().slice(0,10));
      await draftPanel.getByRole("button",{name:"Calculate and save draft",exact:true}).click();
      await draftPanel.getByText("Configured draft saved. Amounts below are the persisted server calculation.",{exact:true}).waitFor();
      await draftPanel.getByText("USD 300.00",{exact:true}).first().waitFor();
      const cpqQuote=await prisma.quotation.findUniqueOrThrow({where:{inquiryId:cpqInquiry.id},include:{cpqDraft:true,lines:{include:{cpqBinding:{include:{pricingSnapshot:true}}}}}});
      assert.equal(cpqQuote.status,"DRAFT");assert.ok(cpqQuote.cpqDraft.editToken);assert.equal(cpqQuote.lines.length,1);assert.equal(cpqQuote.lines[0].cpqBinding.pricingSnapshot.total.toFixed(2),"300.00");
      await cpqPage.goto(`/admin/inquiries/${cpqInquiry.id}/quote/review`);
      await cpqPage.getByRole("link",{name:"Open configured draft",exact:true}).waitFor();
      await cpqPage.getByRole("button",{name:"Mark as Ready",exact:true}).click();await cpqPage.getByText("Quotation ready for independent approval.",{exact:true}).waitFor();
      const originalRevision=await prisma.quotationRevision.findFirstOrThrow({where:{quotationId:cpqQuote.id},orderBy:{version:"desc"}});assert.equal(originalRevision.snapshot.cpqCommercial.totals.total,"300.00");
      // Use the actual requester/reviewer forms and independent authenticated users.
      await prisma.user.update({where:{id:user.id},data:{quotationApprovalRole:"REQUESTER"}});
      const reviewerPassword=randomUUID(),reviewer=await prisma.user.create({data:{id:randomUUID(),name:"CPQ reviewer",email:`${randomUUID()}@example.invalid`,role:"admin",emailVerified:true,quotationApprovalRole:"REVIEWER"}});
      await prisma.account.create({data:{id:randomUUID(),userId:reviewer.id,accountId:reviewer.id,providerId:"credential",password:await hashPassword(reviewerPassword)}});
      const reviewerContext=await browser.newContext({baseURL:base});
      try{
        const reviewerLogin=await reviewerContext.request.post("/api/auth/sign-in/email",{headers:{origin:base},data:{email:reviewer.email,password:reviewerPassword}});assert.ok(reviewerLogin.ok());
        const reviewerPage=await reviewerContext.newPage();await reviewerPage.addInitScript(()=>localStorage.setItem("gr-locale","en"));
        const quoteBase=`/admin/inquiries/${cpqInquiry.id}/quote`;
        async function approveCurrent(){
          await cpqPage.goto(`${quoteBase}/approval`);await cpqPage.locator('input[name="internalOnly"]').check();await cpqPage.getByRole("button",{name:"Submit Approval Request",exact:true}).click();await cpqPage.getByText("Internal approval requested.",{exact:true}).waitFor();
          await reviewerPage.goto(`${quoteBase}/approval`);await reviewerPage.locator('input[name="checkedVersion"]').check();await reviewerPage.locator('input[name="checkedScope"]').check();await reviewerPage.locator('textarea[name="decisionNote"]').fill("Commercial terms and pricing reviewed.");await reviewerPage.getByRole("button",{name:"Approve Internally",exact:true}).click();await reviewerPage.getByText("Internal approval recorded.",{exact:true}).waitFor();
          await cpqPage.goto(`${quoteBase}/approval`);const article=cpqPage.locator("article").filter({has:cpqPage.getByRole("button",{name:"Generate new customer link"})}).first();await article.getByText("Generate new customer link").click();const url=await article.getByLabel("Customer quotation link").inputValue();await article.getByRole("checkbox").check();await article.getByText("Issue separate confirmation code").click();const code=await article.getByLabel("Buyer confirmation code").inputValue();return {url,code};
        }
        const old=await approveCurrent();await configuredBuyer.goto(old.url);await configuredBuyer.getByText("Total USD 300.00",{exact:true}).waitFor();
        await cpqPage.goto(`${quoteBase}/review`);await cpqPage.getByRole("button",{name:"Reopen Draft",exact:true}).click();await cpqPage.getByText("Draft reopened; prior customer links revoked.",{exact:true}).waitFor();
        assert.ok((await prisma.quotationCustomerLink.findUniqueOrThrow({where:{revisionId:originalRevision.id}})).revokedAt);
        assert.equal((await cpqBuyer.request.post("/api/quotation/pdf",{headers:{authorization:"Bearer "+new URL(old.url).hash.slice(1)}})).status(),404);
        await cpqPage.goto(quoteBase);await draftPanel.locator('input[name^="override:"]').fill("100.00");await draftPanel.locator('input[name="overrideShipping"]').fill("20.00");await draftPanel.locator('input[name="overrideTax"]').fill("10.00");await draftPanel.locator('textarea[name="overrideReason"]').fill("Negotiated freight and tax fixture");await draftPanel.getByRole("button",{name:"Save manual quotation",exact:true}).click();await draftPanel.getByText("Configured draft saved. Amounts below are the persisted server calculation.",{exact:true}).waitFor();await draftPanel.getByText("USD 330.00",{exact:true}).waitFor();
        await cpqPage.goto(`${quoteBase}/review`);await cpqPage.getByRole("button",{name:"Mark as Ready",exact:true}).click();await cpqPage.getByText("Quotation ready for independent approval.",{exact:true}).waitFor();
        const revision=await prisma.quotationRevision.findFirstOrThrow({where:{quotationId:cpqQuote.id},orderBy:{version:"desc"}});assert.equal(revision.version,2);assert.equal(revision.snapshot.cpqCommercial.totals.total,"330.00");assert.equal(await prisma.quotationApproval.count({where:{revisionId:revision.id}}),0);
        const delivery=await approveCurrent();await configuredBuyer.goto(delivery.url);await configuredBuyer.getByText("Total USD 330.00",{exact:true}).waitFor();assert.ok(!(await configuredBuyer.locator("body").innerText()).includes("Negotiated freight and tax fixture"));
        const download= configuredBuyer.waitForEvent("download");await configuredBuyer.getByRole("button",{name:"Download PDF"}).click();const pdf=path.join(dir,"configured-final.pdf");await (await download).saveAs(pdf);const text=execFileSync("python",["-c","from pypdf import PdfReader; import sys; print(' '.join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))",pdf],{encoding:"utf8"});for(const field of ["330.00","Freight","Tax"])assert.ok(text.includes(field),"CPQ PDF field "+field);assert.ok(!text.includes("Negotiated freight and tax fixture"));
        await configuredBuyer.getByRole("button",{name:"Accept Quote",exact:true}).click();await configuredBuyer.getByLabel("Confirmation code").fill(delivery.code);await configuredBuyer.getByRole("button",{name:"Confirm feedback"}).click();await configuredBuyer.getByRole("status").filter({hasText:"Feedback: ACCEPTED"}).waitFor();
        const {getAnalytics}=createRequire(import.meta.url)("../lib/analytics.ts");
        const analyticsQuery={product:filteredProduct.id};const analyticsOptions={viewer:{id:user.id,role:"admin"}};
        const beforeOrder=await getAnalytics(analyticsQuery,analyticsOptions);
        await cpqPage.goto(`/admin/inquiries/${cpqInquiry.id}`);await cpqPage.getByLabel("Customer PO number").fill("CPQ-PO-1");await cpqPage.getByRole("button",{name:"Confirm order",exact:true}).click();await cpqPage.getByLabel("Shipment reference").waitFor();
        const afterOrder=await getAnalytics(analyticsQuery,analyticsOptions);
        const cents=values=>BigInt((values.find(v=>v.startsWith("USD "))??"USD 0.00").slice(4).replace(".",""));
        assert.equal(cents(afterOrder.amounts)-cents(beforeOrder.amounts),33000n);assert.equal(cents(afterOrder.productAmounts)-cents(beforeOrder.productAmounts),30000n);
        const order=await prisma.salesOrder.findUniqueOrThrow({where:{quotationId:cpqQuote.id}});assert.equal(order.version,2);assert.equal((await prisma.quotationRevision.findUniqueOrThrow({where:{id:originalRevision.id}})).snapshot.cpqCommercial.totals.total,"300.00");
        console.log("P23 CPQ CHROMIUM FROZEN REVISION + INDEPENDENT APPROVAL + REOPEN + REVOKED LINK + MANUAL PRICE + PDF + ACCEPTED ORDER PASS");
      }finally{await reviewerContext.close();}
      const draftGuest=await cpqBuyer.request.get(`/admin/inquiries/${cpqInquiry.id}/quote`,{maxRedirects:0});assert.ok(!(await draftGuest.text()).includes("Calculate and save draft"));
      console.log("P23 CHROMIUM CONFIGURED DRAFT + PERSISTED PRICE + COMMERCIAL REVIEW + GUEST DENIAL PASS");
      await cpqPage.goto("/admin/cpq/audit");await cpqPage.getByText(/configuration\.create/).first().waitFor();
      const denied=await cpqBuyer.request.get("/admin/cpq/customer-agreements",{maxRedirects:0});const deniedBody=await denied.text();assert.ok(!deniedBody.includes("New customer agreement"));
      console.log("P23.4–5 CHROMIUM ADMIN FORMS + PUBLIC CONFIGURATOR + MOBILE + RFQ PERSISTENCE + GUEST DENIAL PASS");
    }finally{await withinBrowserBudget("close configured buyer",15000,()=>configuredBuyer.close(),true);await withinBrowserBudget("close CPQ buyer",15000,()=>cpqBuyer.close(),true);await withinBrowserBudget("close CPQ staff page",15000,()=>cpqPage.close(),true);}

    // This is a business assertion, not an optional screenshot action.
    await withinBrowserBudget("quotation and inquiry shortcuts", 60000, async () => {
      await admin.goto("/admin/inquiries?view=quotations",{waitUntil:"domcontentloaded",timeout:30000});
      await admin.getByRole("heading",{name:"Quotations",exact:true}).waitFor({timeout:15000});
      assert.ok(await admin.getByRole("link",{name:"Open quotation",exact:true}).count()>0);
      await admin.goto("/admin/inquiries?status=NEW",{waitUntil:"domcontentloaded",timeout:30000});
      await admin.getByRole("heading",{name:"Inquiry Management",exact:true}).waitFor({timeout:15000});
      console.log("P25 QUOTATION SHORTCUT PASS");
    }, true);

  } finally {
    try {
      try { if (browser) await withinBrowserBudget("browser connection close",15000,()=>browser.close(),true); }
      finally { if (browserServer) await withinBrowserBudget("browser server close",15000,()=>browserServer.close(),true); }
    } finally { stop(); registerCleanup(undefined); console.log("P25 OWNED BROWSER FIXTURE CLEANUP PASS"); }
  }
}
