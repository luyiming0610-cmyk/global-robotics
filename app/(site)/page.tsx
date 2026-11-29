
import Hero from "@/components/home/Hero";

import { publicMetadata, structuredData, siteOrigin } from "@/lib/site-seo";
import { siteConfig } from "@/config/site";

export const metadata = publicMetadata("/", "Industrial Robotics and Automation", siteConfig.description);

export default function Home() {
  return (
    <main className="flex-1">
      <script type="application/ld+json" dangerouslySetInnerHTML={structuredData({ "@context":"https://schema.org","@type":"Organization",name:siteConfig.brandName,url:siteOrigin() })} />
      <Hero />
    </main>
  );
}
