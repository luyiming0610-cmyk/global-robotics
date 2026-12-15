import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import { T } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { publicMetadata } from "@/lib/site-seo";

export const metadata = publicMetadata(
  "/about",
  "About Global Robotics",
  "Industrial robot selection, automation applications and purchasing enquiries.",
);

export default function Page() {
  return (
    <main className="flex-1 bg-white">
      <header className="bg-brand-navy text-white">
        <div className="mx-auto max-w-5xl px-5 py-14 sm:px-8">
          <h1 className="text-4xl font-bold tracking-tight">
            <T k="About Global Robotics" />
          </h1>
        </div>
      </header>
      <section className="mx-auto max-w-5xl space-y-6 px-5 py-12 leading-7 text-slate-700 sm:px-8">
        <p className="max-w-2xl text-lg">
          <T k="Global Robotics provides product information and handles purchasing enquiries for industrial robotics and automation equipment." />
        </p>
        <h2 className="text-2xl font-bold text-brand-navy">
          <T k="Equipment selection" />
        </h2>
        <p className="max-w-2xl">
          <T k="For a new installation, specify payload including tooling, working reach, cycle time and the operating environment. For a replacement, include the existing model and control interface." />
        </p>
        <p className="max-w-2xl">
          <T k="Availability, compatibility and commercial terms require confirmation for each project." />
        </p>
        <FinalUiElement
          as="nav"
          i18nFields={["aria-label"]}
          aria-label="Equipment selection"
          className="flex flex-wrap gap-6 font-semibold text-blue-700"
        >
          <Link href="/products">
            <T k="Product catalog" />
          </Link>
          <Link href="/solutions">
            <T k="Automation solutions" />
          </Link>
          <Link href="/industries">
            <T k="Industry applications" />
          </Link>
          <Link href="/rfq">
            <T k="Request a quote" />
          </Link>
        </FinalUiElement>
      </section>
    </main>
  );
}
