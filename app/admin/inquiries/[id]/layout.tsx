import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { notFound } from "next/navigation";

import { hasAdminPermission } from "@/lib/admin-permissions";
import { requirePermission } from "@/lib/require-admin";
import InquiryWorkspaceTabs from "@/components/admin/InquiryWorkspaceTabs";

type Props = {
  children: ReactNode;
  params: Promise<{
    id: string;
  }>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function ProtectedTabs({ params }: { params: Props["params"] }) {
  const session = await requirePermission("inquiries.manage");

  const { id } = await params;

  if (!UUID_RE.test(id)) {
    notFound();
  }

  return (
    <InquiryWorkspaceTabs
      inquiryId={id}
      canQuote={hasAdminPermission(session.user.role, "sales.manage")}
    />
  );
}

export default function InquiryWorkspaceLayout({ children, params }: Props) {
  return (
    <>
      <Suspense
        fallback={
          <div
            role="status"
            className="border-b border-slate-200 bg-white px-6 py-5 text-center text-sm text-slate-500"
          >
            <AdminUiText k={"Loading inquiry navigation..."} />
          </div>
        }
      >
        <ProtectedTabs params={params} />
      </Suspense>

      {children}
    </>
  );
}
