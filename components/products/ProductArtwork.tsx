
"use client";

import Image from "next/image";
import { useState } from "react";
import { useLanguage } from "@/components/i18n/LanguageProvider";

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
  const { locale } = useLanguage();
  const [imageFailed, setImageFailed] =
    useState(false);

  const imagePath = safeImagePath(src);

  const showImage =
    imagePath !== null && !imageFailed;

  const isDetail = variant === "detail";

  return (
    <div
      className={`gr-product-art group relative w-full overflow-hidden ${
        isDetail
          ? "gr-art-detail aspect-[5/4] rounded-xl"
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
          className="object-contain p-3"
          onError={() => {
            setImageFailed(true);
          }}
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-5 text-center">
          <p className="gr-overline">{locale === "en" ? "IMAGE PENDING" : "图片待补充"}</p>
          <p className="font-mono text-sm font-medium text-slate-700 break-all">{modelCode}</p>
          <p className="text-xs text-slate-500">{locale === "en" ? "Product imagery has not been verified." : "产品图片尚未核实。"}</p>
        </div>
      )}


    </div>
  );
}
