"use client";

import Link from "next/link";
import { useInquiryList } from "@/lib/inquiry-list";

export default function InquiryListLink() {
  const items = useInquiryList();
  return <Link href="/rfq?list=1" aria-label={`Inquiry list, ${items.length} products`} className="whitespace-nowrap text-sm font-semibold text-slate-700 hover:text-blue-700"><span className="hidden sm:inline">Inquiry </span>List ({items.length})</Link>;
}
