"use client";

import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { confirmDelivery, issueCustomerLink, revokeCustomerLink } from "@/app/quotation/actions";

export default function CustomerLink({ revisionId }: { revisionId: string }) {
  const router = useRouter();
  const [generation, setGeneration] = useState("");
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [link, setLink] = useState("");
  const [status, setStatus] = useState("");
  const [busy, start] = useTransition();
  function change(revoke: boolean) {
    start(async () => {
      setLink("");
      setGeneration("");
      setCode("");
      setVerified(false);
      try {
        if (revoke) {
          await revokeCustomerLink(revisionId);
          router.refresh();
          setStatus("Customer access revoked.");
          return;
        }
        const result = await issueCustomerLink(revisionId);
        if (!result) {
          setStatus("This version is unavailable for delivery.");
          return;
        }
        setGeneration(result.generation);
        router.refresh();
        setLink(window.location.origin + "/quotation#" + result.token);
        setStatus("Expires " + new Date(result.expiresAt).toUTCString());
      } catch {
        setStatus("Unable to update customer access.");
      }
    });
  }
  return (
    <div className="mt-4 space-y-2">
      <div className="flex flex-wrap gap-4 text-sm font-semibold">
        <button disabled={busy} onClick={() => change(false)} className="text-blue-700">
          <AdminUiText k={"Generate new customer link"} />
        </button>
        <button disabled={busy} onClick={() => change(true)} className="text-red-700">
          <AdminUiText k={"Revoke link"} />
        </button>
      </div>
      {link && (
        <FinalUiElement
          as="input"
          i18nFields={["aria-label"]}
          aria-label="Customer quotation link"
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
          className="w-full rounded border border-slate-300 p-2 text-sm"
        />
      )}
      {generation && !code && (
        <div className="space-y-2 text-sm">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={verified}
              onChange={(e) => setVerified(e.target.checked)}
            />
            <AdminUiText
              k={
                "I delivered this link and verified the named buyer by calling an independently confirmed number."
              }
            />
          </label>
          <button
            disabled={!verified || busy}
            className="font-semibold text-blue-700 disabled:opacity-50"
            onClick={() =>
              start(async () => {
                try {
                  const value = await confirmDelivery(revisionId, generation, verified);
                  setCode(value ?? "");
                  setStatus(
                    value ? "Give this code during the verified call." : "Link unavailable.",
                  );
                  router.refresh();
                } catch {
                  setStatus("Unable to confirm delivery.");
                }
              })
            }
          >
            <AdminUiText k={"Issue separate confirmation code"} />
          </button>
        </div>
      )}
      {code && (
        <FinalUiElement
          as="input"
          i18nFields={["aria-label"]}
          aria-label="Buyer confirmation code"
          readOnly
          value={code}
          onFocus={(e) => e.target.select()}
          className="w-full rounded border p-2"
        />
      )}
      <p role="status" className="text-sm text-slate-600">
        {status}
      </p>
    </div>
  );
}
