import { T as UiText } from "@/components/i18n/LanguageProvider";
import { Suspense } from "react";
import { connection } from "next/server";
import { publicMetadata } from "@/lib/site-seo";

export const metadata = publicMetadata(
  "/privacy",
  "Privacy notice",
  "How contact and purchasing information is used for enquiries, quotations and orders.",
);

async function OperatorContact() {
  await connection();
  const name = process.env.PRIVACY_OPERATOR;
  const email = process.env.PRIVACY_CONTACT_EMAIL;
  return (
    <>
      {name && (
        <p>
          <UiText k={"Operator:"} /> {name}
        </p>
      )}
      {email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) && (
        <p>
          <a className="underline" href={"mailto:" + email}>
            {email}
          </a>
        </p>
      )}
    </>
  );
}

export default function Privacy() {
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-5 py-14 leading-7 text-slate-700">
      <h1 className="text-4xl font-bold text-brand-navy">
        <UiText k={"Privacy notice"} />
      </h1>
      <h2 className="text-xl font-semibold">
        <UiText k={"Enquiries and transactions"} />
      </h2>
      <p>
        <UiText
          k={
            "We use your name, business email, company, country and project requirements to respond to enquiries and manage quotations and orders. A phone number is optional. Please leave personal information unrelated to the purchase out of your request."
          }
        />
      </p>
      <p>
        <UiText
          k={
            "Authorized staff can review correspondence, quotation decisions and order history. When email notifications are enabled, the mail service receives the recipient address and transaction reference. Security and access records help protect accounts and quotation links."
          }
        />
      </p>
      <h2 className="text-xl font-semibold">
        <UiText k={"Your information"} />
      </h2>
      <p>
        <UiText
          k={
            "To request access, correction or deletion, contact the representative handling your enquiry and include its reference. We verify the requester before disclosing or changing records. Transaction records may need to be retained for contract, accounting or legal obligations."
          }
        />
      </p>
      <Suspense>
        <OperatorContact />
      </Suspense>
    </main>
  );
}
