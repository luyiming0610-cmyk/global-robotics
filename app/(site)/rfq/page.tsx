
"use client";

import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

type CatalogProduct = {
  id: string;
  modelCode: string;
  name: string;
  slug: string;
  category: string;
};

type CatalogResponse = {
  success: boolean;
  count?: number;
  products?: CatalogProduct[];
  nextCursor?: string;
  message?: string;
};

type InquiryResponse = {
  success?: boolean;
  referenceNumber?: string;
  status?: string;
  error?: string;
  message?: string;
};

type SubmitStatus =
  | {
      type: "success";
      referenceNumber: string;
    }
  | {
      type: "error";
      message: string;
    }
  | null;

type CatalogStatus =
  | "loading"
  | "ready"
  | "error";

const CUSTOM_PRODUCT = "Not sure yet";

const inputClass =
  "w-full min-w-0 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-[#102A43] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const labelClass =
  "mb-2 block text-sm font-semibold text-[#102A43]";

const industries = [
  "Automotive",
  "Electronics",
  "Manufacturing",
  "Food and Beverage",
  "Logistics and Warehousing",
  "Metal Processing",
  "Other",
];

const timelines = [
  "Immediately",
  "Within 1-3 months",
  "Within 3-6 months",
  "Within 6-12 months",
  "Researching options",
];

