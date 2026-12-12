
"use client";

import { LocalizedOption as FinalUiOption, LocalizedElement as FinalUiElement, T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { useActionState, useState } from "react";
import Link from "next/link";
import { MAX_LINE_QUANTITY } from "@/lib/business-limits";
import { formatQuotationMoney } from "@/lib/quotation-review";

import {
  saveQuotation,
  type SaveQuotationState,
} from "@/app/admin/inquiries/[id]/quote/actions";

type QuoteRow = {
  key: string;
  inquiryItemId: string;
  modelCode: string;
  description: string;
  quantity: string;
  unitPrice: string;
};

type QuoteValues = {
  currency: string;
  incoterm: string;
  deliveryPlace: string;
  leadTime: string;
  paymentTerms: string;
  validUntil: string;
  notes: string;
  status: string;
};

type Props = {
  inquiryId: string;
  quotationNumber: string;
  initialRows: Omit<QuoteRow, "key">[];
  initialQuote: QuoteValues;
  inquiryItems: {id:string;label:string}[];
};

const INITIAL_STATE: SaveQuotationState = {
  ok: false,
  message: "",
  fieldErrors: {},
  reviewIssues: [],
};

const PRICE_RE =
  /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/;

const inputClass =
  "mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-[#102A43] outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

function priceToCents(value: string): bigint | null {
  if (!PRICE_RE.test(value)) return null;

  const [whole, fraction = ""] = value.split(".");

  return (
    BigInt(whole) * BigInt(100) +
    BigInt(fraction.padEnd(2, "0"))
  );
}

function formatMoney(
  cents: bigint,
  currency: string
): string {
  return formatQuotationMoney(cents, currency);
}

export default function QuotationEditor({
  inquiryId,
  quotationNumber,
  initialRows,
  initialQuote,
  inquiryItems,
}: Props) {
  const [state, formAction, isPending] =
    useActionState(saveQuotation, INITIAL_STATE);

  const [fields, setFields] = useState(initialQuote);

  const [rows, setRows] = useState<QuoteRow[]>(() => {
    const source =
      initialRows.length > 0
        ? initialRows
        : [
            {
              inquiryItemId: "",
              modelCode: "",
              description: "",
              quantity: "1",
              unitPrice: "",
            },
          ];

    return source.map((row, index) => ({
      ...row,
      key: `initial-${index}`,
    }));
  });

  const locked = initialQuote.status !== "DRAFT";

  const reviewUrl =
    `/admin/inquiries/${inquiryId}/quote/review`;

  const buyerPreviewUrl =
    `/admin/inquiries/${inquiryId}/quote/buyer-preview`;

  function changeField(
    field: keyof QuoteValues,
    value: string
  ) {
    setFields((previous) => ({
      ...previous,
      [field]: value,
    }));
  }

  function changeRow(
    key: string,
    field: keyof Omit<QuoteRow, "key">,
    value: string
  ) {
    setRows((previous) =>
      previous.map((row) =>
        row.key === key
          ? { ...row, [field]: value }
          : row
      )
    );
  }

  function addRow() {
    if (rows.length >= 12) return;

    setRows((previous) => [
      ...previous,
      {
        key: crypto.randomUUID(),
        inquiryItemId: "",
        modelCode: "",
        description: "",
        quantity: "1",
        unitPrice: "",
      },
    ]);
  }

  function removeRow(key: string) {
    if (rows.length <= 1) return;

    setRows((previous) =>
      previous.filter((row) => row.key !== key)
    );
  }

  let enteredTotal = BigInt(0);
  let missingPrices = 0;
  let invalidRows = 0;

  for (const row of rows) {
    const priceText = row.unitPrice.trim();
    const quantity = Number(row.quantity);

    if (!priceText) {
      missingPrices++;
      continue;
    }

    const price = priceToCents(priceText);

    if (
      price === null ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_LINE_QUANTITY
    ) {
      invalidRows++;
      continue;
    }

    enteredTotal += price * BigInt(quantity);
  }

  const pricesComplete =
    missingPrices === 0 &&
    invalidRows === 0 &&
    rows.length > 0;

  function fieldError(name: string) {
    return state.fieldErrors[name] ?? "";
  }

  return (
    <form action={formAction} className="space-y-8">
      <input
        type="hidden"
        name="inquiryId"
        value={inquiryId}
      />

      <input
        type="hidden"
        name="lines"
        value={JSON.stringify(
          rows.map((row) => ({
            inquiryItemId: row.inquiryItemId,
            modelCode: row.modelCode,
            description: row.description,
            quantity: row.quantity,
            unitPrice: row.unitPrice,
          }))
        )}
      />

      {locked && (
        <section
          role="status"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-6"
        >
          <p className="text-base font-bold text-amber-950"><AdminUiText k={"This quotation is locked."} /></p>

          <p className="mt-2 text-sm leading-7 text-amber-900"><AdminUiText k={"Current status:"} />{" "}{initialQuote.status}<AdminUiText k={". To change prices or commercial terms, reopen this quotation as DRAFT in the Review workspace."} /></p>

          <Link
            href={reviewUrl}
            className="mt-4 inline-flex rounded-lg bg-[#102A43] px-5 py-3 text-sm font-bold"
            style={{ color: "#ffffff" }}
          ><AdminUiText k={"Open Review / Reopen Draft"} /></Link>
        </section>
      )}

      <fieldset
        disabled={locked || isPending}
        className="space-y-8"
      >
        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>

              <h2 className="mt-3 text-2xl font-bold text-[#102A43]"><AdminUiText k={"Quotation Details"} /></h2>

              <p className="mt-2 font-mono text-xs text-slate-500">
                {quotationNumber}
              </p>
            </div>

            <span
              className={`rounded-full px-4 py-2 text-xs font-bold ${
                locked
                  ? "bg-amber-100 text-amber-900"
                  : "bg-blue-100 text-blue-800"
              }`}
            >
              {initialQuote.status}
            </span>
          </div>

          <p className="mt-5 rounded-lg bg-blue-50 p-4 text-sm leading-7 text-blue-900"><AdminUiText k={"Drafts may contain unfinished commercial information. Only basic data-format errors prevent saving. The Review workspace checks whether the quotation is ready."} /></p>

          <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="quote-currency"
                className="text-sm font-bold text-[#102A43]"
              ><AdminUiText k={"Currency"} /></label>

              <select
                id="quote-currency"
                name="currency"
                value={fields.currency}
                onChange={(event) =>
                  changeField(
                    "currency",
                    event.target.value
                  )
                }
                className={inputClass}
              >
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="CNY">CNY</option>
              </select>

              {fieldError("currency") && (
                <p className="mt-2 text-xs text-red-700">
                  {fieldError("currency")}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="quote-incoterm"
                className="text-sm font-bold text-[#102A43]"
              ><AdminUiText k={"Incoterm"} /></label>

              <select
                id="quote-incoterm"
                name="incoterm"
                value={fields.incoterm}
                onChange={(event) =>
                  changeField(
                    "incoterm",
                    event.target.value
                  )
                }
                className={inputClass}
              >
                <FinalUiOption value="" labelText={"Not decided"} />
                <option value="EXW">EXW</option>
                <option value="FCA">FCA</option>
                <option value="FOB">FOB</option>
                <option value="CIF">CIF</option>
                <option value="DAP">DAP</option>
              </select>

              {fieldError("incoterm") && (
                <p className="mt-2 text-xs text-red-700">
                  {fieldError("incoterm")}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="quote-expiry"
                className="text-sm font-bold text-[#102A43]"
              ><AdminUiText k={"Valid Until"} /></label>

              <input
                id="quote-expiry"
                type="date"
                name="validUntil"
                value={fields.validUntil}
                onChange={(event) =>
                  changeField(
                    "validUntil",
                    event.target.value
                  )
                }
                className={inputClass}
              />

              {fieldError("validUntil") && (
                <p className="mt-2 text-xs text-red-700">
                  {fieldError("validUntil")}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="quote-place"
                className="text-sm font-bold text-[#102A43]"
              ><AdminUiText k={"Named Delivery Place"} /></label>

              <FinalUiElement as="input" i18nFields={["placeholder"]}
                id="quote-place"
                name="deliveryPlace"
                maxLength={120}
                value={fields.deliveryPlace}
                onChange={(event) =>
                  changeField(
                    "deliveryPlace",
                    event.target.value
                  )
                }
                placeholder="Not confirmed yet"
                className={inputClass}
              />

              {fieldError("deliveryPlace") && (
                <p className="mt-2 text-xs text-red-700">
                  {fieldError("deliveryPlace")}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="quote-leadtime"
                className="text-sm font-bold text-[#102A43]"
              ><AdminUiText k={"Lead Time"} /></label>

              <FinalUiElement as="input" i18nFields={["placeholder"]}
                id="quote-leadtime"
                name="leadTime"
                maxLength={120}
                value={fields.leadTime}
                onChange={(event) =>
                  changeField(
                    "leadTime",
                    event.target.value
                  )
                }
                placeholder="e.g. 30 calendar days"
                className={inputClass}
              />

              {fieldError("leadTime") && (
                <p className="mt-2 text-xs text-red-700">
                  {fieldError("leadTime")}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="quote-payment"
                className="text-sm font-bold text-[#102A43]"
              ><AdminUiText k={"Payment Terms"} /></label>

              <FinalUiElement as="input" i18nFields={["placeholder"]}
                id="quote-payment"
                name="paymentTerms"
                maxLength={240}
                value={fields.paymentTerms}
                onChange={(event) =>
                  changeField(
                    "paymentTerms",
                    event.target.value
                  )
                }
                placeholder="Not negotiated yet"
                className={inputClass}
              />

              {fieldError("paymentTerms") && (
                <p className="mt-2 text-xs text-red-700">
                  {fieldError("paymentTerms")}
                </p>
              )}
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 p-6 sm:p-8">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-blue-600"><AdminUiText k={"PRODUCT PRICING"} /></p>

              <h2 className="mt-3 text-2xl font-bold text-[#102A43]"><AdminUiText k={"Quotation Items"} /></h2>

              <p className="mt-2 text-sm text-slate-500"><AdminUiText k={"Unpriced lines can be saved as drafts."} /></p>
            </div>

            <button
              type="button"
              onClick={addRow}
              disabled={rows.length >= 12}
              className="rounded-lg border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-bold text-blue-700 disabled:opacity-40"
            ><AdminUiText k={"+ Add Item"} /></button>
          </div>

          <div className="space-y-5 p-5 sm:p-8">
            {fieldError("lines") && (
              <p
                role="alert"
                className="rounded-lg bg-red-50 p-4 text-sm text-red-800"
              >
                {fieldError("lines")}
              </p>
            )}

            {rows.map((row, index) => {
              const prefix = `lines.${index}`;
              const quantity = Number(row.quantity);
              const price = priceToCents(
                row.unitPrice.trim()
              );

              const lineTotal =
                price !== null &&
                Number.isSafeInteger(quantity) &&
                quantity >= 1
                  ? formatMoney(
                      price * BigInt(quantity),
                      fields.currency
                    )
                  : "Pending";

              return (
                <div
                  key={row.key}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-5"
                >
                  <div className="flex items-center justify-between gap-4">
                    <p className="text-sm font-bold text-[#102A43]"><AdminUiText k={"Item"} />{" "}{index + 1}
                    </p>

                    <button
                      type="button"
                      onClick={() => removeRow(row.key)}
                      disabled={rows.length <= 1}
                      className="text-xs font-bold text-red-700 disabled:opacity-30"
                    ><AdminUiText k={"Remove Item"} /></button>
                  </div>

                  <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_2fr_110px_150px]">
                    <label className="grid gap-1 text-sm"><AdminUiText k={"Inquiry item"} /><select aria-label={`Inquiry item ${index+1}`} value={row.inquiryItemId} onChange={event=>changeRow(row.key,"inquiryItemId",event.target.value)} className={inputClass}><FinalUiOption value="" labelText={"Not linked"} />{inquiryItems.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
                    <div>
                      <label
                        htmlFor={`model-${row.key}`}
                        className="text-xs font-bold text-slate-600"
                      ><AdminUiText k={"Model Code"} /></label>

                      <input
                        id={`model-${row.key}`}
                        value={row.modelCode}
                        maxLength={60}
                        onChange={(event) =>
                          changeRow(
                            row.key,
                            "modelCode",
                            event.target.value
                          )
                        }
                        className={inputClass}
                      />

                      {fieldError(`${prefix}.modelCode`) && (
                        <p className="mt-2 text-xs text-red-700">
                          {fieldError(`${prefix}.modelCode`)}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={`description-${row.key}`}
                        className="text-xs font-bold text-slate-600"
                      ><AdminUiText k={"Description"} /></label>

                      <FinalUiElement as="input" i18nFields={["placeholder"]}
                        id={`description-${row.key}`}
                        value={row.description}
                        maxLength={240}
                        onChange={(event) =>
                          changeRow(
                            row.key,
                            "description",
                            event.target.value
                          )
                        }
                        placeholder="Describe the required item"
                        className={inputClass}
                      />

                      {fieldError(`${prefix}.description`) && (
                        <p className="mt-2 text-xs text-red-700">
                          {fieldError(`${prefix}.description`)}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={`quantity-${row.key}`}
                        className="text-xs font-bold text-slate-600"
                      ><AdminUiText k={"Quantity"} /></label>

                      <input
                        id={`quantity-${row.key}`}
                        type="number"
                        min={1}
                        max={MAX_LINE_QUANTITY}
                        step={1}
                        required
                        value={row.quantity}
                        onChange={(event) =>
                          changeRow(
                            row.key,
                            "quantity",
                            event.target.value
                          )
                        }
                        className={inputClass}
                      />

                      {fieldError(`${prefix}.quantity`) && (
                        <p className="mt-2 text-xs text-red-700">
                          {fieldError(`${prefix}.quantity`)}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={`price-${row.key}`}
                        className="text-xs font-bold text-slate-600"
                      ><AdminUiText k={"Unit Price"} /></label>

                      <FinalUiElement as="input" i18nFields={["placeholder"]}
                        id={`price-${row.key}`}
                        type="text"
                        inputMode="decimal"
                        value={row.unitPrice}
                        onChange={(event) =>
                          changeRow(
                            row.key,
                            "unitPrice",
                            event.target.value
                          )
                        }
                        placeholder="Not priced"
                        className={inputClass}
                      />

                      {fieldError(`${prefix}.unitPrice`) && (
                        <p className="mt-2 text-xs text-red-700">
                          {fieldError(`${prefix}.unitPrice`)}
                        </p>
                      )}
                    </div>
                  </div>

                  <p className="mt-5 text-right text-sm font-bold text-[#102A43]"><AdminUiText k={"Line Total:"} />{" "}{lineTotal}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <label
            htmlFor="quote-notes"
            className="text-xl font-bold text-[#102A43]"
          ><AdminUiText k={"Internal Commercial Notes"} /></label>

          <p className="mt-2 text-sm leading-7 text-slate-500"><AdminUiText k={"Record internal discussions or outstanding questions. These notes must never appear in a buyer-facing document."} /></p>

          <FinalUiElement as="textarea" i18nFields={["placeholder"]}
            id="quote-notes"
            name="notes"
            rows={5}
            maxLength={2000}
            value={fields.notes}
            onChange={(event) =>
              changeField(
                "notes",
                event.target.value
              )
            }
            placeholder="Internal notes only..."
            className={inputClass}
          />

          {fieldError("notes") && (
            <p className="mt-2 text-xs text-red-700">
              {fieldError("notes")}
            </p>
          )}
        </section>
      </fieldset>

      <section className="rounded-2xl bg-[#102A43] p-6 text-white sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-300"><AdminUiText k={"ENTERED PRODUCT AMOUNT"} /></p>

            <p className="mt-3 text-3xl font-bold">
              {formatMoney(
                enteredTotal,
                fields.currency
              )}
            </p>

            <p className="mt-3 max-w-lg text-xs leading-6 text-slate-300">
              {pricesComplete
                ? <FinalUiText k={"All line prices entered. Product subtotal only; freight, duties and taxes are excluded."} />
                : `${missingPrices} unpriced and ${invalidRows} invalid line(s). This amount is partial, not a final quotation total.`}
            </p>
          </div>

          {locked ? (
            <Link
              href={reviewUrl}
              className="rounded-lg bg-amber-100 px-6 py-4 text-sm font-bold"
              style={{ color: "#78350F" }}
            ><AdminUiText k={"View Locked Quotation"} /></Link>
          ) : (
            <button
              type="submit"
              disabled={isPending}
              className="rounded-lg bg-blue-500 px-7 py-4 text-sm font-bold text-white transition hover:bg-blue-400 disabled:opacity-50"
            >
              {isPending
                ? <FinalUiText k={"Saving..."} />
                : <FinalUiText k={"Save Draft"} />}
            </button>
          )}
        </div>

        {state.message && !locked && (
          <div
            role={state.ok ? "status" : "alert"}
            className={`mt-6 rounded-lg p-4 text-sm leading-7 ${
              state.ok
                ? "bg-emerald-900/70 text-emerald-100"
                : "bg-red-900/70 text-red-100"
            }`}
          >
            {state.message}
          </div>
        )}

        {state.ok && state.reviewIssues.length > 0 && (
          <div className="mt-5 rounded-xl border border-white/20 bg-white/10 p-5">
            <p className="text-sm font-bold"><AdminUiText k={"Draft saved, but not ready for review:"} /></p>

            <ul className="mt-3 list-disc space-y-2 pl-5 text-xs leading-6 text-slate-200">
              {state.reviewIssues.map((issue, index) => (
                <li key={`${index}-${issue}`}>
                  {issue}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-6 flex flex-wrap gap-5 text-sm">
          <Link
            href={reviewUrl}
            className="font-bold underline underline-offset-4"
            style={{ color: "#BFDBFE" }}
          ><AdminUiText k={"Open Review & PDF"} /></Link>

          <Link
            href={buyerPreviewUrl}
            className="font-bold underline underline-offset-4"
            style={{ color: "#BFDBFE" }}
          ><AdminUiText k={"Buyer Layout Preview"} /></Link>
        </div>

        <p className="mt-5 text-xs leading-6 text-slate-300"><AdminUiText k={"Saving a draft does not issue a quotation, send an email or change the RFQ status."} /></p>
      </section>
    </form>
  );
}
