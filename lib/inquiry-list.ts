"use client";

import { useEffect, useState } from "react";
import { MAX_LINE_QUANTITY } from "@/lib/business-limits";
import { parseRequestedConfiguration, type RequestedConfiguration } from "@/lib/cpq-authoring";

export type InquiryListItem = {
  productId: string;
  product: string;
  name: string;
  quantity: number;
  requirements: string;
  configuration?: RequestedConfiguration;
  configurationSummary?: string[];
};
const key = "global-robotics.inquiry-list.v1";
const eventName = "global-robotics.inquiry-list-change";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function valid(value: unknown): value is InquiryListItem {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (row.configuration !== undefined) {
    try {
      parseRequestedConfiguration(row.configuration);
    } catch {
      return false;
    }
  }
  if (
    row.configurationSummary !== undefined &&
    (!Array.isArray(row.configurationSummary) ||
      row.configurationSummary.length > 60 ||
      row.configurationSummary.some((v) => typeof v !== "string" || v.length > 160))
  )
    return false;
  return (
    typeof row.productId === "string" &&
    uuid.test(row.productId) &&
    typeof row.product === "string" &&
    row.product.length > 0 &&
    row.product.length <= 100 &&
    typeof row.name === "string" &&
    row.name.length > 0 &&
    row.name.length <= 200 &&
    Number.isInteger(row.quantity) &&
    Number(row.quantity) >= 1 &&
    Number(row.quantity) <= MAX_LINE_QUANTITY &&
    typeof row.requirements === "string" &&
    row.requirements.length <= 1000
  );
}
export function readInquiryList(): InquiryListItem[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(data)) return [];
    const unique = new Map<string, InquiryListItem>();
    for (const row of data)
      if (valid(row) && !unique.has(row.productId)) unique.set(row.productId, row);
    return [...unique.values()].slice(0, 10);
  } catch {
    return [];
  }
}
export function writeInquiryList(items: InquiryListItem[]): boolean {
  if (
    items.length > 10 ||
    items.some((item) => !valid(item)) ||
    new Set(items.map((item) => item.productId)).size !== items.length
  )
    return false;
  try {
    localStorage.setItem(key, JSON.stringify(items));
    window.dispatchEvent(new Event(eventName));
    return true;
  } catch {
    return false;
  }
}
export function useInquiryList() {
  const [items, setItems] = useState<InquiryListItem[]>([]);
  useEffect(() => {
    const update = () => setItems(readInquiryList());
    update();
    window.addEventListener(eventName, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(eventName, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return items;
}