function RFQFormContent() {
  const searchParams = useSearchParams();

  const requestedProduct =
    searchParams.get("product")?.trim() ?? "";

  const requestedId = searchParams.get("productId")?.trim() ?? "";
  const [catalogProducts, setCatalogProducts] =
    useState<CatalogProduct[]>([]);

  const [catalogStatus, setCatalogStatus] =
    useState<CatalogStatus>("loading");

  const [selection, setSelection] =
    useState(CUSTOM_PRODUCT);

  const manualSelection = useRef<string | null>(null);
  const [selectionNotice, setSelectionNotice] =
    useState("");

  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const [isSubmitting, setIsSubmitting] =
    useState(false);

  const [submitStatus, setSubmitStatus] =
    useState<SubmitStatus>(null);

  const [accepting, setAccepting] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/inquiries", { cache: "no-store", signal: controller.signal })
      .then(async response => response.ok && (await response.json()).accepting === true)
      .then(value => { if (!controller.signal.aborted) setAccepting(value); })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let controller = new AbortController();
    manualSelection.current = null;

    async function loadProducts() {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const products = new Map<string, CatalogProduct>();
        let cursor: string | undefined;
        do {
          const url = cursor ? "/api/products?cursor=" + encodeURIComponent(cursor) : "/api/products";
          const response = await fetch(url, { cache: "no-store", signal });
          const result = await response.json() as CatalogResponse;
          if (!response.ok || !result.success || !Array.isArray(result.products)) {
            throw new Error("Unable to load the product catalog.");
          }
          for (const product of result.products) {
            products.set(product.id, product);
          }
          cursor = result.nextCursor;
        } while (cursor);
        const validProducts = Array.from(products.values());

        const normalizedRequested =
          requestedProduct.toLowerCase();

        const matchedProduct =
          validProducts.find(
            (product) =>
              (!requestedId || product.id === requestedId) &&
              (product.modelCode.toLowerCase() === normalizedRequested ||
                product.slug.toLowerCase() === normalizedRequested)
          );

        if (signal.aborted) {
          return;
        }

        setCatalogProducts(validProducts);

        const wanted = manualSelection.current ?? matchedProduct?.id ??
          ((requestedProduct || requestedId) ? "" : CUSTOM_PRODUCT);
        const available = wanted === CUSTOM_PRODUCT || validProducts.some(product => product.id === wanted);
        setSelection(available ? wanted : "");
        setSelectionNotice(available ? "" : "This product is unavailable. Choose another model or a custom project.");
        setCatalogStatus("ready");
      } catch {
        if (signal.aborted) {
          return;
        }

        setCatalogStatus("error");
        setCatalogProducts([]);
        setSelection(manualSelection.current === CUSTOM_PRODUCT ||
          (!manualSelection.current && !requestedId && !requestedProduct) ? CUSTOM_PRODUCT : "");
        setSelectionNotice("");
      }
    }

    void loadProducts();

    window.addEventListener("focus", loadProducts);
    window.addEventListener("pageshow", loadProducts);
    return () => {
      window.removeEventListener("focus", loadProducts);
      window.removeEventListener("pageshow", loadProducts);
      controller.abort();
    };
  }, [requestedProduct, requestedId]);

  const selectedProduct =
    catalogProducts.find(
      (product) =>
        product.id === selection
    );

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (
      inFlight.current ||
      submitStatus?.type === "success"
    ) {
      return;
    }

    const formData = new FormData(
      event.currentTarget
    );

    const read = (key: string): string =>
      String(formData.get(key) ?? "").trim();

    const inquiryData = {
      website: read("website"),
      product: selectedProduct?.modelCode ?? selection,
      ...(selectedProduct ? { productId: selectedProduct.id } : {}),
      quantity: Number(read("quantity")),
      industry: read("industry"),
      timeline: read("timeline"),
      application: read("application"),
      company: read("company"),
      contact: read("contact"),
      email: read("email"),
      phone: read("phone"),
      country: read("country"),
      message: read("message"),
    };

    inFlight.current = true;
    setIsSubmitting(true);
    setSubmitStatus(null);

    try {
      const body = JSON.stringify(inquiryData);
      // Retain only a fingerprint and random key across reloads in this tab.
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
      const fingerprint = Array.from(new Uint8Array(digest), byte =>
        byte.toString(16).padStart(2, "0")
      ).join("");
      const storageKey = "global-robotics.pending-rfq";
      if (pending.current?.fingerprint !== fingerprint) {
        const saved = sessionStorage.getItem(storageKey)?.split("/");
        const key = saved?.[0] === fingerprint && saved[1] ? saved[1] : crypto.randomUUID();
        pending.current = { fingerprint, key };
        sessionStorage.setItem(storageKey, fingerprint + "/" + key);
      }
      const response = await fetch(
        "/api/inquiries",
        {
          method: "POST",
          headers: {
            "Idempotency-Key": pending.current.key,
            "Content-Type": "application/json",
          },
          body,
        }
      );

      const result =
        (await response
          .json()
          .catch(
            () => ({})
          )) as InquiryResponse;

      if (
        !response.ok ||
        result.success !== true ||
        !result.referenceNumber
      ) {
        throw new Error(
          result.error ??
            "Unable to submit your inquiry."
        );
      }

      sessionStorage.removeItem(storageKey);
      pending.current = null;
      setSubmitStatus({
        type: "success",
        referenceNumber:
          result.referenceNumber,
      });

      window.scrollTo({
        top: 280,
        behavior: "smooth",
      });
    } catch (error) {
      setSubmitStatus({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "An unexpected error occurred.",
      });
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <main className="min-w-0 bg-slate-50">
      {/* Hero */}
      <section className="bg-[#102A43] text-white">
        <div className="mx-auto max-w-4xl px-5 py-9 sm:px-6">

          <h1 className="max-w-3xl text-4xl font-bold leading-tight sm:text-5xl md:text-6xl">Request a Quote</h1>

        </div>
      </section>

      {/* Main layout */}
      <section className="mx-auto grid max-w-4xl min-w-0 px-5 py-8 sm:px-6">
        <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 lg:p-10">
          <div className="mb-9">

            <h2 className="mt-3 text-2xl font-bold text-[#102A43] md:text-3xl">
              Tell Us About Your Project
            </h2>

            <p className="mt-3 text-sm leading-7 text-slate-600">
              Choose a published product or describe
              a custom automation project.
            </p>
          </div>

          {/* Catalog state */}
          {catalogStatus === "loading" && (
            <div
              role="status"
              className="mb-8 rounded-xl border border-blue-200 bg-blue-50 p-5 text-sm text-blue-900"
            >
              Loading products…
            </div>
          )}

          {catalogStatus === "error" && (
            <div
              role="alert"
              className="mb-8 rounded-xl border border-red-200 bg-red-50 p-5"
            >
              <h3 className="text-sm font-bold text-red-900">
                Product Catalog Unavailable
              </h3>

              <p className="mt-2 text-sm leading-6 text-red-800">
                Product options could not be
                retrieved. Custom project inquiries
                remain available.
              </p>
            </div>
          )}

          {catalogStatus === "ready" &&
            catalogProducts.length === 0 && (
              <div className="mb-8 rounded-xl border border-blue-200 bg-blue-50 p-5">
                <h3 className="text-sm font-bold text-[#102A43]">
                  Custom Projects Welcome
                </h3>

                <p className="mt-2 text-sm leading-6 text-slate-700">
                  No products have been published
                  yet. You can still submit your
                  technical requirements without
                  selecting a specific model.
                </p>
              </div>
            )}

          {selectionNotice && (
            <div
              role="status"
              className="mb-8 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-900"
            >
              {selectionNotice}
            </div>
          )}

          {/* Product preselection */}
          {selectedProduct && (
            <div className="mb-8 rounded-xl border border-blue-200 bg-blue-50 p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-600">
                SELECTED PRODUCT
              </p>

              <h3 className="mt-2 text-lg font-bold text-[#102A43]">
                {selectedProduct.modelCode}
                {" — "}
                {selectedProduct.name}
              </h3>

              <Link
                href={`/products/${encodeURIComponent(
                  selectedProduct.slug
                )}`}
                className="mt-4 inline-flex text-sm font-bold text-blue-700 hover:text-blue-900"
              >
                View Product Details →
              </Link>
            </div>
          )}

          {/* Success */}
          {submitStatus?.type === "success" && (
            <div
              role="status"
              aria-live="polite"
              className="mb-8 rounded-xl border border-emerald-200 bg-emerald-50 p-6"
            >
              <h3 className="text-lg font-bold text-emerald-900">
                Inquiry received
              </h3>

              <div className="mt-5 rounded-xl border border-emerald-200 bg-white p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  YOUR INQUIRY NUMBER
                </p>

                <p className="mt-3 break-words text-xl font-bold text-[#102A43] sm:text-2xl">
                  {submitStatus.referenceNumber}
                </p>

                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(
                        submitStatus.referenceNumber
                      )
                      .catch(() => undefined);
                  }}
                  className="mt-4 rounded-lg border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                >
                  Copy Inquiry Number
                </button>
                <button
                  type="button"
                  onClick={() => setSubmitStatus(null)}
                  className="ml-3 mt-4 rounded-lg border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                >
                  Start another inquiry
                </button>
              </div>

            </div>
          )}

          {/* Error */}
          {submitStatus?.type === "error" && (
            <div
              role="alert"
              className="mb-8 rounded-xl border border-red-200 bg-red-50 p-5"
            >
              <h3 className="font-bold text-red-900">
                Inquiry Could Not Be Saved
              </h3>

              <p className="mt-2 text-sm leading-6 text-red-800">
                {submitStatus.message}
              </p>

              <p className="mt-3 text-xs text-red-700">
                Your form data is still available.
                Please review the information
                before trying again.
              </p>
            </div>
          )}

          {/* RFQ form */}
          <form
            onSubmit={handleSubmit}
            onChange={() => setSubmitStatus(null)}
            className="space-y-10"
          >
            <input name="website" type="text" hidden tabIndex={-1} autoComplete="off" />
            {/* Project information */}
            <fieldset>
              <legend className="w-full border-b border-slate-200 pb-4 text-lg font-bold text-[#102A43]">
                01. Project Information
              </legend>

              <div className="mt-6 grid gap-6 sm:grid-cols-2">
                <div className="min-w-0">
                  <label
                    htmlFor="product"
                    className={labelClass}
                  >
                    Product of Interest *
                  </label>

                  <select
                    id="product"
                    name="product"
                    required
                    value={selection}
                    onChange={(event) => {
                      manualSelection.current = event.target.value;
                      setSelection(
                        event.target.value
                      );
                      setSelectionNotice("");
                    }}
                    className={inputClass}
                  >
                    <option value="" disabled>Select a product</option>
                    <option value={CUSTOM_PRODUCT}>
                      Custom Project / Not Sure Yet
                    </option>

                    {catalogProducts.map(
                      (product) => (
                        <option
                          key={product.id}
                          value={product.id}
                        >
                          {product.modelCode}
                          {" — "}
                          {product.name}
                        </option>
                      )
                    )}
                  </select>

                </div>

                <div className="min-w-0">
                  <label
                    htmlFor="quantity"
                    className={labelClass}
                  >
                    Estimated Quantity *
                  </label>

                  <input
                    id="quantity"
                    name="quantity"
                    type="number"
                    min="1"
                    max="1000000"
                    step="1"
                    required
                    defaultValue={1}
                    className={inputClass}
                  />
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor="industry"
                    className={labelClass}
                  >
                    Industry
                  </label>

                  <select
                    id="industry"
                    name="industry"
                    defaultValue=""
                    className={inputClass}
                  >
                    <option value="">
                      Select industry
                    </option>

                    {industries.map((industry) => (
                      <option
                        key={industry}
                        value={industry}
                      >
                        {industry}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor="timeline"
                    className={labelClass}
                  >
                    Expected Purchase Timeline
                  </label>

                  <select
                    id="timeline"
                    name="timeline"
                    defaultValue=""
                    className={inputClass}
                  >
                    <option value="">
                      Select timeline
                    </option>

                    {timelines.map((timeline) => (
                      <option
                        key={timeline}
                        value={timeline}
                      >
                        {timeline}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-6">
                <label
                  htmlFor="application"
                  className={labelClass}
                >
                  Application and Technical
                  Requirements *
                </label>

                <textarea
                  id="application"
                  name="application"
                  required
                  minLength={10}
                  maxLength={5000}
                  rows={6}
                  placeholder="Describe your application, required payload, working reach, environment, safety requirements, and any customization needs."
                  className={`${inputClass} resize-y leading-7`}
                />

                <p className="mt-2 text-xs text-slate-500">
                  Minimum 10 characters.
                  Detailed requirements help
                  prepare a suitable quotation.
                </p>
              </div>
            </fieldset>

            {/* Buyer information */}
            <fieldset>
              <legend className="w-full border-b border-slate-200 pb-4 text-lg font-bold text-[#102A43]">
                02. Contact Information
              </legend>

              <div className="mt-6 grid gap-6 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="company"
                    className={labelClass}
                  >
                    Company Name *
                  </label>

                  <input
                    id="company"
                    name="company"
                    required
                    maxLength={150}
                    autoComplete="organization"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label
                    htmlFor="contact"
                    className={labelClass}
                  >
                    Contact Person *
                  </label>

                  <input
                    id="contact"
                    name="contact"
                    required
                    maxLength={120}
                    autoComplete="name"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label
                    htmlFor="email"
                    className={labelClass}
                  >
                    Business Email *
                  </label>

                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    maxLength={254}
                    autoComplete="email"
                    placeholder="buyer@example.com"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label
                    htmlFor="phone"
                    className={labelClass}
                  >
                    Phone / WhatsApp
                  </label>

                  <input
                    id="phone"
                    name="phone"
                    type="tel"
                    maxLength={40}
                    autoComplete="tel"
                    placeholder="Optional"
                    className={inputClass}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="country"
                    className={labelClass}
                  >
                    Country / Region *
                  </label>

                  <input
                    id="country"
                    name="country"
                    required
                    maxLength={100}
                    autoComplete="country-name"
                    placeholder="Germany"
                    className={inputClass}
                  />
                </div>
              </div>
            </fieldset>

            {/* Extra details */}
            <fieldset>
              <legend className="w-full border-b border-slate-200 pb-4 text-lg font-bold text-[#102A43]">
                03. Additional Information
              </legend>

              <div className="mt-6">
                <label
                  htmlFor="message"
                  className={labelClass}
                >
                  Additional Comments
                </label>

                <textarea
                  id="message"
                  name="message"
                  rows={4}
                  maxLength={5000}
                  placeholder="Additional technical information, installation plans, or procurement questions..."
                  className={`${inputClass} resize-y leading-7`}
                />
              </div>
            </fieldset>

            <p className="text-sm text-slate-600">We use your contact and project details to respond to this enquiry. <Link className="underline" href="/privacy">Privacy notice</Link></p>
            <div className="border-t border-slate-200 pt-8">
              <button
                type="submit"
                disabled={
                  !accepting ||
                  catalogStatus === "loading" || !selection || isSubmitting ||
                  submitStatus?.type === "success"
                }
                className="inline-flex w-full items-center justify-center rounded-xl bg-blue-600 px-8 py-4 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
              >
                {!accepting ? "Online inquiries unavailable" : isSubmitting
                  ? "Submitting…"
                  : submitStatus?.type === "success"
                    ? "Inquiry Saved"
                    : "Submit Inquiry →"}
              </button>

            </div>
          </form>
        </div>

      </section>
    </main>
  );
}

export default function RFQPage() {
  return (
    <Suspense
      fallback={
        <div
          role="status"
          className="min-h-96 bg-slate-50 px-6 py-20 text-center text-slate-600"
        >
          Loading inquiry form...
        </div>
      }
    >
      <RFQFormContent />
    </Suspense>
  );
}
