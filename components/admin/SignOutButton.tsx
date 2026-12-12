
"use client";

import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export default function SignOutButton() {
  const [isSigningOut, setIsSigningOut] =
    useState(false);

  const [error, setError] = useState("");

  async function handleSignOut() {
    if (isSigningOut) return;

    setIsSigningOut(true);
    setError("");

    try {
      const result = await authClient.signOut();

      if (result.error) {
        throw new Error("Sign out failed.");
      }

      window.location.replace("/admin/login");
    } catch {
      setError("Unable to sign out. Please retry.");
      setIsSigningOut(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        onClick={handleSignOut}
        disabled={isSigningOut}
        className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-[#102A43] transition hover:bg-slate-50 disabled:opacity-60"
      >
        {isSigningOut ? <FinalUiText k={"Signing Out..."} /> : <FinalUiText k={"Sign Out"} />}
      </button>

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
