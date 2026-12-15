import { T as UiText } from "@/components/i18n/LanguageProvider";
import { T, Label } from "@/components/i18n/LanguageProvider";

import { publicMetadata } from "@/lib/site-seo";
import Link from "next/link";

export const metadata = publicMetadata(
  "/solutions",
  "Automation Solutions",
  "Robot tooling, machine vision, material handling and control requirements.",
);

const solutions = [
  {
    id: "machine-tending",
    number: "01",
    title: "Robotic Machine Tending",
    category: "MANUFACTURING AUTOMATION",
    problem: "Operators repeatedly load and unload workpieces from production equipment.",
    goal: "Evaluate a repeatable handling process that coordinates a robot, gripping tool and machine signals.",
    flow: [
      {
        name: "Infeed",
        description: "Present an available workpiece",
      },
      {
        name: "Robot",
        description: "Pick and position the workpiece",
      },
      {
        name: "Machine",
        description: "Perform the manufacturing operation",
      },
      {
        name: "Outfeed",
        description: "Remove or transfer the finished part",
      },
    ],
    components: [
      "Industrial robot or suitable handling equipment",
      "Application-specific gripper",
      "Machine interface and control signals",
      "Guards, interlocks and safety system",
    ],
    questions: [
      "What are the workpiece dimensions and total mass?",
      "What is the required machine cycle time?",
      "What access and communication interfaces exist?",
    ],
    relatedIndustry: {
      label: "Automotive applications",
      href: "/industries#automotive",
    },
  },
  {
    id: "end-of-arm-tooling",
    number: "02",
    title: "Robot Gripping & End-of-Arm Tooling",
    category: "ROBOT TOOLING",
    problem:
      "A robot has been selected, but the correct way to hold and release the workpiece is not yet clear.",
    goal: "Evaluate gripping geometry, force, actuation and robot interface requirements before choosing tooling.",
    flow: [
      {
        name: "Part Analysis",
        description: "Evaluate weight, shape and surface",
      },
      {
        name: "Grip Method",
        description: "Compare suitable gripping principles",
      },
      {
        name: "Robot Interface",
        description: "Review mounting and utilities",
      },
      {
        name: "Validation",
        description: "Verify holding and release conditions",
      },
    ],
    components: [
      "Gripper or application-specific end effector",
      "Mounting plate and mechanical interfaces",
      "Actuation and control connections",
      "Sensors and appropriate safeguards",
    ],
    questions: [
      "What is the workpiece shape and surface condition?",
      "How much gripping force and holding security are needed?",
      "Which robot flange and utilities are available?",
    ],
    relatedIndustry: {
      label: "Manufacturing applications",
      href: "/industries#general-manufacturing",
    },
  },
  {
    id: "vision-inspection",
    number: "03",
    title: "Machine Vision Inspection",
    category: "INDUSTRIAL VISION",
    problem: "A production process needs to locate, identify or inspect components consistently.",
    goal: "Understand the image acquisition, lighting, inspection and equipment integration requirements.",
    flow: [
      {
        name: "Lighting",
        description: "Create suitable imaging conditions",
      },
      {
        name: "Camera",
        description: "Acquire an image of the part",
      },
      {
        name: "Analysis",
        description: "Evaluate required features",
      },
      {
        name: "Action",
        description: "Pass a result to equipment",
      },
    ],
    components: [
      "Camera and appropriate optics",
      "Lighting and mounting components",
      "Vision processing or inspection software",
      "Communication with machine controllers",
    ],
    questions: [
      "What defect or feature needs to be detected?",
      "How small is the required inspection detail?",
      "What are the lighting and cycle-time constraints?",
    ],
    relatedIndustry: {
      label: "Electronics applications",
      href: "/industries#electronics",
    },
  },
  {
    id: "material-flow",
    number: "04",
    title: "Automated Material Movement",
    category: "MATERIAL HANDLING",
    problem: "Materials must move repeatedly between production or warehouse locations.",
    goal: "Map pickup, transfer and unloading requirements before evaluating automation equipment.",
    flow: [
      {
        name: "Pickup",
        description: "Identify load and origin",
      },
      {
        name: "Transfer",
        description: "Move along a suitable route",
      },
      {
        name: "Interface",
        description: "Coordinate with workstations",
      },
      {
        name: "Delivery",
        description: "Confirm successful transfer",
      },
    ],
    components: [
      "Suitable movement or handling equipment",
      "Load-transfer interfaces",
      "Navigation or process-control interfaces",
      "Safety measures and operating procedures",
    ],
    questions: [
      "How heavy and large are the loads?",
      "What travel distance and transfer frequency are needed?",
      "Do people and vehicles share the operating area?",
    ],
    relatedIndustry: {
      label: "Logistics applications",
      href: "/industries#logistics",
    },
  },
];

