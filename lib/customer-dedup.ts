export const COMPANY_STATUSES = ["PROSPECT", "ACTIVE", "INACTIVE"] as const;
export type CompanyStatusValue = (typeof COMPANY_STATUSES)[number];

export function isCompanyStatus(value: string): value is CompanyStatusValue {
  return (COMPANY_STATUSES as readonly string[]).includes(value);
}

export function companyStatusLabel(status: CompanyStatusValue): string {
  switch (status) {
    case "PROSPECT":
      return "Prospect";
    case "ACTIVE":
      return "Active";
    case "INACTIVE":
      return "Inactive";
  }
}

export function normalizeCustomerName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeCustomerCountry(value: string): string {
  const key = normalizeCustomerName(value);
  if (["英国", "uk", "united kingdom", "great britain"].includes(key)) return "GB";
  if (["中国", "china", "prc"].includes(key)) return "CN";
  if (["美国", "usa", "us", "united states"].includes(key)) return "US";
  return key;
}
