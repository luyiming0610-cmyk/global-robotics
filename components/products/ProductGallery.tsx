
"use client";

import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";

import ProductArtwork from "@/components/products/ProductArtwork";

type GalleryImage = {
  src: string;
  alt: string;
};

type Props = {
  images: GalleryImage[];
  name: string;
  modelCode: string;
};

export default function ProductGallery({
  images,
  name,
  modelCode,
}: Props) {
  const [active, setActive] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const safeImages = images.filter((image) =>
    /^\/product-images\/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp|avif)$/i.test(
      image.src
    )
  );

  const selected =
    safeImages[active] ?? safeImages[0];

  useEffect(() => {
    if (!zoomed) return;

    const trigger = triggerRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setZoomed(false);
      if (event.key === "Tab") {
        const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
        if (!buttons?.length) return;
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
      if (event.key === "ArrowLeft" && safeImages.length > 1) setActive(value => (value - 1 + safeImages.length) % safeImages.length);
      if (event.key === "ArrowRight" && safeImages.length > 1) setActive(value => (value + 1) % safeImages.length);
    }

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      trigger?.focus();
    };
  }, [zoomed, safeImages.length]);

  function previous() {
    setActive((current) =>
      (current - 1 + safeImages.length) %
      safeImages.length
    );
  }

  function next() {
    setActive((current) =>
      (current + 1) % safeImages.length
    );
  }

  if (safeImages.length === 0) {
    return (
      <ProductArtwork
        name={name}
        modelCode={modelCode}
        variant="detail"
        priority
      />
    );
  }

  return (
    <div>
      <div className="relative aspect-[5/4] overflow-hidden rounded-3xl border border-slate-200 bg-[#EEF3F8]">
        <Image
          src={selected.src}
          alt={selected.alt}
          fill
          priority
          sizes="(max-width: 1024px) 100vw, 55vw"
          className="object-contain p-6 sm:p-9"
        />

        <FinalUiElement as="button" i18nFields={["aria-label"]}
          type="button"
          ref={triggerRef}
          aria-label="Enlarge product image"
          onClick={() => setZoomed(true)}
          className="absolute inset-0 cursor-zoom-in"
        />

        <span className="pointer-events-none absolute bottom-4 left-4 rounded-full bg-white/90 px-4 py-2 text-xs font-bold text-[#102A43] shadow">
          {active + 1} / {safeImages.length}
        </span>

        {safeImages.length > 1 && (
          <div className="absolute bottom-4 right-4 flex gap-2">
            <FinalUiElement as="button" i18nFields={["aria-label"]}
              type="button"
              onClick={previous}
              aria-label="Previous image"
              className="rounded-full bg-white px-4 py-2 font-bold text-[#102A43] shadow"
            >
              ←
            </FinalUiElement>

            <FinalUiElement as="button" i18nFields={["aria-label"]}
              type="button"
              onClick={next}
              aria-label="Next image"
              className="rounded-full bg-white px-4 py-2 font-bold text-[#102A43] shadow"
            >
              →
            </FinalUiElement>
          </div>
        )}
      </div>

      {safeImages.length > 1 && (
        <div className="mt-4 flex gap-3 overflow-x-auto pb-2">
          {safeImages.map((image, index) => (
            <button
              key={`${image.src}-${index}`}
              type="button"
              onClick={() => setActive(index)}
              aria-label={`Show product image ${index + 1}`}
              aria-pressed={active === index}
              className={`relative size-24 shrink-0 overflow-hidden rounded-xl border-2 bg-white ${
                active === index
                  ? "border-blue-600"
                  : "border-slate-200"
              }`}
            >
              <Image
                src={image.src}
                alt={image.alt}
                fill
                sizes="96px"
                className="object-contain p-2"
              />
            </button>
          ))}
        </div>
      )}

      {zoomed && (
        <FinalUiElement as="div" i18nFields={["aria-label"]}
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Enlarged product image"
          className="fixed inset-0 z-[110] flex items-center justify-center bg-[#071827]/95 p-4 sm:p-10"
        >
          <button
            type="button"
            onClick={() => setZoomed(false)}
            ref={closeRef}
            className="absolute right-5 top-5 z-20 rounded-full bg-white px-5 py-3 text-sm font-bold text-[#102A43]"
          >
            Close ✕
          </button>

          <div className="relative h-[75vh] w-full max-w-6xl">
            <Image
              src={selected.src}
              alt={selected.alt}
              fill
              sizes="100vw"
              className="object-contain"
            />
          </div>

          {safeImages.length > 1 && (
            <div className="absolute bottom-6 left-1/2 flex -translate-x-1/2 gap-3">
              <FinalUiElement as="button" i18nFields={["aria-label"]}
                type="button"
                onClick={previous}
                aria-label="Previous image"
                className="rounded-full bg-white px-5 py-3 font-bold text-[#102A43]"
              >
                ←
              </FinalUiElement>

              <FinalUiElement as="button" i18nFields={["aria-label"]}
                type="button"
                onClick={next}
                aria-label="Next image"
                className="rounded-full bg-white px-5 py-3 font-bold text-[#102A43]"
              >
                →
              </FinalUiElement>
            </div>
          )}
        </FinalUiElement>
      )}
    </div>
  );
}
