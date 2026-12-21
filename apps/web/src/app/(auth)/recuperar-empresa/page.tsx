import Link from "next/link";
import { redirect } from "next/navigation";
import { clientTeamCopy } from "@transport/shared";

import { submitControlTransferRequest } from "@/lib/client/control-transfer-actions";

export const metadata = {
  title: clientTeamCopy.controlTransfer.title,
};

type SearchParams = Promise<{ estado?: string; error?: string }>;

async function submitRequest(formData: FormData) {
  "use server";

  const result = await submitControlTransferRequest(formData);
  if (result.ok) {
    redirect("/recuperar-empresa?estado=enviado");
  }
  redirect(`/recuperar-empresa?error=${encodeURIComponent(result.error)}`);
}

const inputClass =
  "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-neutral-900 focus:outline-none";
const labelClass = "block text-sm font-medium text-neutral-800";
const hintClass = "mt-1 text-xs text-neutral-500";

export default async function RecoverCompanyPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const copy = clientTeamCopy.controlTransfer;
  const errors = copy.errors as Record<string, string>;

  if (params.estado === "enviado") {
    return (
      <main className="mx-auto w-full max-w-xl px-4 py-12">
        <h1 className="text-2xl font-semibold">{copy.submittedTitle}</h1>
        <p className="mt-3 text-sm text-neutral-700">{copy.submittedBody}</p>
        <p className="mt-6 text-sm">
          <Link href="/login" className="underline">
            {copy.backToLogin}
          </Link>
        </p>
      </main>
    );
  }

  const errorMessage = params.error ? (errors[params.error] ?? errors.generic) : null;

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-12">
      <h1 className="text-2xl font-semibold">{copy.title}</h1>
      <p className="mt-3 text-sm text-neutral-700">{copy.intro}</p>
      <p className="mt-2 text-sm text-neutral-700">{copy.independentNotice}</p>

      {errorMessage ? (
        <p role="alert" className="mt-6 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
          {errorMessage}
        </p>
      ) : null}

      <form action={submitRequest} encType="multipart/form-data" className="mt-8 space-y-5">
        <fieldset className="space-y-4">
          <legend className="text-base font-medium">{copy.companySection}</legend>
          <div>
            <label htmlFor="companyTaxId" className={labelClass}>
              {copy.companyTaxIdLabel}
            </label>
            <input
              id="companyTaxId"
              name="companyTaxId"
              type="text"
              required
              maxLength={13}
              autoComplete="off"
              className={inputClass}
            />
            <p className={hintClass}>{copy.companyTaxIdHint}</p>
          </div>
          <div>
            <label htmlFor="companyName" className={labelClass}>
              {copy.companyNameLabel}
            </label>
            <input id="companyName" name="companyName" type="text" required maxLength={200} className={inputClass} />
          </div>
        </fieldset>

        <fieldset className="space-y-4">
          <legend className="text-base font-medium">{copy.legalRepSection}</legend>
          <div>
            <label htmlFor="legalRepName" className={labelClass}>
              {copy.legalRepNameLabel}
            </label>
            <input
              id="legalRepName"
              name="legalRepName"
              type="text"
              required
              maxLength={200}
              autoComplete="name"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="legalRepEmail" className={labelClass}>
              {copy.legalRepEmailLabel}
            </label>
            <input
              id="legalRepEmail"
              name="legalRepEmail"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              className={inputClass}
            />
            <p className={hintClass}>{copy.legalRepEmailHint}</p>
          </div>
          <div>
            <label htmlFor="legalRepPhone" className={labelClass}>
              {copy.legalRepPhoneLabel}
            </label>
            <input
              id="legalRepPhone"
              name="legalRepPhone"
              type="tel"
              required
              maxLength={20}
              autoComplete="tel"
              className={inputClass}
            />
          </div>
        </fieldset>

        <fieldset className="space-y-4">
          <legend className="text-base font-medium">{copy.documentsSection}</legend>
          <div>
            <label htmlFor="identityDocument" className={labelClass}>
              {copy.identityDocumentLabel}
            </label>
            <input
              id="identityDocument"
              name="identityDocument"
              type="file"
              required
              accept="application/pdf,image/jpeg,image/png"
              className={inputClass}
            />
            <p className={hintClass}>{copy.documentHint}</p>
          </div>
          <div>
            <label htmlFor="representationDocument" className={labelClass}>
              {copy.representationDocumentLabel}
            </label>
            <input
              id="representationDocument"
              name="representationDocument"
              type="file"
              required
              accept="application/pdf,image/jpeg,image/png"
              className={inputClass}
            />
            <p className={hintClass}>{copy.representationDocumentHint}</p>
          </div>
        </fieldset>

        <div>
          <label htmlFor="notes" className={labelClass}>
            {copy.notesLabel}
          </label>
          <textarea id="notes" name="notes" rows={3} maxLength={1000} className={inputClass} />
        </div>

        <p className="text-xs text-neutral-600">{copy.reviewNotice}</p>

        <button
          type="submit"
          className="w-full rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          {copy.submit}
        </button>
      </form>

      <p className="mt-6 text-sm">
        <Link href="/login" className="underline">
          {copy.backToLogin}
        </Link>
      </p>
    </main>
  );
}