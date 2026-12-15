"use client";

export default function CatalogError({ retry }: { retry: () => void }) {
  return (
    <main className="mx-auto max-w-4xl px-5 py-12 text-brand-navy">
      <h1 className="text-2xl font-bold">Product information unavailable</h1>
      <button onClick={retry} className="mt-5 rounded-lg bg-brand-blue px-5 py-2 text-white">
        Try again
      </button>
    </main>
  );
}
