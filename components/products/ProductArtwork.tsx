
"use client";

import Image from "next/image";
import { useState } from "react";

type ProductArtworkProps = {
  src?: string | null;
  name: string;
  modelCode: string;
  variant?: "card" | "detail";
  priority?: boolean;
};

/**
 * Only local product image paths are supported.
 * External URLs and unexpected paths are rejected.
 */
function safeImagePath(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null;
  }

  const path = value.trim();

  const valid =
    /^\/product-images\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.(?:jpg|jpeg|png|webp|avif)$/i.test(
      path
    );

  return valid ? path : null;
}

export default function ProductArtwork({
  src,
  name,
  modelCode,
  variant = "card",
  priority = false,
}: ProductArtworkProps) {
  const [imageFailed, setImageFailed] =
    useState(false);

  const imagePath = safeImagePath(src);

  const showImage =
    imagePath !== null && !imageFailed;

  const isDetail = variant === "detail";

  return (
    <div
      className={`group relative w-full overflow-hidden bg-[#EEF3F8] ${
        isDetail
          ? "aspect-[5/4] rounded-3xl"
          : "aspect-[4/3]"
      }`}
    >
      {showImage ? (
        <Image
          src={imagePath}
          alt={`${name} - ${modelCode}`}
          fill
          loading={priority ? "eager" : undefined}
          fetchPriority={priority ? "high" : undefined}
          sizes={
            isDetail
              ? "(max-width: 1024px) 100vw, 55vw"
              : "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 30vw"
          }
          className="object-contain p-7 transition-transform duration-500 group-hover:scale-[1.03]"
          onError={() => {
            setImageFailed(true);
          }}
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-7 text-center">
          <div
            aria-hidden="true"
            className="absolute left-1/2 top-1/2 size-[75%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-blue-200"
          />

          <div
            aria-hidden="true"
            className="absolute left-1/2 top-1/2 size-[52%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-blue-200"
          />

          <div className="relative z-10 flex flex-col items-center">
            <svg
              viewBox="0 0 64 64"
              fill="none"
              className={`text-blue-600 ${
                isDetail ? "size-20" : "size-14"
              }`}
              aria-hidden="true"
            >
              <path
                d="M32 5 55 18v28L32 59 9 46V18L32 5Z"
                stroke="currentColor"
                strokeWidth="2.5"
              />

              <path
                d="M19 25 32 18l13 7v15l-13 7-13-7V25Z"
                stroke="currentColor"
                strokeWidth="2.5"
              />

              <path
                d="m19 25 13 8 13-8M32 33v14"
                stroke="currentColor"
                strokeWidth="2.5"
              />
            </svg>

            <p
              className={`mt-5 font-bold tracking-wide text-[#102A43] ${
                isDetail
                  ? "text-2xl"
                  : "text-lg"
              }`}
            >
              {modelCode}
            </p>

            <p className="mt-2 text-xs font-medium uppercase tracking-wider text-slate-500">
              Image pending
            </p>
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-gradient-to-r from-[#102A43] via-blue-600 to-blue-300" />
    </div>
  );
}
