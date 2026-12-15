// Business priority weights; they do not represent a conversion probability.
export const leadWeights = {
  company_info: 10,
  corporate_email: 10,
  product: 20,
  quantity: 10,
  timeline: 15,
  application: 15,
  followup: 10,
  quotation: 10,
} as const;
export const leadLabels: Record<keyof typeof leadWeights, string> = {
  company_info: "Company",
  corporate_email: "Business email",
  product: "Product",
  quantity: "Quantity",
  timeline: "Timeline",
  application: "Application",
  followup: "Follow-up",
  quotation: "Quotation",
};
