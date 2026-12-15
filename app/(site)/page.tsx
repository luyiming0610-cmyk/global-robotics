import { T as UiText } from "@/components/i18n/LanguageProvider";
import Hero from "@/components/home/V2Hero";
import { T, type TranslationKey } from "@/components/i18n/LanguageProvider";
import FeaturedProducts from "@/components/home/FeaturedProducts";
import { Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import RevealObserver from "@/components/home/RevealObserver";
import { PRODUCT_CATEGORIES } from "@/types/product";

import { publicMetadata, structuredData, siteOrigin } from "@/lib/site-seo";
import { siteConfig } from "@/config/site";

export const metadata = publicMetadata(
  "/",
  "Industrial Robotics and Automation",
  siteConfig.description,
);

const categoryAssets: Record<string, string> = {
  "robotic-arms": "/robotics-concept-hero.webp",
  "mobile-robots": "/mobile-robot-concept.webp",
  "collaborative-robots": "/cobot-concept.webp",
  "machine-vision": "/vision-concept.webp",
  "automation-cells": "/automation-concept.webp",
};

const applications = [
  {
    title: "Automated Assembly & Machine Tending",
    src: "/automation-concept.webp",
    links: [
      { label: "Automation solutions →", href: "/solutions" },
      { label: "Automotive applications →", href: "/industries#automotive" },
    ],
  },
  {
    title: "Vision Inspection & Mobile Logistics",
    src: "/vision-concept.webp",
    links: [
      { label: "Machine vision →", href: "/products?category=machine-vision" },
      { label: "Mobile robotics →", href: "/products?category=mobile-robots" },
      { label: "View industries →", href: "/industries" },
    ],
  },
];

export default function Home() {
  const primaryCategories = PRODUCT_CATEGORIES.filter((c) =>
    ["robotic-arms", "mobile-robots"].includes(c.slug),
  );
  const secondaryCategories = PRODUCT_CATEGORIES.filter(
    (c) => !["robotic-arms", "mobile-robots"].includes(c.slug),
  );

  return (
    <main className="flex-1">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={structuredData({
          "@context": "https://schema.org",
          "@type": "Organization",
          name: siteConfig.brandName,
          url: siteOrigin(),
        })}
      />
      <style>{`@keyframes p11-reveal { from { opacity: .65; transform: translateY(16px) } to { opacity: 1; transform: translateY(0) } } @media (prefers-reduced-motion: no-preference) { .p11-revealed { animation: p11-reveal 600ms ease-out both } }`}</style>
      <Hero />
      <RevealObserver />
      <section data-p11-reveal className="mx-auto max-w-7xl px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <div>
          <h2 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
            <T k="Product Categories" />
          </h2>
          <div className="mt-10 grid gap-5 md:grid-cols-2">
            {primaryCategories.map((category) => (
              <Link
                key={category.slug}
                href={`/products?category=${category.slug}`}
                className="group relative flex min-h-72 items-end overflow-hidden rounded-[20px] bg-blue-50 p-7 text-white sm:min-h-96"
              >
                <Image
                  src={categoryAssets[category.slug]}
                  alt=""
                  fill
                  sizes="(max-width: 768px) 100vw, 50vw"
                  className="object-cover transition-transform duration-700 motion-safe:group-hover:scale-105"
                />
                <span className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/15 to-transparent" />
                <span className="relative text-2xl font-semibold">
                  <T k={category.label as TranslationKey} /> →
                </span>
                <span className="absolute right-3 top-3 bg-slate-950/70 px-2 py-1 text-xs">
                  <UiText k={"Concept visualization"} />
                </span>
              </Link>
            ))}
          </div>
          <div className="mt-6 grid gap-5 md:grid-cols-3">
            {secondaryCategories.map((category) => (
              <Link
                key={category.slug}
                href={`/products?category=${category.slug}`}
                className="group relative flex min-h-56 items-end overflow-hidden rounded-[20px] bg-blue-50 p-6 text-white"
              >
                <Image
                  src={categoryAssets[category.slug]}
                  alt=""
                  fill
                  sizes="(max-width: 768px) 100vw, 33vw"
                  className="object-cover transition-transform duration-700 motion-safe:group-hover:scale-105"
                />
                <span className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/20 to-transparent" />
                <span className="relative flex w-full items-center justify-between text-xl font-semibold">
                  <T k={category.label as TranslationKey} />
                  <span
                    aria-hidden="true"
                    className="transition-transform group-hover:translate-x-1"
                  >
                    ↗
                  </span>
                </span>
                <span className="absolute right-3 top-3 bg-slate-950/70 px-2 py-1 text-xs">
                  <UiText k={"Concept visualization"} />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>
      <Suspense fallback={<div className="mx-auto h-32 max-w-7xl" aria-busy="true" />}>
        <FeaturedProducts />
      </Suspense>
      <section data-p11-reveal className="bg-[#EFF6FF] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <div className="mx-auto max-w-7xl space-y-16">
          <h2 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
            <T k="Industrial Applications" />
          </h2>
          {applications.map((item, index) => (
            <div key={item.title} className="grid gap-10 md:grid-cols-2 md:items-center md:gap-20">
              <div
                className={`relative aspect-[4/3] overflow-hidden rounded-[20px] bg-blue-50 ${index % 2 === 1 ? "md:order-2" : ""}`}
              >
                <Image
                  src={item.src}
                  alt=""
                  fill
                  sizes="(max-width: 768px) 100vw, 50vw"
                  className="object-cover transition-transform duration-700 motion-safe:hover:scale-[1.03]"
                />
                <span className="absolute bottom-3 right-3 bg-slate-950/70 px-2 py-1 text-xs text-white">
                  <UiText k={"Concept visualization"} />
                </span>
              </div>
              <div className={index % 2 === 1 ? "md:order-1" : ""}>
                <h3 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">
                  {item.title}
                </h3>
                <div className="mt-6 flex flex-col gap-5 border-l-2 border-blue-600 pl-7 text-lg text-slate-700">
                  {item.links.map((link) => (
                    <Link key={link.href} href={link.href} className="hover:text-blue-700">
                      {link.label}
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section
        data-p11-reveal
        className="mx-auto grid max-w-7xl gap-12 px-5 py-20 sm:px-8 md:grid-cols-2 lg:px-10 lg:py-28"
      >
        <div>
          <h2 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
            <T k="Technical Information" />
          </h2>
          <Link
            href="/products"
            className="mt-7 inline-block font-semibold text-blue-700 hover:text-blue-900"
          >
            <UiText k={"Browse product specifications →"} />
          </Link>
        </div>
        <div>
          <h2 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
            <T k="Project Support" />
          </h2>
          <Link
            href="/contact"
            className="mt-7 inline-block font-semibold text-blue-700 hover:text-blue-900"
          >
            <UiText k={"Contact our team →"} />
          </Link>
        </div>
      </section>
      <section className="bg-[#EFF6FF] px-5 py-20 text-[#24364B] sm:px-8 lg:px-10">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-8">
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            <T k="Start a project inquiry" />
          </h2>
          <Link
            href="/rfq"
            className="rounded-xl bg-blue-600 px-7 py-4 font-semibold text-white transition-colors hover:bg-blue-700"
          >
            <UiText k={"Request a quote →"} />
          </Link>
        </div>
      </section>
    </main>
  );
}
