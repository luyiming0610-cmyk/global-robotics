
"use client";

import { LocalizedElement as FinalUiElement, T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { authClient } from "@/lib/auth-client";

export default function AdminLoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [isSubmitting, setIsSubmitting] =
    useState(false);

  const [errorMessage, setErrorMessage] =
    useState("");

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (isSubmitting) return;

    setIsSubmitting(true);
    setErrorMessage("");

    try {
      const { error } = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password,
        rememberMe: false,
      });

      if (error) {
        setErrorMessage(
          "Login failed. Please check your email and password."
        );

        return;
      }

      // Navigate through the Next.js App Router.
      // The protected dashboard verifies the session
      // and administrator role on the server.
      router.replace("/admin");
      router.refresh();
    } catch {
      setErrorMessage(
        "Unable to connect to the authentication service. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-[75vh] items-center justify-center bg-slate-50 px-5 py-16">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/5">

        {/* Login Header */}
        <div className="bg-[#102A43] px-7 py-9 text-white">
          <div className="flex size-12 items-center justify-center rounded-xl bg-blue-600">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              className="size-7"
              aria-hidden="true"
            >
              <rect
                x="5"
                y="10"
                width="14"
                height="11"
                rx="2"
              />

              <path d="M8 10V7a4 4 0 0 1 8 0v3" />

              <path d="M12 14v3" />
            </svg>
          </div>

          <p className="mt-6 text-xs font-bold uppercase tracking-[0.2em] text-blue-300">
            Global Robotics
          </p>

          <h1 className="mt-2 text-3xl font-bold"><AdminUiText k={"Admin Sign In"} /></h1>
        </div>

        {/* Login Form */}
        <form
          onSubmit={handleSubmit}
          className="space-y-6 p-7"
        >
          {/* Error Message */}
          {errorMessage && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
            >
              {errorMessage}
            </div>
          )}

          {/* Email */}
          <div>
            <label
              htmlFor="admin-email"
              className="mb-2 block text-sm font-semibold text-[#102A43]"
            ><AdminUiText k={"Administrator Email"} /></label>

            <input
              id="admin-email"
              name="email"
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              value={email}
              onChange={(event) =>
                setEmail(event.target.value)
              }
              placeholder="admin@example.com"
              disabled={isSubmitting}
              className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:opacity-60"
            />
          </div>

          {/* Password */}
          <div>
            <label
              htmlFor="admin-password"
              className="mb-2 block text-sm font-semibold text-[#102A43]"
            ><AdminUiText k={"Password"} /></label>

            <FinalUiElement as="input" i18nFields={["placeholder"]}
              id="admin-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) =>
                setPassword(event.target.value)
              }
              placeholder="Enter your password"
              disabled={isSubmitting}
              className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:opacity-60"
            />
          </div>

          {/* Login Button */}
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex w-full items-center justify-center rounded-lg bg-blue-600 px-5 py-4 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting
              ? <FinalUiText k={"Signing In..."} />
              : <FinalUiText k={"Sign In to Dashboard"} />}
          </button>

          <p className="text-center text-xs leading-5 text-slate-500"><AdminUiText k={"Authorized administrators only. Public registration is disabled."} /></p>

          <div className="border-t border-slate-200 pt-5 text-center">
            <Link
              href="/"
              className="text-sm font-semibold text-blue-600 hover:text-blue-800"
            ><AdminUiText k={"← Return to Website"} /></Link>
          </div>
        </form>
      </div>
    </main>
  );
}
