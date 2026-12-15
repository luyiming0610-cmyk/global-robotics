"use client";
import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { T, Label, t, useLanguage } from "@/components/i18n/LanguageProvider";

import { useEffect, useRef, useState } from "react";
import { siteConfig } from "@/config/site";

type Audit = {
  path: string;
  title: string;
  description: string;
  h1: number;
  canonical: string;
  robots: string;
  missingAlt: number;
  structured: string;
  structuredIssues: string[];
  links: number;
  targets: string[];
  brand: string;
  indexable?: boolean;
  facts?: string[];
  error?: string;
};

type LinkDiagnostic = {
  sourcePath: string;
  targetPath: string;
  outcome: "ok" | "broken" | "redirect" | "server_error" | "disallowed_private" | "unverified";
  statusCode: number | null;
};

async function readHtml(path: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(path, { signal, redirect: "manual", cache: "no-store" });
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get("content-type")?.includes("text/html")
  ) {
    throw new Error("Page unavailable");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let html = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 1_000_000) throw new Error("Page too large");
      html += decoder.decode(part.value, { stream: true });
    }
    return html + decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function isIsoDate(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function inspect(path: string, html: string, configuredOrigin?: string): Audit {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const scripts = [...doc.querySelectorAll('script[type="application/ld+json"]')];
  let valid = 0;
  let brandMismatch = 0;
  const structuredIssues: string[] = [];

  for (const script of scripts) {
    try {
      const data: unknown = JSON.parse(script.textContent ?? "");
      const queue: unknown[] = Array.isArray(data) ? [...data] : [data];
      while (queue.length) {
        const entry = queue.pop();
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          structuredIssues.push("Non-object JSON-LD entry");
          continue;
        }
        const entity = entry as Record<string, unknown>;
        if (Array.isArray(entity["@graph"])) queue.push(...entity["@graph"]);
        if (!entity["@type"]) {
          if (!Array.isArray(entity["@graph"])) {
            structuredIssues.push("Missing @type");
          }
          continue;
        }
        if (entity["@context"] !== undefined) {
          const ctx = String(entity["@context"]);
          if (!ctx.includes("schema.org")) {
            structuredIssues.push("Unexpected @context");
          }
        }
        const types = Array.isArray(entity["@type"]) ? entity["@type"] : [entity["@type"]];
        if (types.some((type) => typeof type !== "string")) {
          structuredIssues.push("Invalid @type");
          continue;
        }
        valid++;
        if (types.includes("Organization")) {
          if (typeof entity.name !== "string" || !entity.name.trim()) {
            structuredIssues.push("Organization missing name");
          } else if (entity.name.trim().toLowerCase() !== siteConfig.brandName.toLowerCase()) {
            brandMismatch++;
          }
          if (configuredOrigin && typeof entity.url === "string" && entity.url) {
            try {
              if (
                new URL(entity.url, window.location.origin).origin !==
                new URL(configuredOrigin).origin
              )
                structuredIssues.push("Organization url origin mismatch");
            } catch {
              structuredIssues.push("Invalid Organization url");
            }
          }
        }
        if (types.includes("Product")) {
          if (typeof entity.name !== "string" || !entity.name.trim()) {
            structuredIssues.push("Product missing name");
          }
          const brand = entity.brand as Record<string, unknown> | undefined;
          if (
            brand &&
            typeof brand === "object" &&
            typeof brand.name === "string" &&
            brand.name.trim().toLowerCase() !== siteConfig.brandName.toLowerCase()
          ) {
            brandMismatch++;
          }
        }
        if (types.includes("Article")) {
          if (typeof entity.headline !== "string" || !entity.headline.trim()) {
            structuredIssues.push("Article missing headline");
          }
          if (typeof entity.description !== "string" || !entity.description.trim()) {
            structuredIssues.push("Article missing description");
          }
          const author = entity.author as Record<string, unknown> | undefined;
          if (
            !author ||
            typeof author !== "object" ||
            typeof author.name !== "string" ||
            !author.name.trim()
          ) {
            structuredIssues.push("Article missing author.name");
          }
          if (!isIsoDate(entity.dateModified)) {
            structuredIssues.push("Article missing valid dateModified");
          }
        }
      }
    } catch {
      structuredIssues.push("Malformed JSON-LD");
    }
  }

  const links = [...doc.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((link) => {
    try {
      return (
        new URL(link.getAttribute("href")!, new URL(path, window.location.origin)).origin ===
        window.location.origin
      );
    } catch {
      return false;
    }
  });

  return {
    path,
    title: doc.title.trim(),
    description:
      doc.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() ?? "",
    h1: doc.querySelectorAll("h1").length,
    canonical: doc.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "",
    robots: doc.querySelector('meta[name="robots"]')?.getAttribute("content") ?? "",
    missingAlt: doc.querySelectorAll("img:not([alt])").length,
    structured:
      scripts.length === 0
        ? "Missing JSON-LD"
        : structuredIssues.length
          ? `${structuredIssues.length} issues`
          : `${valid} valid types`,
    structuredIssues,
    brand: brandMismatch ? `${brandMismatch} mismatch` : "No mismatch found",
    links: links.length,
    targets: [
      ...new Set(
        links.map(
          (link) =>
            new URL(link.getAttribute("href")!, new URL(path, window.location.origin)).pathname,
        ),
      ),
    ],
  };
}

export default function SeoAudit({ origin }: { origin?: string }) {
  const { locale } = useLanguage();
  const [rows, setRows] = useState<Audit[]>([]);
  const [linkDiagnostics, setLinkDiagnostics] = useState<LinkDiagnostic[]>([]);
  const [linksChecked, setLinksChecked] = useState(0);
  const [sitemap, setSitemap] = useState<string>("");
  const [sitemapMissing, setSitemapMissing] = useState<string[]>([]);
  const [sitemapExtra, setSitemapExtra] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const [total, setTotal] = useState(0);
  const [auditError, setAuditError] = useState("");

  async function scan() {
    const current = new AbortController();
    controller.current = current;
    setRunning(true);
    setRows([]);
    setLinkDiagnostics([]);
    setLinksChecked(0);
    setSitemap("");
    setSitemapMissing([]);
    setSitemapExtra([]);
    setTotal(0);
    setAuditError("");
    const scanned: Audit[] = [];
    const manifest: string[] = [];
    const nonIndexable = new Set<string>();

    try {
      let offset = 0;
      let expectedTotal: number | null = null;
      do {
        const response = await fetch(`/api/admin/marketing/seo/manifest?offset=${offset}`, {
          cache: "no-store",
          signal: AbortSignal.any([current.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error("Unable to load public page inventory");
        const batch = (await response.json()) as {
          paths: string[];
          facts: Record<string, string[]>;
          notIndexable: string[];
          total: number;
          next: number | null;
        };
        if (
          !Array.isArray(batch.paths) ||
          batch.paths.length > 20 ||
          !Number.isSafeInteger(batch.total) ||
          batch.total < 0 ||
          (expectedTotal !== null && expectedTotal !== batch.total)
        ) {
          throw new Error("Public page inventory changed; restart the audit");
        }
        expectedTotal = batch.total;
        setTotal(batch.total);
        if (batch.paths.some((path) => !/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)?)?$/.test(path))) {
          throw new Error("Invalid public page path");
        }
        manifest.push(...batch.paths);
        for (const path of batch.notIndexable ?? []) nonIndexable.add(path);

        let index = 0;
        async function inspectBatch() {
          while (index < batch.paths.length && !current.signal.aborted) {
            const path = batch.paths[index++];
            let row: Audit;
            try {
              row = inspect(
                path,
                await readHtml(path, AbortSignal.any([current.signal, AbortSignal.timeout(8000)])),
                origin,
              );
              row.facts = batch.facts?.[path] ?? [];
              row.indexable = !(batch.notIndexable ?? []).includes(path);
            } catch {
              row = {
                path,
                title: "",
                description: "",
                h1: 0,
                canonical: "",
                robots: "",
                missingAlt: 0,
                structured: "",
                structuredIssues: [],
                links: 0,
                targets: [],
                brand: "",
                error: "Unable to inspect response",
              };
            }
            if (!current.signal.aborted) {
              scanned.push(row);
              setRows((previous) => [...previous, row]);
            }
          }
        }
        await Promise.all([inspectBatch(), inspectBatch(), inspectBatch()]);
        if (batch.next === null) break;
        if (!Number.isSafeInteger(batch.next) || batch.next <= offset || batch.paths.length === 0) {
          throw new Error("Invalid public page inventory cursor");
        }
        offset = batch.next;
      } while (!current.signal.aborted);

      if (current.signal.aborted) return;
      if (new Set(manifest).size !== manifest.length || manifest.length !== expectedTotal) {
        throw new Error("Public page inventory changed; restart the audit");
      }

      const publicPaths = new Set([
        ...manifest,
        "/showcase",
        "/rfq",
        "/product-selection",
        "/compare-products",
      ]);
      const isAllowedPublic = (path: string) =>
        publicPaths.has(path) || /^\/(?:products|resources)\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path);
      const isPrivateOrDisallowed = (path: string) =>
        path.startsWith("/admin") || path.startsWith("/api");

      const allTargets = [...new Set(scanned.flatMap((row) => row.targets))];
      const targets = allTargets.filter(isAllowedPublic);
      const targetOutcome = new Map<
        string,
        { outcome: LinkDiagnostic["outcome"]; statusCode: number | null }
      >();

      for (const path of allTargets) {
        if (!isAllowedPublic(path)) {
          targetOutcome.set(path, {
            outcome: isPrivateOrDisallowed(path) ? "disallowed_private" : "unverified",
            statusCode: null,
          });
        }
      }

      let index = 0;
      let checked = 0;
      async function checkLinks() {
        while (index < targets.length && !current.signal.aborted) {
          const path = targets[index++];
          try {
            const response = await fetch(path, {
              method: "HEAD",
              redirect: "manual",
              cache: "no-store",
              signal: AbortSignal.any([current.signal, AbortSignal.timeout(4000)]),
            });
            if (
              response.status === 404 ||
              response.status === 410 ||
              (response.status >= 400 && response.status < 500)
            ) {
              targetOutcome.set(path, { outcome: "broken", statusCode: response.status });
            } else if (response.status >= 500) {
              targetOutcome.set(path, { outcome: "server_error", statusCode: response.status });
            } else if (response.status >= 300 && response.status < 400) {
              targetOutcome.set(path, { outcome: "redirect", statusCode: response.status });
            } else if (response.ok) {
              targetOutcome.set(path, { outcome: "ok", statusCode: response.status });
            } else {
              targetOutcome.set(path, { outcome: "unverified", statusCode: response.status });
            }
            checked++;
          } catch {
            targetOutcome.set(path, { outcome: "unverified", statusCode: null });
          }
        }
      }
      await Promise.all([checkLinks(), checkLinks(), checkLinks()]);

      const perLink: LinkDiagnostic[] = [];
      for (const row of scanned) {
        for (const targetPath of row.targets) {
          const res = targetOutcome.get(targetPath) ?? {
            outcome: "unverified" as const,
            statusCode: null,
          };
          perLink.push({
            sourcePath: row.path,
            targetPath,
            outcome: res.outcome,
            statusCode: res.statusCode,
          });
        }
      }

      const brokenCount = perLink.filter(
        (l) => l.outcome === "broken" || l.outcome === "disallowed_private",
      ).length;
      const serverErrors = [...targetOutcome.values()].filter(
        (v) => v.outcome === "server_error",
      ).length;
      const unknown = [...targetOutcome.values()].filter((v) => v.outcome === "unverified").length;

      if (!current.signal.aborted) {
        setLinkDiagnostics(perLink);
        setLinksChecked(checked);
      }

      try {
        const response = await fetch("/sitemap.xml", {
          signal: AbortSignal.any([current.signal, AbortSignal.timeout(8000)]),
          redirect: "manual",
          cache: "no-store",
        });
        if (!response.ok || !response.body) throw new Error("Unavailable");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = "";
        let size = 0;
        try {
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            size += part.value.byteLength;
            if (size > 5_000_000) throw new Error("Too large");
            text += decoder.decode(part.value, { stream: true });
          }
          text += decoder.decode();
        } finally {
          await reader.cancel().catch(() => {});
        }
        const xml = new DOMParser().parseFromString(text, "application/xml");
        if (xml.querySelector("parsererror")) throw new Error("Invalid XML");
        const entries = [...xml.querySelectorAll("url > loc")].map((item) =>
          (item.textContent ?? "").trim(),
        );
        const urls = entries.flatMap((value) => {
          try {
            return [new URL(value)];
          } catch {
            return [];
          }
        });
        const paths = urls
          .filter((url) => !origin || url.origin === origin)
          .map((url) => url.pathname);
        const pathSet = new Set(paths);
        const inventory = new Set(manifest.filter((path) => !nonIndexable.has(path)));
        const missing = manifest.filter((path) => !nonIndexable.has(path) && !pathSet.has(path));
        const extra = paths.filter((path) => !inventory.has(path));
        const invalidUrls =
          entries.length -
          urls.length +
          urls.filter((url) => !!origin && url.origin !== origin).length;
        setSitemapMissing(missing);
        setSitemapExtra(extra);
        setSitemap(
          `Sitemap: ${missing.length} missing, ${extra.length + invalidUrls} extra or invalid, ${entries.length - new Set(entries).size} duplicates; links: ${brokenCount} broken/disallowed, ${serverErrors} server errors, ${unknown} unverified`,
        );
      } catch {
        if (!current.signal.aborted) {
          setSitemap(
            `Sitemap unavailable or invalid; links: ${brokenCount} broken/disallowed, ${serverErrors} server errors, ${unknown} unverified`,
          );
        }
      }
    } catch (error) {
      if (!current.signal.aborted)
        setAuditError(error instanceof Error ? error.message : "Audit failed");
    } finally {
      if (!current.signal.aborted) setRunning(false);
    }
  }

  const titles = new Map<string, string[]>();
  const descriptions = new Map<string, string[]>();
  for (const row of rows) {
    if (row.title) {
      const k = row.title.toLowerCase();
      titles.set(k, [...(titles.get(k) ?? []), row.path]);
    }
    if (row.description) {
      const k = row.description.toLowerCase();
      descriptions.set(k, [...(descriptions.get(k) ?? []), row.path]);
    }
  }
  const dupTitles = [...titles.entries()].filter(([, paths]) => paths.length > 1);
  const dupDescriptions = [...descriptions.entries()].filter(([, paths]) => paths.length > 1);
  const brokenOrDisallowedLinks = linkDiagnostics.filter(
    (item) =>
      item.outcome === "broken" ||
      item.outcome === "disallowed_private" ||
      item.outcome === "server_error",
  );
  const failedTargets = new Set(
    linkDiagnostics
      .filter((l) => l.outcome === "broken" || l.outcome === "disallowed_private")
      .map((l) => `${l.sourcePath}|${l.targetPath}`),
  );

  const effectiveOrigin = origin || (typeof window !== "undefined" ? window.location.origin : "");
  const issueCount =
    rows.reduce(
      (count, row) =>
        count +
        (row.error
          ? 1
          : Number(!row.title) +
            Number(!row.description) +
            Number(row.h1 !== 1) +
            Number(
              row.indexable !== false &&
                (!row.canonical ||
                  (!!effectiveOrigin && row.canonical !== effectiveOrigin + row.path)),
            ) +
            Number(row.indexable === false && !/noindex/i.test(row.robots)) +
            row.missingAlt +
            (row.structured === "Missing JSON-LD" ? 1 : row.structuredIssues.length) +
            Number(row.brand.includes("mismatch")) +
            (row.facts?.length ?? 0) +
            Number(!!row.title && (titles.get(row.title.toLowerCase())?.length ?? 0) > 1) +
            Number(
              !!row.description &&
                (descriptions.get(row.description.toLowerCase())?.length ?? 0) > 1,
            )),
      0,
    ) + brokenOrDisallowedLinks.length;

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">
          <T k="Public page checks" />
        </h2>
        <button
          type="button"
          disabled={running}
          onClick={scan}
          className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {running ? t("Checking…", locale) : t("Check pages", locale)}
        </button>
      </div>
      {(total > 0 || running) && (
        <p className="mt-4 text-sm">
          <AdminUiText k={"Pages:"} /> {total} <AdminUiText k={"total,"} /> {rows.length}{" "}
          <AdminUiText k={"scanned,"} /> {Math.max(0, total - rows.length)}{" "}
          <AdminUiText k={"remaining;"} /> {issueCount} <AdminUiText k={"issues"} />
        </p>
      )}
      {auditError && (
        <p className="mt-4 text-red-700" role="alert">
          {auditError}
        </p>
      )}
      {sitemap && (
        <p className="mt-4 text-sm" role="status">
          {sitemap}; {linksChecked} <AdminUiText k={"public links checked"} />
        </p>
      )}
      {(dupTitles.length > 0 ||
        dupDescriptions.length > 0 ||
        sitemapMissing.length > 0 ||
        sitemapExtra.length > 0) && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 space-y-2">
          {dupTitles.length > 0 && (
            <p>
              <AdminUiText k={"Duplicate titles across batches:"} />{" "}
              {dupTitles.map(([title, paths]) => `"${title}" (${paths.join(", ")})`).join("; ")}
            </p>
          )}
          {dupDescriptions.length > 0 && (
            <p>
              <AdminUiText k={"Duplicate descriptions across batches:"} />{" "}
              {dupDescriptions.map(([, paths]) => paths.join(", ")).join("; ")}
            </p>
          )}
          {sitemapMissing.length > 0 && (
            <p>
              <AdminUiText k={"Missing from sitemap:"} /> {sitemapMissing.join(", ")}
            </p>
          )}
          {sitemapExtra.length > 0 && (
            <p>
              <AdminUiText k={"Extra in sitemap:"} /> {sitemapExtra.join(", ")}
            </p>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto rounded-xl border bg-white">
          <table className="w-full min-w-[70rem] text-left text-sm">
            <thead>
              <tr>
                {[
                  "Page",
                  "Title",
                  "Description",
                  "H1",
                  "Canonical",
                  "Robots",
                  "Images without alt",
                  "JSON-LD",
                  "Brand",
                  "Internal links",
                  "Content & GEO",
                  "Severity",
                  "Action",
                ].map((label) => (
                  <th key={label} className="p-3">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const canonicalMismatch =
                  row.indexable !== false &&
                  (!row.canonical
                    ? "Missing"
                    : effectiveOrigin && row.canonical !== effectiveOrigin + row.path
                      ? "Mismatch"
                      : "Present");
                const hasBroken = row.targets.some((target) =>
                  failedTargets.has(`${row.path}|${target}`),
                );
                const titleDup =
                  !!row.title && (titles.get(row.title.toLowerCase())?.length ?? 0) > 1;
                const descDup =
                  !!row.description &&
                  (descriptions.get(row.description.toLowerCase())?.length ?? 0) > 1;
                return (
                  <tr key={row.path} className="border-t">
                    <th className="p-3">
                      <a className="text-blue-700" href={row.path} target="_blank">
                        {row.path} ↗
                      </a>
                    </th>
                    {row.error ? (
                      <td colSpan={12} className="p-3 text-red-700">
                        <Label value={row.error} />
                      </td>
                    ) : (
                      <>
                        <td className="max-w-48 break-words p-3">
                          {row.title || <T k="Missing" />}
                          {titleDup ? " · Duplicate" : ""}
                        </td>
                        <td className="p-3">
                          <Label
                            value={
                              row.description ? (descDup ? "Duplicate" : "Present") : "Missing"
                            }
                          />
                        </td>
                        <td className="p-3">{row.h1}</td>
                        <td className="p-3">
                          <Label
                            value={
                              row.indexable === false ? "Not indexed" : canonicalMismatch || ""
                            }
                          />
                        </td>
                        <td className="max-w-40 break-words p-3">
                          {row.robots || <FinalUiText k={"Not specified"} />}
                        </td>
                        <td className="p-3">{row.missingAlt}</td>
                        <td className="p-3" title={row.structuredIssues.join("; ")}>
                          <Label value={row.structured} />
                          {row.structuredIssues.length > 0 ? ` (${row.structuredIssues[0]})` : ""}
                        </td>
                        <td className="p-3">{row.brand}</td>
                        <td className="p-3">
                          {row.links}
                          {hasBroken ? " · Broken link" : ""}
                        </td>
                        <td className="p-3">{row.facts?.join(", ") || "OK"}</td>
                        <td className="p-3">
                          {!row.title ||
                          row.h1 !== 1 ||
                          (row.indexable !== false &&
                            (!row.canonical || canonicalMismatch === "Mismatch")) ||
                          row.structuredIssues.length > 0 ||
                          hasBroken
                            ? "High"
                            : !row.description ||
                                titleDup ||
                                descDup ||
                                row.missingAlt ||
                                row.brand.includes("mismatch") ||
                                !!row.facts?.length
                              ? "Review"
                              : "OK"}
                        </td>
                        <td className="p-3">
                          {row.path.startsWith("/products/") ? (
                            <a className="text-blue-700" href="/admin/products">
                              <AdminUiText k={"Products"} />
                            </a>
                          ) : row.path.startsWith("/resources/") ? (
                            <a className="text-blue-700" href="/admin/marketing/content">
                              <AdminUiText k={"Content"} />
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {linkDiagnostics.length > 0 && (
        <details
          className="mt-6 rounded-xl border bg-white p-4"
          open={brokenOrDisallowedLinks.length > 0}
        >
          <summary className="cursor-pointer font-semibold">
            <AdminUiText k={"Internal Link Diagnostics ("} />
            {linkDiagnostics.length} <AdminUiText k={"links checked ·"} />{" "}
            {brokenOrDisallowedLinks.length} <AdminUiText k={"issues)"} />
          </summary>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b">
                  <th className="p-2">
                    <T k="Source Page" />
                  </th>
                  <th className="p-2">
                    <T k="Target Path" />
                  </th>
                  <th className="p-2">
                    <T k="Outcome" />
                  </th>
                  <th className="p-2">
                    <T k="HTTP Status" />
                  </th>
                </tr>
              </thead>
              <tbody>
                {linkDiagnostics.map((item) => (
                  <tr key={`${item.sourcePath}|${item.targetPath}`} className="border-t">
                    <td className="p-2 font-mono">{item.sourcePath}</td>
                    <td className="p-2 font-mono">{item.targetPath}</td>
                    <td
                      className={`p-2 font-semibold ${item.outcome === "ok" ? "text-emerald-700" : item.outcome === "broken" || item.outcome === "disallowed_private" || item.outcome === "server_error" ? "text-red-700" : "text-amber-700"}`}
                    >
                      <Label value={item.outcome} />
                    </td>
                    <td className="p-2">{item.statusCode ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
