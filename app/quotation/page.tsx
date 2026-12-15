"use client";

import { useEffect, useState } from "react";
import { readCustomerQuotation, respondToQuotation } from "./actions";

type Quote = Awaited<ReturnType<typeof readCustomerQuotation>>;

export default function CustomerQuotation() {
  const [quote, setQuote] = useState<Quote | undefined>(undefined);
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState<"ACCEPTED" | "DECLINED" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function decide() {
    if (!choice || busy) return;
    const token = window.location.hash.slice(1);
    setBusy(true);
    try {
      const ok = await respondToQuotation(token, code.trim(), choice, reason);
      const current = await readCustomerQuotation(token);
      if (window.location.hash.slice(1) !== token) return;
      setQuote(current);
      setCode("");
      setMessage(ok || current?.decision ? "" : "Confirmation failed. Check your code and link.");
    } catch {
      setMessage("Unable to record feedback.");
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/quotation/pdf", {
        method: "POST",
        cache: "no-store",
        headers: { Authorization: "Bearer " + window.location.hash.slice(1) },
      });
      if (!response.ok) throw new Error();
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = (quote?.quotationNumber ?? "Quotation") + "-V" + quote?.version + ".pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setMessage("PDF unavailable. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let sequence = 0;
    function load() {
      const attempt = ++sequence;
      setQuote(undefined);
      setReason("");
      setCode("");
      setChoice(null);
      setMessage("");
      readCustomerQuotation(window.location.hash.slice(1)).then(
        (value) => {
          if (attempt === sequence) setQuote(value);
        },
        () => {
          if (attempt === sequence) setQuote(null);
        },
      );
    }
    load();
    window.addEventListener("hashchange", load);
    window.addEventListener("pageshow", load);
    return () => {
      sequence++;
      window.removeEventListener("hashchange", load);
      window.removeEventListener("pageshow", load);
    };
  }, []);

  if (!quote)
    return (
      <main className="mx-auto max-w-3xl px-6 py-16 text-[#102A43]" role="status">
        {quote === null ? "Quotation unavailable." : "Loading quotation…"}
      </main>
    );
  return (
    <main className="mx-auto max-w-4xl space-y-7 px-5 py-12 text-[#102A43]">
      <header className="border-b border-slate-200 pb-6">
        <p className="font-semibold text-blue-700">Global Robotics · Quotation</p>
        <h1 className="mt-2 break-words text-3xl font-bold">{quote.quotationNumber}</h1>
        <p>
          Version {quote.version} · Valid through {quote.validUntil}
        </p>
      </header>
      {quote.decision && (
        <p role="status" data-gr-banner="true" className="font-semibold">
          Feedback: {quote.decision}
          {quote.reason && " · " + quote.reason}
        </p>
      )}
      {message && (
        <p role="alert" data-gr-banner="true">
          {message}
        </p>
      )}
      <section>
        <h2 className="font-bold">{quote.companyName}</h2>
        <p>
          {quote.contactName} · {quote.companyCountry}
        </p>
      </section>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              {["Item", "Quantity", "Unit price", "Amount"].map((title, index) => (
                <th key={title} data-gr-numeric={index > 0} className="p-2">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {quote.lines.map((line, i) => (
              <tr key={i} className="border-t border-slate-200">
                <td className="p-2">
                  {line.modelCode} {line.description}
                  {line.requirements && <p className="whitespace-pre-wrap">{line.requirements}</p>}
                </td>
                <td className="p-2" data-gr-numeric="true">
                  {line.quantity}
                </td>
                <td className="p-2" data-gr-numeric="true">
                  {quote.currency} {line.unitPrice}
                </td>
                <td className="p-2" data-gr-numeric="true">
                  {line.amount}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-right font-bold">Total {quote.subtotal}</p>
      <dl className="grid gap-3 sm:grid-cols-2">
        {[
          ["Incoterm", quote.incoterm],
          ["Delivery place", quote.deliveryPlace],
          ["Lead time", quote.leadTime],
          ["Payment terms", quote.paymentTerms],
        ]
          .filter(([, value]) => value !== "Not specified")
          .map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-slate-500">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <section className="space-y-4 border-t border-slate-200 pt-5">
        <button
          onClick={download}
          disabled={busy}
          className="rounded border px-4 py-2 text-blue-700"
        >
          Download PDF
        </button>
        {quote.decision ? null : quote.canRespond ? (
          <>
            <div className="flex flex-wrap gap-3">
              {(["ACCEPTED", "DECLINED"] as const).map((value) => (
                <button
                  key={value}
                  aria-pressed={choice === value}
                  disabled={busy}
                  onClick={() => setChoice(value)}
                  className="rounded border px-4 py-2 aria-pressed:bg-blue-700 aria-pressed:text-white"
                >
                  {value === "ACCEPTED" ? "Accept Quote" : "Decline Quote"}
                </button>
              ))}
            </div>
            {choice && (
              <form
                className="grid max-w-lg gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void decide();
                }}
              >
                <label>
                  Confirmation code
                  <input
                    autoComplete="off"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="block w-full rounded border p-2"
                  />
                </label>
                {choice === "DECLINED" && (
                  <label>
                    Reason (optional)
                    <textarea
                      maxLength={1000}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="block w-full rounded border p-2"
                    />
                  </label>
                )}
                <p className="text-sm">
                  Feedback on this quotation does not place a purchase order.
                </p>
                <button
                  disabled={busy}
                  aria-busy={busy}
                  data-gr-primary="true"
                  className="rounded bg-blue-700 p-2 text-white"
                >
                  {busy ? "Loading…" : "Confirm feedback"}
                </button>
              </form>
            )}
          </>
        ) : (
          <p>Buyer confirmation pending.</p>
        )}
      </section>
    </main>
  );
}
