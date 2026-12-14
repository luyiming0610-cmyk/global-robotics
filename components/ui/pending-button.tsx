"use client";
import { useFormStatus } from "react-dom";
import type { ComponentProps } from "react";
import { useLanguage } from "@/components/i18n/LanguageProvider";

export function PendingButton({ children, disabled, ...props }: ComponentProps<"button">) {
  const { pending } = useFormStatus();
  const { locale } = useLanguage();
  return <button {...props} type="submit" disabled={disabled || pending} aria-busy={pending}>{pending ? (locale === "en" ? "Loading…" : "正在提交…") : children}</button>;
}
