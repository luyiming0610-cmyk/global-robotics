import { priceToCents, formatQuotationMoney } from "./quotation-review";

export type SnapshotLine = {
  modelCode: string;
  description: string;
  quantity: number;
  unitPrice: string | null;
  requirements: string | null;
};

export type Snapshot = {
  quotationNumber: string;
  companyName: string;
  companyCountry: string;
  contactName: string;
  contactEmail: string;
  currency: string;
  incoterm: string;
  deliveryPlace: string;
  leadTime: string;
  paymentTerms: string;
  validUntil: string;
  lines: SnapshotLine[];
};

const ZERO = BigInt(0);

function asObject(
  value: unknown
): Record<string, unknown> {
  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    return value as Record<string, unknown>;
  }

  return {};
}

function asText(
  value: unknown,
  fallback = "Not specified"
): string {
  return typeof value === "string" &&
    value.trim().length > 0
    ? value
    : fallback;
}

export function readSnapshot(value: unknown): Snapshot {
  const data = asObject(value);

  const rawLines = Array.isArray(data.lines)
    ? data.lines
    : [];

  const lines: SnapshotLine[] = rawLines.map(
    (raw) => {
      const item = asObject(raw);

      return {
        modelCode: asText(item.modelCode, ""),
        description: asText(item.description),
        quantity:
          typeof item.quantity === "number" &&
          Number.isSafeInteger(item.quantity)
            ? item.quantity
            : 0,
        unitPrice:
          typeof item.unitPrice === "string"
            ? item.unitPrice
            : null,
        requirements: typeof item.requirements === "string" && item.requirements.length <= 1000 ? item.requirements : null,
      };
    }
  );

  // Output allowlist:
  // Do NOT include internalNotes.
  return {
    quotationNumber: asText(data.quotationNumber),
    companyName: asText(data.companyName),
    companyCountry: asText(data.companyCountry),
    contactName: asText(data.contactName),
    contactEmail: asText(data.contactEmail),
    currency: asText(data.currency, "USD"),
    incoterm: asText(data.incoterm),
    deliveryPlace: asText(data.deliveryPlace),
    leadTime: asText(data.leadTime),
    paymentTerms: asText(data.paymentTerms),
    validUntil: asText(data.validUntil),
    lines,
  };
}

export function getSubtotal(
  snapshot: Snapshot
): bigint | null {
  if (snapshot.lines.length === 0) {
    return null;
  }

  let total = ZERO;

  for (const line of snapshot.lines) {
    const unit = priceToCents(
      line.unitPrice
    );

    if (
      unit === null ||
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 1
    ) {
      return null;
    }

    total +=
      unit * BigInt(line.quantity);
  }

  return total;
}

export function subtotalLabel(
  snapshot: Snapshot
): string {
  const total = getSubtotal(snapshot);

  return total === null
    ? "Pending"
    : formatQuotationMoney(
        total,
        snapshot.currency
      );
}

