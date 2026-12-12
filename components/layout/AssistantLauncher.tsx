"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { MessageSquare } from "lucide-react";
import { T, t, useLanguage } from "@/components/i18n/LanguageProvider";

const Assistant = dynamic(() => import("./FloatingAssistant"));

export default function AssistantLauncher() {
  const { locale } = useLanguage();
  const [opened, setOpened] = useState(false);
  if (opened) return <Assistant />;
  return <button type="button" aria-label={t("Open AI chat", locale)} aria-expanded={false} onClick={() => setOpened(true)}
    className="relative z-[90] m-4 inline-flex self-end items-center gap-2 rounded-full border border-blue-300/40 bg-[#102a43] px-4 py-3 text-sm font-semibold text-white shadow-xl transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:fixed sm:bottom-6 sm:right-6 sm:m-0">
    <MessageSquare size={18} aria-hidden="true" /> <T k="AI Assistant" />
  </button>;
}
