import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
export default function LoadingProducts() {
  return (
    <FinalUiElement
      as="main"
      i18nFields={["aria-label"]}
      aria-busy="true"
      aria-label="Loading products"
      className="mx-auto min-h-[50vh] max-w-7xl px-5 py-12"
    >
      <div className="h-9 w-48 rounded bg-slate-200" />
      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((item) => (
          <div key={item} className="overflow-hidden border border-slate-200 bg-white">
            <div className="aspect-[5/4] bg-slate-100" />
            <div className="space-y-3 p-5">
              <div className="h-5 w-2/3 rounded bg-slate-200" />
              <div className="h-4 w-1/2 rounded bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    </FinalUiElement>
  );
}
