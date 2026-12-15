import { Label } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import Link from "next/link";
import { requireAdmin } from "@/lib/require-admin";
import { prisma } from "@/lib/prisma";
import { Frame, labels, box } from "./ui";
export const metadata = { title: "CPQ | Global Robotics", robots: { index: false, follow: false } };
async function Content() {
  await requireAdmin();
  const counts = await Promise.all([
    prisma.productConfiguration.count({ where: { status: "ACTIVE" } }),
    prisma.priceBook.count({ where: { status: "ACTIVE" } }),
    prisma.customerAgreement.count({ where: { status: "ACTIVE" } }),
  ]).catch(() => null);
  return (
    <Frame title="Configure, Price & Quote">
      {counts ? (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {["Active configurations", "Active price books", "Active agreements"].map(
              (label, i) => (
                <section key={label} className={box}>
                  <h2 className="text-sm text-slate-600">
                    <Label value={label} />
                  </h2>
                  <p className="text-3xl font-bold">{counts[i]}</p>
                </section>
              ),
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(labels).map(([key, label]) => (
              <Link
                key={key}
                className={`${box} font-semibold text-blue-700 hover:border-blue-500`}
                href={`/admin/cpq/${key}`}
              >
                <Label value={label} /> →
              </Link>
            ))}
          </div>
        </>
      ) : (
        <p role="alert">
          <Label value="CPQ data is unavailable." />
        </p>
      )}
    </Frame>
  );
}
export default function Page() {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          <Label value="Loading CPQ…" />
        </p>
      }
    >
      <Content />
    </Suspense>
  );
}
