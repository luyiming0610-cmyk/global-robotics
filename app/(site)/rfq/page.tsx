"use client";

import {
  LocalizedOption as FinalUiOption,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as UiText } from "@/components/i18n/LanguageProvider";
import { T, Label, t, useLanguage } from "@/components/i18n/LanguageProvider";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { readInquiryList, useInquiryList, writeInquiryList } from "@/lib/inquiry-list";
import { MAX_LINE_QUANTITY } from "@/lib/business-limits";
import { queueAttribution } from "@/lib/traffic-pending";
import { trackConsentedEvent } from "@/lib/traffic-client";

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

type CatalogStatus = "loading" | "ready" | "error";

const CUSTOM_PRODUCT = "Not sure yet";

const inputClass =
  "w-full min-w-0 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-[#102A43] outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const labelClass = "mb-2 block text-sm font-semibold text-[#102A43]";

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
  const { locale } = useLanguage();
  const searchParams = useSearchParams();
  const isListMode = searchParams.get("list") === "1";
  const inquiryItems = useInquiryList();
  const [listError, setListError] = useState("");

  const requestedProduct = searchParams.get("product")?.trim() ?? "";

  const requestedId = searchParams.get("productId")?.trim() ?? "";
  const [catalogProducts, setCatalogProducts] = useState<CatalogProduct[]>([]);

  const [catalogStatus, setCatalogStatus] = useState<CatalogStatus>("loading");

  const [selection, setSelection] = useState(CUSTOM_PRODUCT);

  const manualSelection = useRef<string | null>(null);
  const [selectionNotice, setSelectionNotice] = useState("");

  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [submitStatus, setSubmitStatus] = useState<SubmitStatus>(null);

  const [accepting, setAccepting] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/inquiries", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok && (await response.json()).accepting === true)
      .then((value) => {
        if (!controller.signal.aborted) setAccepting(value);
      })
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
          const url = cursor
            ? "/api/products?cursor=" + encodeURIComponent(cursor)
            : "/api/products";
          const response = await fetch(url, { cache: "no-store", signal });
          const result = (await response.json()) as CatalogResponse;
          if (!response.ok || !result.success || !Array.isArray(result.products)) {
            throw new Error("Unable to load the product catalog.");
          }
          for (const product of result.products) {
            products.set(product.id, product);
          }
          cursor = result.nextCursor;
        } while (cursor);
        const validProducts = Array.from(products.values());

        const normalizedRequested = requestedProduct.toLowerCase();

        const matchedProduct = validProducts.find(
          (product) =>
            (!requestedId || product.id === requestedId) &&
            (product.modelCode.toLowerCase() === normalizedRequested ||
              product.slug.toLowerCase() === normalizedRequested),
        );

        if (signal.aborted) {
          return;
        }

        setCatalogProducts(validProducts);

        const wanted =
          manualSelection.current ??
          matchedProduct?.id ??
          (requestedProduct || requestedId ? "" : CUSTOM_PRODUCT);
        const available =
          wanted === CUSTOM_PRODUCT || validProducts.some((product) => product.id === wanted);
        setSelection(available ? wanted : "");
        setSelectionNotice(
          available ? "" : "This product is unavailable. Choose another model or a custom project.",
        );
        setCatalogStatus("ready");
      } catch {
        if (signal.aborted) {
          return;
        }

        setCatalogStatus("error");
        setCatalogProducts([]);
        setSelection(
          manualSelection.current === CUSTOM_PRODUCT ||
            (!manualSelection.current && !requestedId && !requestedProduct)
            ? CUSTOM_PRODUCT
            : "",
        );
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

  const selectedProduct = catalogProducts.find((product) => product.id === selection);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (inFlight.current || submitStatus?.type === "success") {
      return;
    }

    const formData = new FormData(event.currentTarget);

    const read = (key: string): string => String(formData.get(key) ?? "").trim();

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
      ...(isListMode
        ? {
            items: inquiryItems.map((item) => ({
              productId: item.productId,
              product: item.product,
              quantity: item.quantity,
              requirements: item.requirements,
              ...(item.configuration ? { configuration: item.configuration } : {}),
            })),
          }
        : {}),
    };

    inFlight.current = true;
    setIsSubmitting(true);
    setSubmitStatus(null);

    try {
      const body = JSON.stringify(inquiryData);
      // Retain only a fingerprint and random key across reloads in this tab.
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
      const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const storageKey = "global-robotics.pending-rfq";
      if (pending.current?.fingerprint !== fingerprint) {
        const saved = sessionStorage.getItem(storageKey)?.split("/");
        const key = saved?.[0] === fingerprint && saved[1] ? saved[1] : crypto.randomUUID();
        pending.current = { fingerprint, key };
        sessionStorage.setItem(storageKey, fingerprint + "/" + key);
      }
      let trafficVisitor: string | null = null,
        trafficSession: string | null = null;
      try {
        trafficVisitor =
          localStorage.getItem("gr-traffic-consent") === "yes"
            ? localStorage.getItem("gr-traffic-visitor")
            : null;
        trafficSession = trafficVisitor ? sessionStorage.getItem("gr-traffic-session") : null;
      } catch {
        /* Optional analytics must not block inquiry submission. */
      }
      if (trafficVisitor && trafficSession)
        queueAttribution(pending.current.key, trafficSession, trafficVisitor);
      trackConsentedEvent("rfq_submit", "/rfq");
      const response = await fetch("/api/inquiries", {
        method: "POST",
        headers: {
          "Idempotency-Key": pending.current.key,
          "Content-Type": "application/json",
          ...(trafficVisitor && trafficSession
            ? { "X-Traffic-Visitor": trafficVisitor, "X-Traffic-Session": trafficSession }
            : {}),
        },
        body,
      });

      const result = (await response.json().catch(() => ({}))) as InquiryResponse;

      if (!response.ok || result.success !== true || !result.referenceNumber) {
        throw new Error(result.error ?? "Unable to submit your inquiry.");
      }

      if (trafficVisitor && trafficSession)
        queueAttribution(pending.current.key, trafficSession, trafficVisitor);
      trackConsentedEvent("rfq_submit", "/rfq");

      sessionStorage.removeItem(storageKey);
      pending.current = null;
      if (isListMode && JSON.stringify(readInquiryList()) === JSON.stringify(inquiryItems))
        writeInquiryList([]);
      setSubmitStatus({
        type: "success",
        referenceNumber: result.referenceNumber,
      });

      window.scrollTo({
        top: 280,
        behavior: "smooth",
      });
    } catch (error) {
      setSubmitStatus({
        type: "error",
        message: error instanceof Error ? error.message : "An unexpected error occurred.",
      });
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <main className="gr-rfq min-w-0 bg-slate-50">
      {/* Hero */}
      <section className="gr-rfq-hero">
        <div className="mx-auto max-w-4xl px-5 py-9 sm:px-6">
          <h1 className="max-w-3xl font-bold leading-tight">
            <T k="Request a Quote" />
          </h1>
          <p className="gr-rfq-intro">
            {locale === "en"
              ? "Share your equipment requirements, quantities and destination so we can prepare a project-specific quotation."
              : "请提供设备需求、采购数量和交付地点，以便准备针对项目的正式报价。"}
          </p>
        </div>
      </section>

      {/* Main layout */}
      <section className="mx-auto grid max-w-4xl min-w-0 px-5 py-8 sm:px-6">
        <div className="gr-rfq-panel min-w-0 p-5 sm:p-8 lg:p-10">
          {/* Catalog state */}
          {catalogStatus === "loading" && (
            <div
              role="status"
              className="mb-8 rounded-xl border border-blue-200 bg-blue-50 p-5 text-sm text-blue-900"
            >
              <UiText k={"Loading products…"} />
            </div>
          )}

          {catalogStatus === "error" && (
            <div role="alert" className="mb-8 rounded-xl border border-red-200 bg-red-50 p-5">
              <h3 className="text-sm font-bold text-red-900">
                <T k="Product Catalog Unavailable" />
              </h3>

              <p className="mt-2 text-sm leading-6 text-red-800">
                <UiText
                  k={
                    "Product options could not be retrieved. Custom project inquiries remain available."
                  }
                />
              </p>
            </div>
          )}

          {catalogStatus === "ready" && catalogProducts.length === 0 && (
            <div className="mb-8 rounded-xl border border-blue-200 bg-blue-50 p-5">
              <p className="text-sm leading-6 text-slate-700">
                <UiText
                  k={
                    "No published products are currently available. Custom project inquiries remain available."
                  }
                />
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
                <T k="SELECTED PRODUCT" />
              </p>

              <h3 className="mt-2 text-lg font-bold text-[#102A43]">
                {selectedProduct.modelCode}
                {" — "}
                {selectedProduct.name}
              </h3>

              <Link
                href={`/products/${encodeURIComponent(selectedProduct.slug)}`}
                className="mt-4 inline-flex text-sm font-bold text-blue-700 hover:text-blue-900"
              >
                <UiText k={"View Product Details →"} />
              </Link>
            </div>
          )}

          {/* Success */}
          {submitStatus?.type === "success" && (
            <div
              role="status"
              aria-live="polite"
              data-gr-banner="true"
              className="mb-8 rounded-md border border-emerald-200 bg-white p-6"
            >
              <h3 className="text-lg font-bold text-emerald-900">
                <T k="Inquiry received" />
              </h3>

              <div className="mt-5 rounded-xl border border-emerald-200 bg-white p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  <T k="YOUR INQUIRY NUMBER" />
                </p>

                <p className="mt-3 break-words text-xl font-bold text-[#102A43] sm:text-2xl">
                  {submitStatus.referenceNumber}
                </p>

                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(submitStatus.referenceNumber)
                      .catch(() => undefined);
                  }}
                  className="mt-4 rounded-lg border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                >
                  <T k="Copy Inquiry Number" />
                </button>
                <button
                  type="button"
                  onClick={() => setSubmitStatus(null)}
                  className="ml-3 mt-4 rounded-lg border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                >
                  <T k="Start another inquiry" />
                </button>
              </div>
            </div>
          )}

          {/* Error */}
          {submitStatus?.type === "error" && (
            <div role="alert" className="mb-8 rounded-xl border border-red-200 bg-red-50 p-5">
              <h3 className="font-bold text-red-900">
                <T k="Inquiry Could Not Be Saved" />
              </h3>

              <p className="mt-2 text-sm leading-6 text-red-800">{submitStatus.message}</p>

              <p className="mt-3 text-xs text-red-700">
                <UiText
                  k={
                    "Your form data is still available. Please review the information before trying again."
                  }
                />
              </p>
            </div>
          )}

          {isSubmitting && (
            <p
              role="status"
              aria-live="polite"
              className="mb-4 text-sm font-semibold text-blue-800"
            >
              <UiText k={"Sending inquiry…"} />
            </p>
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
                <T k="Project Information" />
              </legend>

              {isListMode && (
                <div className="mt-6 space-y-4">
                  <h2 className="font-semibold text-[#102A43]">
                    <T k="Inquiry list" />
                  </h2>
                  {inquiryItems.length === 0 && (
                    <p className="text-sm text-slate-600">
                      <T k="Your inquiry list is empty." />
                      <Link className="text-blue-700" href="/products">
                        <UiText k={"Browse products →"} />
                      </Link>
                    </p>
                  )}
                  {inquiryItems.map((item) => (
                    <div key={item.productId} className="grid gap-3 border-b border-slate-200 pb-4">
                      <div className="flex flex-wrap justify-between gap-3">
                        <strong>
                          {item.name} · {item.product}
                        </strong>
                        <button
                          type="button"
                          className="text-sm font-semibold text-blue-700"
                          onClick={() => {
                            if (
                              !writeInquiryList(
                                inquiryItems.filter((row) => row.productId !== item.productId),
                              )
                            )
                              setListError("Unable to save the inquiry list.");
                          }}
                        >
                          <T k="Remove" />
                        </button>
                      </div>
                      {item.configuration && (
                        <div className="rounded bg-blue-50 p-3 text-sm">
                          <strong>{locale === "en" ? "Configuration" : "产品配置"}</strong>
                          <p>
                            {(
                              item.configurationSummary ??
                              item.configuration.selections.map((s) => `${s.key} × ${s.units}`)
                            ).join(", ") ||
                              (locale === "en" ? "Standard configuration" : "标准配置")}
                          </p>
                          <p>{item.configuration.currency}</p>
                        </div>
                      )}
                      <label className="text-sm">
                        <T k="Quantity" />
                        <input
                          aria-label={`Quantity for ${item.name}`}
                          type="number"
                          min="1"
                          max={MAX_LINE_QUANTITY}
                          step="1"
                          value={item.quantity}
                          onChange={(event) => {
                            const quantity = Number(event.target.value);
                            if (
                              !writeInquiryList(
                                inquiryItems.map((row) =>
                                  row.productId === item.productId ? { ...row, quantity } : row,
                                ),
                              )
                            )
                              setListError("Enter a whole quantity between 1 and 1000000.");
                            else setListError("");
                          }}
                          className={inputClass}
                        />
                      </label>
                      <label className="text-sm">
                        <T k="Product requirements" />
                        <textarea
                          aria-label={`Requirements for ${item.name}`}
                          maxLength={1000}
                          value={item.requirements}
                          onChange={(event) => {
                            if (
                              !writeInquiryList(
                                inquiryItems.map((row) =>
                                  row.productId === item.productId
                                    ? { ...row, requirements: event.target.value }
                                    : row,
                                ),
                              )
                            )
                              setListError("Unable to save the inquiry list.");
                            else setListError("");
                          }}
                          className={inputClass}
                        />
                      </label>
                      {catalogStatus === "ready" &&
                        !catalogProducts.some(
                          (product) =>
                            product.id === item.productId && product.modelCode === item.product,
                        ) && (
                          <p role="alert" className="text-sm text-red-700">
                            <T k="This product is no longer available. Remove it before submitting." />
                          </p>
                        )}
                    </div>
                  ))}
                  {listError && (
                    <p role="alert" className="text-sm text-red-700">
                      <Label value={listError} />
                    </p>
                  )}
                </div>
              )}
              <div className="mt-6 grid gap-6 sm:grid-cols-2">
                {!isListMode && (
                  <div className="min-w-0">
                    <label htmlFor="product" className={labelClass}>
                      <T k="Product of Interest *" />
                    </label>

                    <select
                      id="product"
                      name="product"
                      required
                      value={selection}
                      onChange={(event) => {
                        manualSelection.current = event.target.value;
                        setSelection(event.target.value);
                        setSelectionNotice("");
                      }}
                      className={inputClass}
                    >
                      <FinalUiOption value="" disabled labelText={"Select a product"} />
                      <FinalUiOption
                        value={CUSTOM_PRODUCT}
                        labelText={"Custom Project / Not Sure Yet"}
                      />

                      {catalogProducts.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.modelCode}
                          {" — "}
                          {product.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {!isListMode && (
                  <div className="min-w-0">
                    <label htmlFor="quantity" className={labelClass}>
                      <T k="Estimated Quantity *" />
                    </label>

                    <input
                      id="quantity"
                      name="quantity"
                      type="number"
                      min="1"
                      max={MAX_LINE_QUANTITY}
                      step="1"
                      required
                      defaultValue={1}
                      className={inputClass}
                    />
                  </div>
                )}

                <div className="min-w-0">
                  <label htmlFor="industry" className={labelClass}>
                    <T k="Industry" />
                  </label>

                  <select id="industry" name="industry" defaultValue="" className={inputClass}>
                    <FinalUiOption value="" labelText={"Select industry"} />

                    {industries.map((industry) => (
                      <FinalUiOption key={industry} value={industry} labelText={industry} />
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label htmlFor="timeline" className={labelClass}>
                    <T k="Expected Purchase Timeline" />
                  </label>

                  <select id="timeline" name="timeline" defaultValue="" className={inputClass}>
                    <FinalUiOption value="" labelText={"Select timeline"} />

                    {timelines.map((timeline) => (
                      <FinalUiOption key={timeline} value={timeline} labelText={timeline} />
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-6">
                <label htmlFor="application" className={labelClass}>
                  <UiText k={"Application and Technical Requirements *"} />
                </label>

                <FinalUiElement
                  as="textarea"
                  i18nFields={["placeholder"]}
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
                  <UiText
                    k={
                      "Minimum 10 characters. Detailed requirements help prepare a suitable quotation."
                    }
                  />
                </p>
              </div>
            </fieldset>

            {/* Buyer information */}
            <fieldset>
              <legend className="w-full border-b border-slate-200 pb-4 text-lg font-bold text-[#102A43]">
                <T k="Contact Information" />
              </legend>

              <div className="mt-6 grid gap-6 sm:grid-cols-2">
                <div>
                  <label htmlFor="company" className={labelClass}>
                    <T k="Company Name *" />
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
                  <label htmlFor="contact" className={labelClass}>
                    <T k="Contact Person *" />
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
                  <label htmlFor="email" className={labelClass}>
                    <T k="Business Email *" />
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
                  <label htmlFor="phone" className={labelClass}>
                    <T k="Phone / WhatsApp" />
                  </label>

                  <FinalUiElement
                    as="input"
                    i18nFields={["placeholder"]}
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
                  <label htmlFor="country" className={labelClass}>
                    <T k="Country / Region *" />
                  </label>

                  <FinalUiElement
                    as="input"
                    i18nFields={["placeholder"]}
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
                <T k="Additional Information" />
              </legend>

              <div className="mt-6">
                <label htmlFor="message" className={labelClass}>
                  <T k="Additional Comments" />
                </label>

                <FinalUiElement
                  as="textarea"
                  i18nFields={["placeholder"]}
                  id="message"
                  name="message"
                  rows={4}
                  maxLength={5000}
                  placeholder="Additional technical information, installation plans, or procurement questions..."
                  className={`${inputClass} resize-y leading-7`}
                />
              </div>
            </fieldset>

            <p className="text-sm text-slate-600">
              <UiText k={"We use your contact and project details to respond to this enquiry."} />{" "}
              <Link className="underline" href="/privacy">
                <UiText k={"Privacy notice"} />
              </Link>
            </p>
            <div className="border-t border-slate-200 pt-8">
              <button
                type="submit"
                disabled={
                  !accepting ||
                  catalogStatus === "loading" ||
                  (isListMode
                    ? !inquiryItems.length ||
                      catalogStatus !== "ready" ||
                      inquiryItems.some(
                        (item) =>
                          !catalogProducts.some(
                            (product) =>
                              product.id === item.productId && product.modelCode === item.product,
                          ),
                      )
                    : !selection) ||
                  isSubmitting ||
                  submitStatus?.type === "success"
                }
                data-gr-primary="true"
                aria-busy={isSubmitting}
                className="inline-flex w-full items-center justify-center rounded-md bg-blue-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
              >
                {!accepting
                  ? t("Online inquiries unavailable", locale)
                  : isSubmitting
                    ? t("Submitting…", locale)
                    : submitStatus?.type === "success"
                      ? t("Inquiry Saved", locale)
                      : `${t("Submit Inquiry", locale)} →`}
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
          className="min-h-[200vh] bg-slate-50 px-6 py-20 text-center text-slate-600"
        >
          <T k="Loading inquiry form..." />
        </div>
      }
    >
      <RFQFormContent />
    </Suspense>
  );
}
