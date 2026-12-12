"use client";

import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { usePathname } from "next/navigation";

type Props = {
  inquiryId: string;
  canQuote: boolean;
};

export default function InquiryWorkspaceTabs({
  inquiryId,
  canQuote,
}: Props) {
  const pathname = usePathname();

  const base =
    `/admin/inquiries/${inquiryId}`;

  const tabs = [
    {
      label: "Inquiry Details",
      href: base,
    },
    {
      label: "Quotation Draft",
      href: `${base}/quote`,
    },
    {
      label: "Review & PDF",
      href: `${base}/quote/review`,
    },
    {
      label: "Version History",
      href: `${base}/quote/history`,
    },
    {
      label: "Internal Approval",
      href: `${base}/quote/approval`,
    },
  ];

  function isActive(href: string) {
    if (pathname === href) {
      return true;
    }

    if (href === `${base}/quote/review`) {
      return pathname.startsWith(
        `${base}/quote/review/`
      );
    }

    if (href === `${base}/quote/history`) {
      return pathname.startsWith(
        `${base}/quote/history/`
      );
    }

    if (href === `${base}/quote/approval`) {
      return pathname.startsWith(
        `${base}/quote/approval/`
      );
    }

    return false;
  }

  return (
    <FinalUiElement as="nav" i18nFields={["aria-label"]}
      aria-label="Inquiry workspace navigation"
      className="border-b border-slate-200 bg-white"
    >
      <div className="mx-auto max-w-7xl overflow-x-auto px-4 py-4 sm:px-6">
        <div className="flex w-max min-w-full items-center gap-2">
          {tabs.filter((_, index) => canQuote || index === 0).map((tab) => {
            const active = isActive(tab.href);

            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={
                  active ? "page" : undefined
                }
                className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border px-4 py-3 text-sm font-bold transition ${
                  active
                    ? "border-[#102A43] bg-[#102A43] shadow-sm"
                    : "border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50"
                }`}
                style={{
                  color: active
                    ? "#FFFFFF"
                    : "#102A43",
                }}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>
      </div>
    </FinalUiElement>
  );
}