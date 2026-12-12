
import { MAX_LINE_QUANTITY } from "./business-limits";

export type ReviewLine = {
  description: string;
  quantity: number;
  unitPrice: {
    toString(): string;
  } | null;
};

export type ReviewableQuotation = {
  currency: string;
  incoterm: string | null;
  deliveryPlace: string | null;
  leadTime: string | null;
  paymentTerms: string | null;
  validUntil: Date | null;
  lines: readonly ReviewLine[];
};

const ALLOWED_CURRENCIES = new Set([
  "USD",
  "EUR",
  "GBP",
  "CNY",
]);

const ALLOWED_INCOTERMS = new Set([
  "EXW",
  "FCA",
  "FOB",
  "CIF",
  "DAP",
]);

const PLACEHOLDER_RE =
  /\b(?:TBD|TBC|to be confirmed|to be negotiated|to be determined|pending confirmation|subject to confirmation|not sure yet)\b/i;

const FULL_PLACEHOLDER_RE =
  /^(?:n\/a|none|unknown|pending|not decided|not sure|unspecified)$/i;

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

export function priceToCents(
  price: {
    toString(): string;
  } | null
): bigint | null {
  if (price === null) {
    return null;
  }

  const text = price.toString();

  const match = text.match(
    /^(0|[1-9]\d{0,11})(?:\.(\d{1,2}))?$/
  );

  if (!match) {
    return null;
  }

  const whole = BigInt(match[1]);

  const fraction = BigInt(
    (match[2] ?? "").padEnd(2, "0")
  );

  return whole * HUNDRED + fraction;
}

export function formatQuotationMoney(
  cents: bigint,
  currency: string
): string {
  const negative = cents < ZERO;

  const absolute = negative
    ? -cents
    : cents;

  const whole = absolute / HUNDRED;
  const fraction = absolute % HUNDRED;

  return (
    `${currency} ` +
    `${negative ? "-" : ""}` +
    `${whole.toLocaleString("en-US")}.` +
    fraction.toString().padStart(2, "0")
  );
}

function hasConfirmedText(
  value: string | null,
  minLength = 3
): boolean {
  if (!value) {
    return false;
  }

  const text = value.trim();

  if (
    text.length < minLength ||
    PLACEHOLDER_RE.test(text) ||
    FULL_PLACEHOLDER_RE.test(text)
  ) {
    return false;
  }

  return true;
}

export function getQuotationReviewIssues(
  quotation: ReviewableQuotation,
  now: Date = new Date()
): string[] {
  const issues: string[] = [];

  if (
    quotation.lines.length === 0 ||
    quotation.lines.length > 12
  ) {
    issues.push(
      "Quotation must have 1–12 product lines."
    );
  }

  quotation.lines.forEach((line, index) => {
    const item = index + 1;

    if (
      !hasConfirmedText(
        line.description,
        2
      )
    ) {
      issues.push(
        `Item ${item}: enter a confirmed product or service description.`
      );
    }

    if (
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 1 ||
      line.quantity > MAX_LINE_QUANTITY
    ) {
      issues.push(
        `Item ${item}: quantity must be between 1 and 1,000,000.`
      );
    }

    const price = priceToCents(
      line.unitPrice
    );

    if (
      price === null ||
      price <= ZERO
    ) {
      issues.push(
        `Item ${item}: enter a valid unit price greater than zero.`
      );
    }
  });

  if (
    !ALLOWED_CURRENCIES.has(
      quotation.currency
    )
  ) {
    issues.push(
      "Select a supported currency."
    );
  }

  if (
    !quotation.incoterm ||
    !ALLOWED_INCOTERMS.has(
      quotation.incoterm
    )
  ) {
    issues.push(
      "Choose an Incoterm."
    );
  }

  if (
    !hasConfirmedText(
      quotation.deliveryPlace
    )
  ) {
    issues.push(
      "Enter a confirmed named delivery place."
    );
  }

  if (
    !hasConfirmedText(
      quotation.leadTime
    )
  ) {
    issues.push(
      "Confirm a specific lead time; placeholders are not accepted."
    );
  }

  if (
    !hasConfirmedText(
      quotation.paymentTerms
    )
  ) {
    issues.push(
      "Confirm specific payment terms; placeholders are not accepted."
    );
  }

  if (!quotation.validUntil) {
    issues.push(
      "Set a quotation validity date."
    );
  } else {
    const expiry = quotation.validUntil;

    const expiryText =
      Number.isNaN(expiry.getTime())
        ? ""
        : expiry.toISOString().slice(0, 10);

    const todayText =
      now.toISOString().slice(0, 10);

    if (
      !expiryText ||
      expiryText < todayText
    ) {
      issues.push(
        "Quotation validity date cannot be in the past."
      );
    }
  }

  return issues;
}
