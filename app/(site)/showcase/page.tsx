
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";

import { prisma } from "@/lib/prisma";

export const metadata: Metadata = {
  title: "Concept Showcase | Global Robotics",
  description:
    "Illustrative robotics and industrial automation concepts.",
  robots: {
    index: false,
    follow: false,
  },
};

// Explicit list of demonstration concepts permitted
// on this page. Draft records outside this list stay private.
// This is NOT commercial product publication.
const SHOWCASE_MODELS = [
  "GR-A06",
  "GR-AMR500",
  "GR-FLEXCELL",
  "GR-VISION",
];

async function ShowcaseContent() {
  await connection();

  const products = await prisma.product.findMany({
    where: {
      isDemo: true,
      isPublished: false,
      modelCode: {
        in: SHOWCASE_MODELS,
      },
    },
    select: {
      id: true,
      name: true,
      modelCode: true,
      category: true,
    },
    orderBy: {
      name: "asc",
    },
  });

  return (
    <main className="min-h-screen bg-[#F4F7FB]">
      <section className="relative overflow-hidden bg-[#102A43] text-white">
        <div className="absolute -right-24 -top-40 h-96 w-96 rounded-full border border-blue-400/20" />
        <div className="absolute right-12 top-20 h-64 w-64 rounded-full bg-blue-600/10 blur-3xl" />

        <div className="relative mx-auto max-w-7xl px-5 py-20 sm:px-6 lg:py-28">

          <h1 className="mt-6 max-w-4xl text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">
            Automation Concepts
          </h1>

          <p className="mt-7 max-w-2xl text-base leading-8 text-slate-300">
            Browse demonstration concepts covering
            industrial robotics, autonomous systems,
            machine vision and flexible automation.
          </p>

          <div className="mt-8 inline-flex rounded-lg border border-amber-400/30 bg-amber-400/10 px-5 py-3 text-sm font-medium text-amber-200">
            Concept demonstrations only — not verified
            commercial products.
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-14 sm:px-6 lg:py-20">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              TECHNOLOGY CONCEPTS
            </p>

            <h2 className="mt-3 text-3xl font-bold text-[#102A43]">
              Demonstration Gallery
            </h2>

            <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600">
              These records represent development
              examples. Specifications, imagery and
              commercial availability have not been
              independently verified.
            </p>
          </div>

          <Link
            href="/products"
            className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-[#102A43] hover:bg-slate-50"
          >
            View Commercial Catalog →
          </Link>
        </div>

        {products.length === 0 ? (
          <div className="mt-10 rounded-2xl border border-slate-200 bg-white p-10">
            <h3 className="text-xl font-bold text-[#102A43]">
              No Showcase Concepts Available
            </h3>

            <p className="mt-3 text-sm text-slate-600">
              No eligible demonstration records were
              found in the local database.
            </p>
          </div>
        ) : (
          <div className="mt-10 grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            {products.map((product, index) => (
              <article
                key={product.id}
                className="group overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-blue-300 hover:shadow-lg"
              >
                <div className="relative flex h-52 items-center justify-center overflow-hidden bg-gradient-to-br from-[#102A43] via-[#173D62] to-[#2563EB]">
                  <div className="absolute -right-12 -top-12 h-52 w-52 rounded-full border border-white/15" />
                  <div className="absolute -bottom-16 left-10 h-44 w-44 rounded-full border border-blue-300/20" />

                  <svg
                    viewBox="0 0 160 160"
                    fill="none"
                    className="relative h-32 w-32 text-blue-200/80"
                    aria-hidden="true"
                  >
                    <path
                      d="M80 10 137 43v74l-57 33-57-33V43L80 10Z"
                      stroke="currentColor"
                      strokeWidth="2"
                    />
                    <path
                      d="M80 37 113 56v48l-33 19-33-19V56l33-19Z"
                      stroke="currentColor"
                      strokeWidth="2"
                    />
                    <path
                      d="M47 56 80 76l33-20M80 76v47"
                      stroke="currentColor"
                      strokeWidth="2"
                    />
                    <circle
                      cx="80"
                      cy="76"
                      r="8"
                      fill="currentColor"
                    />
                  </svg>

                  <span className="absolute left-5 top-5 rounded-full border border-amber-300/40 bg-amber-300/15 px-3 py-1 text-xs font-bold text-amber-100">
                    DEMO / CONCEPT
                  </span>

                  <span className="absolute bottom-5 right-5 font-mono text-xs text-blue-100/70">
                    CONCEPT {String(index + 1).padStart(2, "0")}
                  </span>
                </div>

                <div className="p-7">
                  <p className="text-xs font-bold uppercase tracking-wider text-blue-600">
                    {product.category.replaceAll("-", " ")}
                  </p>

                  <h3 className="mt-3 text-xl font-bold text-[#102A43]">
                    {product.name}
                  </h3>

                  <p className="mt-2 font-mono text-sm text-blue-700">
                    {product.modelCode}
                  </p>

                  <p className="mt-5 text-sm leading-7 text-slate-600">
                    Illustrative automation concept
                    for software and website development.
                    Technical specifications are not
                    validated for commercial use.
                  </p>

                  <div className="mt-7 border-t border-slate-100 pt-5">
                    <span className="text-xs font-semibold text-amber-700">
                      Not available for direct purchase
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="bg-white">
        <div className="mx-auto grid max-w-7xl gap-8 px-5 py-16 sm:px-6 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
              HAVE A REAL AUTOMATION PROJECT?
            </p>

            <h2 className="mt-3 text-2xl font-bold text-[#102A43] sm:text-3xl">
              Discuss Your Technical Requirements
            </h2>

            <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600">
              Share your actual application and
              engineering requirements. Concept
              demonstrations do not represent a
              commercial offer or product availability.
            </p>
          </div>

          <Link
            href="/contact"
            className="inline-flex justify-center rounded-lg bg-blue-600 px-7 py-4 text-sm font-bold text-white hover:bg-blue-700"
          >
            Contact Global Robotics →
          </Link>
        </div>
      </section>
    </main>
  );
}

export default function ShowcasePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[60vh] bg-slate-50 px-6 py-24 text-center text-sm text-slate-500">
          Loading concept gallery...
        </div>
      }
    >
      <ShowcaseContent />
    </Suspense>
  );
}
