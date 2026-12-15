import { T } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { publicMetadata } from "@/lib/site-seo";

export const metadata = publicMetadata(
  "/contact",
  "Contact",
  "Product enquiries and custom automation project requirements.",
);

export default function Page() {
  return (
    <main className="flex-1 bg-white">
      <header className="bg-brand-navy text-white">
        <div className="mx-auto max-w-5xl px-5 py-14 sm:px-8">
          <h1 className="text-4xl font-bold tracking-tight">
            <T k="Contact" />
          </h1>
        </div>
      </header>
      <section className="mx-auto max-w-5xl space-y-6 px-5 py-12 leading-7 text-slate-700 sm:px-8">
        <h2 className="text-2xl font-bold text-brand-navy">
          <T k="Product and project enquiries" />
        </h2>
        <p className="max-w-2xl">
          <T k="Include the model, quantity and delivery destination. For a custom project, describe the workpiece, cycle time, available space and any safety requirements." />
        </p>
        <div className="flex flex-wrap items-center gap-6">
          <Link href="/rfq" className="rounded-lg bg-brand-blue px-6 py-3 font-semibold text-white">
            <T k="Request a quote" />
          </Link>
          <Link href="/products" className="font-semibold text-blue-700">
            <T k="Product catalog" />
          </Link>
          <Link href="/solutions" className="font-semibold text-blue-700">
            <T k="Automation solutions" />
          </Link>
        </div>
        <p className="max-w-2xl">
          <T k="An enquiry does not place an order. Availability and terms require supplier confirmation. Confirm equipment compatibility and safety requirements with a qualified engineer." />
        </p>
      </section>
    </main>
  );
}