export default function SolutionsPage() {
  return (
    <main className="min-h-screen bg-white">
      <header className="bg-brand-navy text-white">
        <div className="mx-auto max-w-7xl px-5 py-14 sm:px-6">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            <T k="Automation Solutions" />
          </h1>
        </div>
      </header>

      {/* Navigator */}
      <section
        id="solution-library"
        className="scroll-mt-24 border-b border-slate-200 bg-slate-50 py-16"
      >
        <div className="mx-auto max-w-7xl px-5 sm:px-6">
          <h2 className="mt-3 text-3xl font-bold text-[#102A43] sm:text-4xl">
            <T k="Choose a Production Challenge" />
          </h2>

          <div className="mt-8 grid gap-4 md:grid-cols-2">
            {solutions.map((solution) => (
              <a
                key={solution.id}
                href={`#${solution.id}`}
                className="group flex items-center justify-between gap-5 rounded-xl border border-slate-200 bg-white p-6 transition hover:border-blue-300 hover:shadow-md"
              >
                <div>
                  <p className="text-xs font-bold text-blue-600">
                    <Label value={solution.category} />
                  </p>

                  <h3 className="mt-3 text-lg font-bold text-[#102A43]">
                    <Label value={solution.title} />
                  </h3>

                  <p className="mt-3 text-sm leading-6 text-slate-600">
                    <Label value={solution.problem} />
                  </p>
                </div>

                <span className="text-2xl font-bold text-blue-600 transition group-hover:translate-x-1">
                  ↘
                </span>
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* Each solution becomes a technical narrative */}
      {solutions.map((solution, index) => (
        <section
          key={solution.id}
          id={solution.id}
          className={`scroll-mt-24 py-20 ${index % 2 === 0 ? "bg-white" : "bg-slate-50"}`}
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-6">
            <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_330px]">
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600">
                  <UiText k={"SOLUTION"} /> {solution.number} / <Label value={solution.category} />
                </p>

                <h2 className="mt-4 text-3xl font-bold leading-tight text-[#102A43] sm:text-4xl">
                  <Label value={solution.title} />
                </h2>

                <div className="mt-7 grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-white p-6">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      <T k="The Problem" />
                    </p>

                    <p className="mt-3 text-sm leading-7 text-[#102A43]">
                      <Label value={solution.problem} />
                    </p>
                  </div>

                  <div className="rounded-xl border border-blue-200 bg-blue-50 p-6">
                    <p className="text-xs font-bold uppercase tracking-wider text-blue-700">
                      <T k="Evaluation Goal" />
                    </p>

                    <p className="mt-3 text-sm leading-7 text-[#102A43]">
                      <Label value={solution.goal} />
                    </p>
                  </div>
                </div>

                {/* Different from product cards: system flow */}
                <div className="mt-8 rounded-2xl bg-[#102A43] p-6 sm:p-8">
                  <p className="text-xs font-bold uppercase tracking-[0.15em] text-blue-300">
                    <T k="CONCEPTUAL SYSTEM FLOW" />
                  </p>

                  <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {solution.flow.map((step, stepIndex) => (
                      <div
                        key={step.name}
                        className="rounded-xl border border-white/15 bg-white/5 p-4"
                      >
                        <span className="text-xs font-bold text-blue-300">
                          {String(stepIndex + 1).padStart(2, "0")}
                        </span>

                        <h3 className="mt-4 text-sm font-bold text-white">
                          <Label value={step.name} />
                        </h3>

                        <p className="mt-2 text-xs leading-6 text-slate-300">
                          <Label value={step.description} />
                        </p>
                      </div>
                    ))}
                  </div>

                  <p className="mt-5 text-xs leading-6 text-slate-300">
                    <T k="Illustration only. Real equipment selection and safety design require technical verification." />
                  </p>
                </div>

                <div className="mt-8">
                  <h3 className="text-lg font-bold text-[#102A43]">
                    <T k="Possible System Elements" />
                  </h3>

                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    {solution.components.map((component) => (
                      <div
                        key={component}
                        className="flex gap-3 rounded-lg border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-700"
                      >
                        <span className="font-bold text-blue-600">+</span>
                        <Label value={component} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Compact engineering brief sidebar */}
              <aside className="self-start rounded-2xl border border-slate-200 bg-white p-7 shadow-sm lg:sticky lg:top-28">
                <h3 className="mt-4 text-xl font-bold text-[#102A43]">
                  <T k="Project requirements" />
                </h3>

                <ol className="mt-6 space-y-5">
                  {solution.questions.map((question, questionIndex) => (
                    <li key={question} className="flex gap-3 text-sm leading-7 text-slate-700">
                      <span className="font-bold text-blue-600">
                        {String(questionIndex + 1).padStart(2, "0")}
                      </span>

                      <span>
                        <Label value={question} />
                      </span>
                    </li>
                  ))}
                </ol>

                <div className="mt-7 border-t border-slate-200 pt-6">
                  <Link
                    href={solution.relatedIndustry.href}
                    className="inline-flex text-sm font-bold text-blue-700 hover:text-blue-900"
                  >
                    <Label value={solution.relatedIndustry.label} /> →
                  </Link>
                </div>
              </aside>
            </div>
          </div>
        </section>
      ))}

      <section className="bg-[#102A43] py-20 text-white">
        <div className="mx-auto grid max-w-7xl gap-10 px-5 sm:px-6 lg:grid-cols-2 lg:items-center">
          <div>
            <h2 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl">
              <T k="Project enquiry" />
            </h2>

            <Link
              href="/rfq"
              className="mt-8 inline-flex rounded-xl bg-blue-600 px-7 py-4 text-sm font-bold hover:bg-blue-700"
              style={{ color: "#ffffff" }}
            >
              <T k="Prepare an Enquiry" /> →
            </Link>
          </div>

          <div className="rounded-2xl border border-blue-300/20 bg-white/5 p-8">
            <h3 className="text-lg font-bold text-white">
              <T k="Project requirements" />
            </h3>

            <ul className="mt-6 space-y-4">
              {[
                "What the current process does",
                "What needs to be automated",
                "Workpiece size, mass and properties",
                "Operating environment and safety needs",
                "Target capacity and purchasing timeline",
              ].map((item) => (
                <li key={item} className="flex gap-3 text-sm leading-6 text-slate-200">
                  <span className="font-bold text-blue-400">✓</span>
                  <Label value={item} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </main>
  );
}
