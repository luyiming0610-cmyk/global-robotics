import {
  LocalizedOption as FinalUiOption,
  LocalizedElement as FinalUiElement,
} from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import { requirePermission } from "@/lib/require-admin";
import { siteOrigin } from "@/lib/site-seo";
import CampaignLink from "./CampaignLink";
import { prisma } from "@/lib/prisma";
import { campaignLink } from "@/lib/campaign-links";
import { saveCampaign } from "./actions";
import CopyCampaignUrl from "./CopyCampaignUrl";
import Link from "next/link";

type Campaign = {
  id: string;
  name: string;
  targetPath: string;
  source: string;
  medium: string;
  content: string;
  term: string;
  status: string;
};
function Fields({ campaign }: { campaign?: Campaign }) {
  const input = "w-full rounded border border-slate-300 bg-white px-3 py-2";
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        {(
          [
            ["name", "Campaign", 120],
            ["targetPath", "Target path", 500],
            ["source", "Source", 100],
            ["medium", "Medium", 100],
            ["content", "Content", 100],
            ["term", "Term", 100],
          ] as const
        ).map(([key, label, max]) => (
          <label key={key} className="grid gap-1 text-sm">
            {label}
            <input
              name={key}
              className={input}
              maxLength={max}
              required={!["content", "term"].includes(key)}
              defaultValue={campaign?.[key] ?? (key === "targetPath" ? "/products" : "")}
            />
          </label>
        ))}
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Status"} />
          <select name="status" className={input} defaultValue={campaign?.status ?? "DRAFT"}>
            <FinalUiOption value="DRAFT" labelText={"Draft"} />
            <FinalUiOption value="ACTIVE" labelText={"Active"} />
            <FinalUiOption value="PAUSED" labelText={"Paused"} />
          </select>
        </label>
      </div>
      <button className="mt-4 rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white">
        <AdminUiText k={"Save campaign"} />
      </button>
    </>
  );
}

type Props = { searchParams: Promise<{ page?: string; result?: string }> };
async function Content({ searchParams }: Props) {
  await requirePermission("marketing.manage");
  const params = await searchParams;
  const origin = siteOrigin() ?? null;
  const total = await prisma.marketingCampaign.count();
  const pages = Math.max(1, Math.ceil(total / 20));
  const requested =
    typeof params.page === "string" && /^\d{1,8}$/.test(params.page) ? Number(params.page) : 1;
  const page = Math.min(pages, Math.max(1, requested));
  const campaigns = await prisma.marketingCampaign.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * 20,
    take: 20,
  });
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="text-3xl font-bold text-slate-900">
        <AdminUiText k={"Campaign Links"} />
      </h1>
      {params.result === "invalid" && (
        <p role="alert" className="mt-4 text-sm text-red-700">
          <AdminUiText k={"Check the campaign fields and target path."} />
        </p>
      )}
      {params.result === "saved" && (
        <p role="status" className="mt-4 text-sm text-green-700">
          <AdminUiText k={"Campaign saved."} />
        </p>
      )}
      <form action={saveCampaign} className="mt-6 rounded-xl border bg-white p-5">
        <h2 className="mb-4 text-lg font-semibold">
          <AdminUiText k={"New campaign"} />
        </h2>
        <Fields />
      </form>
      <section className="mt-8">
        <h2 className="text-xl font-semibold">
          <AdminUiText k={"Campaigns"} />
        </h2>
        {campaigns.length === 0 && (
          <p className="mt-4 text-sm text-slate-600">
            <AdminUiText k={"No campaigns yet."} />
          </p>
        )}
        {campaigns.map((campaign) => {
          const url = campaignLink(origin, campaign.targetPath, {
            utm_source: campaign.source,
            utm_medium: campaign.medium,
            utm_campaign: campaign.name,
            utm_content: campaign.content,
            utm_term: campaign.term,
          });
          return (
            <details key={campaign.id} className="mt-3 rounded-xl border bg-white p-5">
              <summary className="cursor-pointer font-semibold">
                {campaign.name} · {campaign.status}
              </summary>
              <form action={saveCampaign} className="mt-5">
                <input type="hidden" name="id" value={campaign.id} />
                <Fields campaign={campaign} />
              </form>
              {url && <CopyCampaignUrl url={url} />}
            </details>
          );
        })}
        {pages > 1 && (
          <FinalUiElement
            as="nav"
            i18nFields={["aria-label"]}
            aria-label="Campaign pages"
            className="mt-4 flex gap-4 text-sm"
          >
            {page > 1 && (
              <Link href={`/admin/marketing/campaigns?page=${page - 1}`} className="text-blue-700">
                <AdminUiText k={"Previous"} />
              </Link>
            )}
            <span>
              <AdminUiText k={"Page"} /> {page} <AdminUiText k={"of"} /> {pages}
            </span>
            {page < pages && (
              <Link href={`/admin/marketing/campaigns?page=${page + 1}`} className="text-blue-700">
                <AdminUiText k={"Next"} />
              </Link>
            )}
          </FinalUiElement>
        )}
      </section>
      <details className="mt-8">
        <summary className="cursor-pointer text-lg font-semibold">
          <AdminUiText k={"Generate a link"} />
        </summary>
        <CampaignLink origin={origin} />
      </details>
    </main>
  );
}

export default function CampaignsPage(props: Props) {
  return (
    <Suspense
      fallback={
        <div className="p-8" role="status">
          <AdminUiText k={"Loading…"} />
        </div>
      }
    >
      <Content {...props} />
    </Suspense>
  );
}
