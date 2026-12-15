import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import { T as UiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";

import { publicMetadata } from "@/lib/site-seo";
import Link from "next/link";

export const metadata = publicMetadata(
  "/industries",
  "Industry Applications",
  "Industrial automation applications, process constraints and equipment selection by industry.",
);

const industries = [
  {
    id: "automotive",
    number: "01",
    name: "Automotive Manufacturing",
    short: "Automotive",
    subtitle: "Repeatable handling and machine integration",
    description:
      "Automotive parts manufacturing often involves repetitive workpiece transfers, machine loading and production-line coordination.",
    challenge:
      "A robot must fit the actual machine cycle, tooling geometry and safety environment—not just meet a nominal payload specification.",
    workflow: ["Part arrives", "Robot handles part", "Machine processes", "Part exits"],
    considerations: [
      "Workpiece weight including gripper",
      "Machine opening and available reach",
      "Cycle time and repeatability",
      "Safety interlocks and guarding",
    ],
    solution: {
      label: "machine tending",
      href: "/solutions#machine-tending",
    },
  },
  {
    id: "electronics",
    number: "02",
    name: "Electronics Manufacturing",
    short: "Electronics",
    subtitle: "Controlled handling and visual inspection",
    description:
      "Small components and densely packed assemblies can require careful positioning, consistent lighting and appropriate inspection methods.",
    challenge:
      "Part presentation, camera visibility and surface properties can be as important as the robot itself.",
    workflow: ["Present component", "Capture image", "Evaluate position", "Sort or assemble"],
    considerations: [
      "Component dimensions and fragility",
      "Lighting and reflective surfaces",
      "Inspection accuracy requirements",
      "Electrostatic protection where needed",
    ],
    solution: {
      label: "vision inspection",
      href: "/solutions#vision-inspection",
    },
  },
  {
    id: "general-manufacturing",
    number: "03",
    name: "General Manufacturing",
    short: "Manufacturing",
    subtitle: "Flexible workstation automation",
    description:
      "Workstations with repetitive loading, positioning and transfer tasks may benefit from structured automation evaluation.",
    challenge:
      "Different workpiece sizes, frequent changeovers and limited floor space can make a standard solution unsuitable.",
    workflow: ["Identify workpiece", "Select gripping", "Move to station", "Verify placement"],
    considerations: [
      "Product variation and changeover",
      "Gripping surfaces and dimensions",
      "Equipment interfaces",
      "Available working envelope",
    ],
    solution: {
      label: "robot tooling",
      href: "/solutions#end-of-arm-tooling",
    },
  },
  {
    id: "logistics",
    number: "04",
    name: "Logistics & Warehousing",
    short: "Logistics",
    subtitle: "Material flow and transport requirements",
    description:
      "Internal logistics automation starts with understanding where goods originate, how they move and where they need to arrive.",
    challenge:
      "Route layout, human traffic and transfer interfaces must be evaluated before choosing mobile equipment.",
    workflow: ["Pickup request", "Load goods", "Transport", "Unload"],
    considerations: [
      "Payload and load dimensions",
      "Travel distances and floor conditions",
      "Pedestrian and vehicle interaction",
      "Docking and transfer requirements",
    ],
    solution: {
      label: "material flow",
      href: "/solutions#material-flow",
    },
  },
  {
    id: "food-packaging",
    number: "05",
    name: "Food & Packaging",
    short: "Packaging",
    subtitle: "Handling, sorting and packaging",
    description:
      "Packaging lines may involve rapid product presentation, transfer, inspection and placement into secondary packaging.",
    challenge:
      "Material suitability, washdown conditions and hygiene requirements may change the equipment selection significantly.",
    workflow: ["Product infeed", "Detect product", "Handle or sort", "Pack product"],
    considerations: [
      "Product geometry and sensitivity",
      "Hygiene and cleaning requirements",
      "Required throughput",
      "Packaging-line integration",
    ],
    solution: {
      label: "material handling",
      href: "/solutions#material-flow",
    },
  },
  {
    id: "metal-processing",
    number: "06",
    name: "Metal Processing",
    short: "Metalworking",
    subtitle: "Machine tending and workpiece transfer",
    description:
      "Metalworking operations can involve heavy parts, restricted machine access and demanding operating environments.",
    challenge:
      "Heat, chips, fluids, sharp edges and changing workpiece weight create additional engineering and safety requirements.",
    workflow: ["Pick raw part", "Load machine", "Process", "Unload part"],
    considerations: [
      "Workpiece mass and center of gravity",
      "Coolant and contamination exposure",
      "Machine communication signals",
      "Secure gripping under acceleration",
    ],
    solution: {
      label: "machine tending",
      href: "/solutions#machine-tending",
    },
  },
];

export default function IndustriesPage() {
  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-brand-navy text-white">
        <div className="mx-auto max-w-7xl px-5 py-14 sm:px-6">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            <T k="Industry Applications" />
          </h1>
        </div>
      </header>

      {/* Industry navigation */}
      <section
        id="industry-explorer"
        className="scroll-mt-24 border-b border-slate-200 bg-white py-16"
      >
        <div className="mx-auto max-w-7xl px-5 sm:px-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
                <T k="Industries" />
              </h2>
            </div>
          </div>

          <FinalUiElement
            as="nav"
            i18nFields={["aria-label"]}
            aria-label="Industry sections"
            className="mt-9 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            {industries.map((industry) => (
              <a
                key={industry.id}
                href={`#${industry.id}`}
                className="group flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-5 transition hover:border-blue-300 hover:bg-blue-50"
              >
                <div>
                  <p className="mt-2 text-base font-bold text-[#102A43]">
                    <Label value={industry.name} />
                  </p>
                </div>

                <span className="text-xl font-bold text-blue-600 transition group-hover:translate-x-1">
                  ↘
                </span>
              </a>
            ))}
          </FinalUiElement>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-20 sm:px-6">
        <div className="mb-12 max-w-3xl">
          <h2 className="mt-4 text-3xl font-bold text-[#102A43] sm:text-4xl">
            <T k="Application requirements" />
          </h2>

          <p className="mt-5 text-sm leading-8 text-slate-600">
            <T k="The examples below illustrate possible engineering considerations. They are not delivered customer projects or claims of product availability." />
          </p>
        </div>

        <div className="space-y-10">
          {industries.map((industry, index) => (
            <article
              key={industry.id}
              id={industry.id}
              className="scroll-mt-28 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm"
            >
              <div
                className={`grid lg:grid-cols-2 ${
                  index % 2 === 1 ? "lg:[&>*:first-child]:order-2" : ""
                }`}
              >
                {/* Story side */}
                <div className="p-7 sm:p-10 lg:p-12">
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600">
                    <UiText k={"INDUSTRY"} /> {industry.number}
                  </p>

                  <h3 className="mt-4 text-3xl font-bold text-[#102A43]">
                    <Label value={industry.name} />
                  </h3>

                  <p className="mt-3 text-sm font-semibold text-blue-700">
                    <Label value={industry.subtitle} />
                  </p>

                  <p className="mt-6 text-sm leading-8 text-slate-600">
                    <Label value={industry.description} />
                  </p>

                  <div className="mt-8 border-l-4 border-blue-600 bg-blue-50 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
                      <T k="A Typical Challenge" />
                    </p>

                    <p className="mt-3 text-sm leading-7 text-[#102A43]">
                      <Label value={industry.challenge} />
                    </p>
                  </div>

                  <div className="mt-8 flex flex-wrap gap-3">
                    <Link
                      href={industry.solution.href}
                      className="inline-flex items-center rounded-lg bg-blue-600 px-5 py-3 text-sm font-bold transition hover:bg-blue-700"
                      style={{ color: "#ffffff" }}
                    >
                      <Label value={industry.solution.label} /> →
                    </Link>

                    <Link
                      href="/products"
                      className="inline-flex items-center rounded-lg border border-slate-200 px-5 py-3 text-sm font-semibold text-[#102A43] transition hover:bg-slate-50"
                    >
                      <T k="Browse Products" />
                    </Link>
                  </div>
                </div>

                {/* Workflow and engineering side */}
                <div className="bg-[#102A43] p-7 text-white sm:p-10 lg:p-12">
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-300">
                    <T k="EXAMPLE PROCESS FLOW" />
                  </p>

                  <div className="mt-7 grid grid-cols-2 gap-3">
                    {industry.workflow.map((step, stepIndex) => (
                      <div
                        key={step}
                        className="min-h-28 rounded-xl border border-blue-300/20 bg-white/5 p-4"
                      >
                        <span className="text-xs font-bold text-blue-300">
                          <UiText k={"STEP"} /> {String(stepIndex + 1).padStart(2, "0")}
                        </span>

                        <p className="mt-4 text-sm font-bold leading-6 text-white">
                          <Label value={step} />
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="mt-9 border-t border-white/15 pt-8">
                    <h4 className="text-base font-bold text-white">
                      <T k="Information to Confirm" />
                    </h4>

                    <ul className="mt-5 space-y-4">
                      {industry.considerations.map((item) => (
                        <li
                          key={item}
                          className="flex items-start gap-3 text-sm leading-6 text-slate-200"
                        >
                          <span className="mt-1 text-blue-400">✓</span>
                          <span>
                            <Label value={item} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* End section */}
      <section className="bg-blue-50 py-16">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="mt-3 text-2xl font-bold text-[#102A43] sm:text-3xl">
              <T k="Your Application Does Not Fit a Standard Category?" />
            </h2>

            <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600">
              <T k="Many automation projects require application-specific evaluation. You can describe a custom project without selecting an existing product." />
            </p>
          </div>

          <Link
            href="/rfq"
            className="inline-flex shrink-0 justify-center rounded-xl bg-[#102A43] px-7 py-4 text-sm font-bold transition hover:bg-blue-700"
            style={{ color: "#ffffff" }}
          >
            <T k="Describe Your Project" /> →
          </Link>
        </div>
      </section>
    </main>
  );
}
