import Link from "next/link";
import Image from "next/image";
import { T } from "@/components/i18n/LanguageProvider";
import { buttonClass } from "@/components/ui/button";

export function Hero() {
  return <section className="gr-hero">
    <div className="gr-container gr-hero-inner">
      <div className="gr-hero-copy">
        <p className="gr-kicker">Global Robotics</p>
        <h1><T k="Industrial Robotics" /> <span><T k="and Automation" /></span></h1>
        <p className="gr-hero-lead"><T k="Configure compatible equipment, compare recorded specifications and request a project-specific quotation. From technical selection to approved commercial terms, in one workflow." /></p>
        <div className="gr-hero-actions">
          <Link className={buttonClass()} href="/products"><T k="Product Catalog" /> <span aria-hidden="true">→</span></Link>
          <Link className={buttonClass("outline")} href="/rfq"><T k="Request a Quote" /></Link>
        </div>
        <div className="gr-hero-capabilities" aria-label="Platform capabilities">
          <span><strong><T k="Rule validation" /></strong><T k="Compatible options" /></span>
          <span><strong><T k="Quantity pricing" /></strong><T k="Indicative estimates" /></span>
          <span><strong><T k="Quote revisions" /></strong><T k="Approved commercial terms" /></span>
        </div>
      </div>
      <figure className="gr-hero-visual">
        <div className="gr-hero-image"><Image src="/demo-assets/robotics-illustration.webp" alt="Illustrative industrial robot 3D model" fill sizes="(min-width: 1024px) 48vw, 92vw" loading="eager" fetchPriority="high" /></div>
        <figcaption className="gr-hero-caption"><span><T k="Industrial robot architecture" /></span><span><T k="Illustrative 3D model" /></span></figcaption>
      </figure>
    </div>
    <div className="gr-container"><div className="gr-hero-process">
      <Link href="/product-selection"><small>01</small><T k="Product Selection" /></Link>
      <Link href="/products"><small>02</small><T k="Browse product specifications" /></Link>
      <Link href="/rfq"><small>03</small><T k="Start a project inquiry" /></Link>
    </div></div>
  </section>;
}
export default Hero;
