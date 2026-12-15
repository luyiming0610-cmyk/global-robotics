import type { Metadata } from "next";
import { siteConfig } from "@/config/site";

export function siteOrigin() {
  const raw = process.env.PUBLIC_SITE_ORIGIN;
  if (!raw) return undefined;
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("PUBLIC_SITE_ORIGIN must be an HTTPS origin.");
  return url.origin;
}

export const privateRobots = { index: false, follow: false };

export function publicMetadata(path: string, title: string, description: string): Metadata {
  const origin = siteOrigin();
  const url = origin && origin + path;
  return {
    title,
    description,
    robots: origin ? { index: true, follow: true } : privateRobots,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      type: "website",
      siteName: siteConfig.brandName,
      title,
      description,
      ...(url ? { url } : {}),
    },
  };
}

export function structuredData(data: Record<string, unknown>) {
  return { __html: JSON.stringify(data).replace(/</g, "\\u003c") };
}
