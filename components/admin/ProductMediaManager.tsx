
"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";

type Media = {
  id: string;
  kind: "IMAGE" | "DATASHEET";
  path: string;
  originalName: string | null;
  sortOrder: number;
};

type Product = {
  id: string;
  slug: string;
  name: string;
  modelCode: string;
  imageUrl: string | null;
  isDemo: boolean;
  media: Media[];
};

type Feedback = {
  success: boolean;
  message: string;
};

const IMAGE_RE =
  /^\/product-images\/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp|avif)$/i;

function safeImage(path: string | null): string | null {
  return path && IMAGE_RE.test(path)
    ? path
    : null;
}

export default function ProductMediaManager({
  products,
}: {
  products: Product[];
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(
    products[0]?.id ?? ""
  );
  const [kind, setKind] = useState<
    "IMAGE" | "DATASHEET"
  >("IMAGE");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] =
    useState<Feedback | null>(null);

  const product =
    products.find((p) => p.id === selectedId) ??
    products[0];

  const images =
    product?.media.filter(
      (item) => item.kind === "IMAGE"
    ) ?? [];

  const documents =
    product?.media.filter(
      (item) => item.kind === "DATASHEET"
    ) ?? [];

  const legacyCover =
    product?.imageUrl &&
    !images.some(
      (item) => item.path === product.imageUrl
    )
      ? safeImage(product.imageUrl)
      : null;

  function resetFile() {
    setFile(null);

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  async function send(
    method: "PATCH" | "DELETE",
    body: Record<string, unknown>
  ) {
    if (!product || busy) return;

    setBusy(true);
    setFeedback(null);

    try {
      const response = await fetch(
        "/api/admin/product-media",
        {
          method,
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ...body,
            productId: product.id,
          }),
        }
      );

      const result: {
        success?: boolean;
        error?: string;
      } = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error ?? "Operation failed."
        );
      }

      setFeedback({
        success: true,
        message: "Media updated successfully.",
      });

      router.refresh();
    } catch (error) {
      setFeedback({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Unable to update media.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    if (!product || !file || busy) return;

    setBusy(true);
    setFeedback(null);

    const form = new FormData();

    form.set("productId", product.id);
    form.set("kind", kind);
    form.set("file", file);

    try {
      const response = await fetch(
        "/api/admin/product-media",
        {
          method: "POST",
          body: form,
        }
      );

      const result: {
        success?: boolean;
        error?: string;
      } = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.error ?? "Upload failed."
        );
      }

      resetFile();

      setFeedback({
        success: true,
        message:
          "File saved and linked to the product.",
      });

      router.refresh();
    } catch (error) {
      setFeedback({
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Upload failed.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="border-b border-blue-100 bg-blue-50/70">
      <div className="mx-auto max-w-7xl px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-700">
              PRODUCT CONTENT MANAGEMENT
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Main image, gallery photos and PDF datasheets
            </p>
          </div>

          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold text-white"
          >
            {open ? "Close Media Manager" : "Manage Product Media"}
          </button>
        </div>

        {open && (
          <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            {products.length === 0 ? (
              <p className="text-sm text-slate-600">
                Create a draft product first.
              </p>
            ) : (
              <>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label
                      htmlFor="media-product"
                      className="mb-2 block text-sm font-bold text-[#102A43]"
                    >
                      Select Draft Product
                    </label>

                    <select
                      id="media-product"
                      value={product?.id ?? ""}
                      disabled={busy}
                      onChange={(event) => {
                        setSelectedId(event.target.value);
                        resetFile();
                        setFeedback(null);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-[#102A43]"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.modelCode} — {p.name}
                          {p.isDemo ? " (Demo)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end">
                    <Link
                      href={`/products/${encodeURIComponent(
                        product.slug
                      )}?preview=1`}
                      className="rounded-lg border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-bold text-blue-700"
                    >
                      Preview Product →
                    </Link>
                  </div>
                </div>

                <div className="mt-7 grid gap-6 lg:grid-cols-[1fr_300px]">
                  <div className="rounded-xl border border-slate-200 p-5">
                    <h2 className="text-lg font-bold text-[#102A43]">
                      Upload Media
                    </h2>

                    <div className="mt-5 flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setKind("IMAGE");
                          resetFile();
                        }}
                        className={`rounded-lg px-5 py-3 text-sm font-bold ${
                          kind === "IMAGE"
                            ? "bg-[#102A43] text-white"
                            : "bg-slate-100 text-[#102A43]"
                        }`}
                      >
                        Gallery Image
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setKind("DATASHEET");
                          resetFile();
                        }}
                        className={`rounded-lg px-5 py-3 text-sm font-bold ${
                          kind === "DATASHEET"
                            ? "bg-[#102A43] text-white"
                            : "bg-slate-100 text-[#102A43]"
                        }`}
                      >
                        PDF Datasheet
                      </button>
                    </div>

                    <input
                      ref={inputRef}
                      type="file"
                      accept={
                        kind === "IMAGE"
                          ? "image/jpeg,image/png,image/webp"
                          : "application/pdf,.pdf"
                      }
                      disabled={busy}
                      onChange={(event) => {
                        setFile(
                          event.target.files?.[0] ?? null
                        );
                      }}
                      className="mt-5 block w-full rounded-lg border border-slate-300 bg-slate-50 p-3 text-sm text-slate-700"
                    />

                    <p className="mt-3 text-xs leading-6 text-slate-500">
                      {kind === "IMAGE"
                        ? "JPG / PNG / WebP, max 5 MB. Automatically optimized."
                        : "PDF only, max 8 MB. Stored outside the public directory."}
                    </p>

                    <button
                      type="button"
                      disabled={!file || busy}
                      onClick={() => void upload()}
                      className="mt-5 rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold text-white disabled:opacity-40"
                    >
                      {busy ? "Processing..." : "Upload & Save →"}
                    </button>
                  </div>

                  <div className="rounded-xl bg-[#102A43] p-6 text-white">
                    <p className="text-xs font-bold uppercase tracking-widest text-blue-300">
                      CURRENT COVER
                    </p>

                    {safeImage(product.imageUrl) ? (
                      <div className="relative mt-5 aspect-[4/3] overflow-hidden rounded-lg bg-white">
                        <Image
                          src={safeImage(product.imageUrl)!}
                          alt={product.name}
                          fill
                          unoptimized
                          sizes="300px"
                          className="object-contain p-3"
                        />
                      </div>
                    ) : (
                      <p className="mt-5 text-sm text-slate-300">
                        No main image selected.
                      </p>
                    )}

                    {legacyCover && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void send("PATCH", {
                            action: "import-cover",
                          })
                        }
                        className="mt-4 text-left text-xs font-bold text-blue-200 underline"
                      >
                        Add existing main image to gallery
                      </button>
                    )}

                    <p className="mt-4 text-xs leading-6 text-slate-300">
                      Main image is shown in the public catalog
                      only after this product is published.
                    </p>
                  </div>
                </div>

                {feedback && (
                  <div
                    role={feedback.success ? "status" : "alert"}
                    className={`mt-6 rounded-xl border p-4 text-sm ${
                      feedback.success
                        ? "border-green-200 bg-green-50 text-green-900"
                        : "border-red-200 bg-red-50 text-red-800"
                    }`}
                  >
                    {feedback.message}
                  </div>
                )}

                <div className="mt-10 border-t border-slate-200 pt-8">
                  <h2 className="text-xl font-bold text-[#102A43]">
                    Gallery Images ({images.length})
                  </h2>

                  {images.length === 0 ? (
                    <p className="mt-4 text-sm text-slate-500">
                      No gallery images yet.
                    </p>
                  ) : (
                    <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {images.map((media, index) => (
                        <div
                          key={media.id}
                          className="rounded-xl border border-slate-200 p-3"
                        >
                          <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-slate-100">
                            <Image
                              src={media.path}
                              alt={`${product.name} view ${index + 1}`}
                              fill
                              unoptimized
                              sizes="300px"
                              className="object-contain p-3"
                            />
                          </div>

                          <div className="mt-3 flex flex-wrap gap-2">
                            {product.imageUrl === media.path && (
                              <span className="rounded bg-blue-100 px-2 py-1 text-xs font-bold text-blue-800">
                                Main
                              </span>
                            )}

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void send("PATCH", {
                                  action: "set-cover",
                                  mediaId: media.id,
                                })
                              }
                              className="rounded border px-2 py-1 text-xs text-slate-700"
                            >
                              Set Main
                            </button>

                            <button
                              type="button"
                              disabled={busy || index === 0}
                              onClick={() =>
                                void send("PATCH", {
                                  action: "move",
                                  mediaId: media.id,
                                  direction: "up",
                                })
                              }
                              className="rounded border px-2 py-1 text-xs text-slate-700 disabled:opacity-30"
                            >
                              ↑
                            </button>

                            <button
                              type="button"
                              disabled={
                                busy ||
                                index === images.length - 1
                              }
                              onClick={() =>
                                void send("PATCH", {
                                  action: "move",
                                  mediaId: media.id,
                                  direction: "down",
                                })
                              }
                              className="rounded border px-2 py-1 text-xs text-slate-700 disabled:opacity-30"
                            >
                              ↓
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    "Delete this image?"
                                  )
                                ) {
                                  void send("DELETE", {
                                    mediaId: media.id,
                                  });
                                }
                              }}
                              className="rounded border border-red-200 px-2 py-1 text-xs text-red-700"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-10 border-t border-slate-200 pt-8">
                  <h2 className="text-xl font-bold text-[#102A43]">
                    PDF Datasheets ({documents.length})
                  </h2>

                  {documents.length === 0 ? (
                    <p className="mt-4 text-sm text-slate-500">
                      No technical PDF files uploaded.
                    </p>
                  ) : (
                    <div className="mt-5 space-y-3">
                      {documents.map((media, index) => (
                        <div
                          key={media.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
                        >
                          <div>
                            <p className="text-sm font-bold text-[#102A43]">
                              {media.originalName ??
                                `Datasheet ${index + 1}`}
                            </p>

                            <Link
                              href={`/api/products/${encodeURIComponent(
                                product.slug
                              )}/datasheets/${media.id}?preview=1`}
                              className="mt-2 inline-block text-xs font-bold text-blue-700 underline"
                            >
                              Download PDF
                            </Link>
                          </div>

                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busy || index === 0}
                              onClick={() =>
                                void send("PATCH", {
                                  action: "move",
                                  mediaId: media.id,
                                  direction: "up",
                                })
                              }
                              className="rounded border px-3 py-2 text-xs disabled:opacity-30"
                            >
                              ↑
                            </button>

                            <button
                              type="button"
                              disabled={
                                busy ||
                                index === documents.length - 1
                              }
                              onClick={() =>
                                void send("PATCH", {
                                  action: "move",
                                  mediaId: media.id,
                                  direction: "down",
                                })
                              }
                              className="rounded border px-3 py-2 text-xs disabled:opacity-30"
                            >
                              ↓
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    "Delete this PDF record?"
                                  )
                                ) {
                                  void send("DELETE", {
                                    mediaId: media.id,
                                  });
                                }
                              }}
                              className="rounded border border-red-200 px-3 py-2 text-xs text-red-700"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
