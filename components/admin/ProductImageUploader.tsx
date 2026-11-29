
"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";

type DraftProduct = {
  id: string;
  name: string;
  modelCode: string;
  imageUrl: string | null;
  isDemo: boolean;
};

type UploadResult = {
  success?: boolean;
  error?: string;
  message?: string;
  imageUrl?: string;
  originalBytes?: number;
  optimizedBytes?: number;
};

type Feedback = {
  type: "success" | "error";
  text: string;
};

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

function formatSize(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export default function ProductImageUploader({
  products,
}: {
  products: DraftProduct[];
}) {
  const router = useRouter();

  const inputRef =
    useRef<HTMLInputElement>(null);

  const previewUrlRef =
    useRef<string | null>(null);

  const [expanded, setExpanded] =
    useState(false);

  const [selectedId, setSelectedId] =
    useState(products[0]?.id ?? "");

  const [file, setFile] =
    useState<File | null>(null);

  const [previewUrl, setPreviewUrl] =
    useState<string | null>(null);

  const [busy, setBusy] =
    useState(false);

  const [feedback, setFeedback] =
    useState<Feedback | null>(null);

  const [images, setImages] = useState<
    Record<string, string>
  >(() =>
    Object.fromEntries(
      products
        .filter(
          (product) =>
            Boolean(product.imageUrl)
        )
        .map((product) => [
          product.id,
          product.imageUrl as string,
        ])
    )
  );

  const selectedProduct =
    products.find(
      (product) =>
        product.id === selectedId
    );

  const currentImage =
    images[selectedId] ??
    selectedProduct?.imageUrl ??
    null;

  /*
   * Object URLs are temporary browser
   * resources created for image previews.
   *
   * This effect only cleans up an
   * external resource on unmount.
   *
   * No React state is updated here.
   */
  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(
          previewUrlRef.current
        );

        previewUrlRef.current = null;
      }
    };
  }, []);

  function releasePreview() {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(
        previewUrlRef.current
      );

      previewUrlRef.current = null;
    }

    setPreviewUrl(null);
  }

  function clearFileSelection() {
    releasePreview();

    setFile(null);

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  function onFileChange(
    nextFile: File | null
  ) {
    setFeedback(null);

    // Remove any previous temporary preview.
    releasePreview();

    if (!nextFile) {
      setFile(null);
      return;
    }

    if (
      !ALLOWED_MIME_TYPES.includes(
        nextFile.type
      )
    ) {
      setFile(null);

      if (inputRef.current) {
        inputRef.current.value = "";
      }

      setFeedback({
        type: "error",
        text:
          "Please choose a JPG, PNG or WebP image.",
      });

      return;
    }

    if (
      nextFile.size === 0 ||
      nextFile.size > MAX_FILE_SIZE
    ) {
      setFile(null);

      if (inputRef.current) {
        inputRef.current.value = "";
      }

      setFeedback({
        type: "error",
        text:
          "The image must be smaller than 5 MB.",
      });

      return;
    }

    /*
     * Create an object URL in response
     * to the user's file selection.
     *
     * Do not create this URL during render
     * or use an effect to set state.
     */
    const objectUrl =
      URL.createObjectURL(nextFile);

    previewUrlRef.current =
      objectUrl;

    setPreviewUrl(objectUrl);
    setFile(nextFile);
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (
      busy ||
      !file ||
      !selectedId
    ) {
      return;
    }

    setBusy(true);
    setFeedback(null);

    const formData =
      new FormData();

    formData.set(
      "productId",
      selectedId
    );

    formData.set(
      "image",
      file
    );

    try {
      const response = await fetch(
        "/api/admin/product-images",
        {
          method: "POST",
          body: formData,
          cache: "no-store",
          credentials: "same-origin",
        }
      );

      const result =
        (await response
          .json()
          .catch(
            () => ({})
          )) as UploadResult;

      if (
        !response.ok ||
        result.success !== true ||
        !result.imageUrl
      ) {
        throw new Error(
          result.error ??
            "Image upload failed."
        );
      }

      const savedPath =
        result.imageUrl;

      setImages((previous) => ({
        ...previous,
        [selectedId]: savedPath,
      }));

      clearFileSelection();

      const sizeInformation =
        typeof result.originalBytes ===
          "number" &&
        typeof result.optimizedBytes ===
          "number"
          ? ` Image size: ${formatSize(
              result.originalBytes
            )} → ${formatSize(
              result.optimizedBytes
            )}.`
          : "";

      setFeedback({
        type: "success",
        text:
          "Image saved." +
          sizeInformation,
      });

      /*
       * Refresh server-rendered product
       * data after the upload succeeds.
       */
      router.refresh();
    } catch (error) {
      setFeedback({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unexpected upload error.",
      });
    } finally {
      setBusy(false);
    }
  }

  const imageToDisplay =
    previewUrl ?? currentImage;

  return (
    <section className="border-b border-blue-100 bg-blue-50/70">
      <div className="mx-auto max-w-7xl px-5 py-4 sm:px-6">

        {/* Upload toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-700">
              PRODUCT MEDIA MANAGEMENT
            </p>

            <p className="mt-1 text-sm text-slate-600">
              Upload a photo and link it
              directly to a draft product.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setExpanded(
                (current) => !current
              );
            }}
            aria-expanded={expanded}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold transition hover:bg-blue-700"
            style={{
              color: "#ffffff",
            }}
          >
            {expanded
              ? "Close Image Uploader"
              : "Upload Product Image"}

            <span aria-hidden="true">
              {expanded ? "−" : "+"}
            </span>
          </button>
        </div>

        {/* Upload form */}
        {expanded && (
          <div className="mt-5 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm sm:p-8">

            <div className="mb-7">
              <h2 className="text-2xl font-bold text-[#102A43]">
                Upload a Product Photo
              </h2>

              <p className="mt-3 text-sm leading-7 text-slate-600">
                Select an existing draft product,
                choose an image from your computer
                and upload. The image path will
                be saved automatically.
              </p>
            </div>

            {products.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-6">
                <p className="text-sm font-bold text-[#102A43]">
                  No Draft Products Available
                </p>

                <p className="mt-2 text-sm text-slate-600">
                  Create a draft product below
                  before uploading a photo.
                </p>
              </div>
            ) : (
              <form
                onSubmit={handleSubmit}
                className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]"
              >
                {/* Form controls */}
                <div className="min-w-0 space-y-6">

                  <div>
                    <label
                      htmlFor="upload-product"
                      className="mb-2 block text-sm font-bold text-[#102A43]"
                    >
                      01. Select a Draft Product
                    </label>

                    <select
                      id="upload-product"
                      value={selectedId}
                      disabled={busy}
                      onChange={(event) => {
                        setSelectedId(
                          event.target.value
                        );

                        clearFileSelection();
                        setFeedback(null);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-[#102A43] focus:border-blue-500 focus:outline-none"
                    >
                      {products.map(
                        (product) => (
                          <option
                            key={product.id}
                            value={product.id}
                          >
                            {product.modelCode}
                            {" — "}
                            {product.name}
                            {product.isDemo
                              ? " (Demo)"
                              : ""}
                          </option>
                        )
                      )}
                    </select>

                    {selectedProduct?.isDemo && (
                      <p className="mt-3 text-xs leading-6 text-amber-700">
                        This is a Demo product.
                        Photos can be tested,
                        but the product must
                        remain unpublished.
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="upload-image"
                      className="mb-2 block text-sm font-bold text-[#102A43]"
                    >
                      02. Choose an Image
                    </label>

                    <input
                      ref={inputRef}
                      id="upload-image"
                      name="image"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      required
                      disabled={busy}
                      onChange={(event) => {
                        onFileChange(
                          event.target.files?.[0] ??
                            null
                        );
                      }}
                      className="block w-full cursor-pointer rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-700 file:mr-4 file:rounded-md file:border-0 file:bg-blue-100 file:px-4 file:py-2 file:font-semibold file:text-blue-700"
                    />

                    <p className="mt-3 text-xs leading-6 text-slate-500">
                      JPG, PNG or WebP,
                      maximum 5 MB.
                      The server will resize
                      and convert the image
                      to WebP.
                    </p>

                    {file && (
                      <p className="mt-3 break-words text-xs font-semibold text-blue-700">
                        Selected: {file.name}
                        {" · "}
                        {formatSize(file.size)}
                      </p>
                    )}
                  </div>

                  <div className="rounded-xl border border-blue-100 bg-blue-50 p-4">
                    <p className="text-sm font-bold text-[#102A43]">
                      03. Save to Product
                    </p>

                    <p className="mt-2 text-xs leading-6 text-slate-600">
                      The uploaded image becomes
                      this product&apos;s primary
                      image. Existing saved
                      images are not deleted
                      automatically.
                    </p>
                  </div>

                  {feedback && (
                    <div
                      role={
                        feedback.type === "success"
                          ? "status"
                          : "alert"
                      }
                      className={`rounded-xl border p-4 text-sm leading-7 ${
                        feedback.type === "success"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                          : "border-red-200 bg-red-50 text-red-800"
                      }`}
                    >
                      {feedback.text}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={
                      busy ||
                      !file ||
                      !selectedId
                    }
                    className="rounded-lg bg-blue-600 px-7 py-4 text-sm font-bold transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    style={{
                      color: "#ffffff",
                    }}
                  >
                    {busy
                      ? "Uploading Image..."
                      : "Upload & Save Image →"}
                  </button>

                  <p className="text-xs leading-6 text-slate-500">
                    Save any other unsaved
                    product edits before
                    uploading an image.
                    This operation refreshes
                    the product list.
                  </p>
                </div>

                {/* Preview panel */}
                <aside className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50 p-5">
                  <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                    IMAGE PREVIEW
                  </p>

                  <div className="relative mt-4 flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white">
                    {imageToDisplay ? (
                      <Image
                        src={imageToDisplay}
                        alt={
                          selectedProduct?.name ??
                          "Product photo preview"
                        }
                        width={480}
                        height={360}
                        unoptimized
                        className="h-full w-full object-contain p-3"
                      />
                    ) : (
                      <div className="text-center text-slate-400">
                        <p className="text-4xl">
                          ◇
                        </p>

                        <p className="mt-3 text-xs">
                          No image selected
                        </p>
                      </div>
                    )}
                  </div>

                  {currentImage && (
                    <p className="mt-4 break-all text-xs leading-6 text-slate-600">
                      Current saved image:
                      {" "}
                      {currentImage}
                    </p>
                  )}

                  <Link
                    href="/products?preview=1"
                    className="mt-5 inline-flex text-sm font-bold text-blue-700 hover:text-blue-900"
                  >
                    Open Catalog Preview →
                  </Link>
                </aside>
              </form>
            )}

            <div className="mt-7 border-t border-slate-200 pt-5">
              <p className="text-xs leading-6 text-slate-500">
                Use only images you own
                or have permission to display.
                Uploaded files are stored
                in the public website directory.
                Do not upload confidential
                supplier materials.
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
