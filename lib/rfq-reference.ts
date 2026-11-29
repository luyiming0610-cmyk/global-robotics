
/**
 * Global Robotics RFQ reference formatter.
 *
 * Example: RFQ-2026-000001
 *
 * The sequence is globally unique and does
 * not restart automatically each year.
 */
export function formatRfqReference(
  referenceSeq: number,
  createdAt: Date | string
): string {
  if (
    !Number.isSafeInteger(referenceSeq) ||
    referenceSeq < 1
  ) {
    throw new Error("Invalid RFQ reference sequence.");
  }

  const date =
    createdAt instanceof Date
      ? createdAt
      : new Date(createdAt);

  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid RFQ creation date.");
  }

  const year = date.getUTCFullYear();

  return `RFQ-${year}-${String(referenceSeq).padStart(6, "0")}`;
}
