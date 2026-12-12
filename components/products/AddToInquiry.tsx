"use client";

import { useState } from "react";
import { readInquiryList, writeInquiryList } from "@/lib/inquiry-list";
import { trackConsentedEvent } from "@/lib/traffic-client";

export default function AddToInquiry({ id, model, name }: { id: string; model: string; name: string }) {
  const [status, setStatus] = useState("");
  return (
    <span className="block">
      <button
        type="button"
        onClick={() => {
          const items = readInquiryList();
          if (items.some(item => item.productId === id)) {
            setStatus("Already in inquiry list");
            return;
          }
          const saved = writeInquiryList([...items, { productId: id, product: model, name, quantity: 1, requirements: "" }]);
          setStatus(saved ? "Added to inquiry list" : "Unable to add product");
          if (saved) {
            const path = window.location.pathname;
            const safePath = path === "/compare-products" || path === "/product-selection" || path === "/products" ? path : "/products";
            trackConsentedEvent("rfq_list", safePath);
          }
        }}
        className="text-sm font-semibold text-blue-700 hover:text-blue-900"
      >
        Add to inquiry list +
      </button>
      {status && <span role="status" className="ml-2 text-sm text-slate-600">{status}</span>}
    </span>
  );
}
