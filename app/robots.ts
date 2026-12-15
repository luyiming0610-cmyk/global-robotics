import type { MetadataRoute } from "next";
import { siteOrigin } from "@/lib/site-seo";

export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();
  if (!origin) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/api/", "/quotation", "/rfq", "/showcase", "/*?*preview="],
    },
    sitemap: origin + "/sitemap.xml",
  };
}
