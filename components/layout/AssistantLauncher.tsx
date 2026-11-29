"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

const Assistant = dynamic(() => import("./FloatingAssistant"));

export default function AssistantLauncher() {
  const [opened, setOpened] = useState(false);
  if (opened) return <Assistant />;
  return <button type="button" aria-label="Open AI chat" aria-expanded={false} onClick={() => setOpened(true)}
    className="fixed bottom-5 right-4 z-[90] rounded-full bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-lg sm:bottom-6 sm:right-6">
    AI Assistant
  </button>;
}
