import Image from "next/image";
import Link from "next/link";
import { T } from "@/components/i18n/LanguageProvider";

export default function Hero() {
  return <section className="mx-auto grid max-w-7xl items-center gap-10 px-5 py-14 sm:px-8 lg:min-h-[640px] lg:grid-cols-[0.9fr_1.1fr] lg:gap-16 lg:px-10 lg:py-20">
    <div className="max-w-xl">
      <div className="mb-6 h-1 w-14 rounded bg-blue-500" />
      <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight text-[#24364B] sm:text-5xl lg:text-6xl"><T k="Industrial Robotics" /> <span className="text-blue-600"><T k="and Automation" /></span></h1>
      <div className="mt-9 flex flex-wrap gap-3">
        <Link href="/products" className="rounded-xl bg-blue-600 px-6 py-3.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"><T k="Product catalog" /> →</Link>
        <Link href="/rfq" className="rounded-xl border border-slate-200 bg-white px-6 py-3.5 text-sm font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50"><T k="Request a Quote" /></Link>
      </div>
    </div>
    <div className="relative aspect-[5/4] overflow-hidden rounded-[24px] bg-[#EFF6FF] shadow-[0_16px_48px_-32px_#64748b] lg:aspect-[6/5]">
      <Image src="/robotics-concept-hero.webp" alt="" fill loading="eager" fetchPriority="high" sizes="(max-width: 1024px) 100vw, 55vw" className="object-cover object-center" />
      <span className="absolute bottom-4 right-4 rounded-md bg-white/90 px-2 py-1 text-xs text-slate-600"><T k="Concept visualization" /></span>
    </div>
  </section>;
}
