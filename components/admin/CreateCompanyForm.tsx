"use client";

import { LocalizedOption as FinalUiOption, T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { useActionState } from "react";
import { createCompanyChecked, type CreateCompanyState } from "@/app/admin/customers/actions";
import { COMPANY_STATUSES, companyStatusLabel } from "@/lib/customer-dedup";

const initialState: CreateCompanyState = { status: "idle", message: "" };

export default function CreateCompanyForm() {
  const [state, action, pending] = useActionState(createCompanyChecked, initialState);

  return (
    <form action={action} className="mt-4 space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm"><AdminUiText k={"Company"} /><input name="name" required maxLength={160} defaultValue={state.name ?? ""} className="rounded border p-2" />
        </label>
        <label className="grid gap-1 text-sm"><AdminUiText k={"Country"} /><input name="country" required maxLength={100} defaultValue={state.country ?? ""} className="rounded border p-2" />
        </label>
        <label className="grid gap-1 text-sm"><AdminUiText k={"Status"} /><select name="status" defaultValue={state.companyStatus ?? "ACTIVE"} className="rounded border bg-white p-2">
            {COMPANY_STATUSES.map((status) => (
              <FinalUiOption key={status} value={status} labelText={companyStatusLabel(status)} />
            ))}
          </select>
        </label>
        <button disabled={pending} className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {pending ? <FinalUiText k={"Saving…"} /> : <FinalUiText k={"Create"} />}
        </button>
      </div>

      {state.status === "duplicate_warning" && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">{state.message}</p>
          <label className="mt-2 inline-flex items-center gap-2">
            <input type="checkbox" name="confirmDuplicate" value="yes" required />
            <span><AdminUiText k={"Confirm creating a separate customer record"} /></span>
          </label>
        </div>
      )}

      {state.status === "error" && (
        <p role="alert" className="text-sm font-semibold text-red-700">{state.message}</p>
      )}

      {state.status === "created" && (
        <p role="status" className="text-sm font-semibold text-emerald-700">{state.message}</p>
      )}
    </form>
  );
}
