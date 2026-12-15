import { consumeBudget, subjectSlot } from "@/lib/request-budget";
import { prisma } from "@/lib/prisma";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { openQuotation, validToken } from "@/lib/quotation-delivery";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};
const escape = (text: string | number) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
let rendering = 0;

export async function POST(request: Request) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
    request.headers.get("Authorization") ?? "",
  )?.[1];
  if (!validToken(token)) return new Response(null, { status: 404, headers });
  const quote = await openQuotation(token, "PDF_RENDER");
  if (!quote) return new Response(null, { status: 404, headers });
  if (!(await consumeBudget(prisma, "pdf:" + subjectSlot(token), 12, 600).catch(() => false)))
    return new Response(null, { status: 429, headers: { ...headers, "Retry-After": "600" } });
  if (rendering >= 2) return new Response(null, { status: 429, headers });
  rendering++;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const executablePath = [
      process.env.CHROMIUM_PATH,
      chromium.executablePath(),
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    ].find((p) => p && existsSync(p));
    if (!executablePath) return new Response(null, { status: 503, headers });
    browser = await chromium.launch({
      executablePath,
      headless: true,
      chromiumSandbox: true,
      timeout: 20000,
    });
    deadline = setTimeout(() => {
      void browser?.close().catch(() => {});
    }, 20000);
    const page = await browser.newPage({ javaScriptEnabled: false });
    await page.route("**/*", (route) => route.abort());
    const rows = quote.lines
      .map(
        (line) =>
          `<tr><td>${escape(line.modelCode)}<br>${escape(line.description)}${line.requirements ? `<div style="white-space:pre-wrap">${escape(line.requirements)}</div>` : ""}</td><td>${line.quantity}</td><td>${escape(quote.currency)} ${escape(line.unitPrice ?? "—")}</td><td>${escape(line.amount)}</td></tr>`,
      )
      .join("");
    const terms = [
      ["Incoterm", quote.incoterm],
      ["Delivery place", quote.deliveryPlace],
      ["Lead time", quote.leadTime],
      ["Payment terms", quote.paymentTerms],
    ]
      .filter(([, v]) => v !== "Not specified")
      .map(([k, v]) => `<p><b>${k}</b> · ${escape(v)}</p>`)
      .join("");
    await page.setContent(`<!doctype html><meta charset="utf-8"><title>Quotation</title><style>
      @page{size:A4;margin:18mm}*{box-sizing:border-box}body{font:11pt/1.5 Arial,sans-serif;color:#102a43;overflow-wrap:anywhere}
      header{border-bottom:2px solid #2468ab;padding-bottom:14px}h1{font-size:23pt;margin:4px 0}p{margin:5px 0}
      table{width:100%;border-collapse:collapse;margin:24px 0}th,td{text-align:right;padding:9px 5px;border-bottom:1px solid #cad5df}
      th{background:#eaf1f8}td:first-child,th:first-child{text-align:left;width:45%}tr{break-inside:avoid}.total{text-align:right;font-size:14pt}
      </style><header><b>Global Robotics · Quotation</b><h1>${escape(quote.quotationNumber)}</h1>Version ${quote.version} · Valid through ${escape(quote.validUntil)}</header>
      <h3>${escape(quote.companyName)}</h3><p>${escape(quote.contactName)} · ${escape(quote.companyCountry)}</p>
      <table><thead><tr><th>Item</th><th>Quantity</th><th>Unit price</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="total"><b>Total ${escape(quote.subtotal)}</b></p>${terms}`);
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    if (!(await openQuotation(token, "PDF"))) return new Response(null, { status: 404, headers });
    const filename = quote.quotationNumber.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}-V${quote.version}.pdf"`,
      },
    });
  } catch {
    return new Response(null, { status: 503, headers });
  } finally {
    clearTimeout(deadline);
    try {
      await browser?.close();
    } finally {
      rendering--;
    }
  }
}
