import { redirect } from "next/navigation";
import { clientTeamCopy } from "@transport/shared";
import { getClientAccess } from "@/lib/client/access";
import {
  changeClientPasswordAction,
  confirmClientEmailChangeAction,
  requestClientEmailChangeAction,
} from "@/lib/auth/cognito-actions";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  ok?: string;
  error?: string;
  paso?: string;
}>;

const BASE_PATH = "/cliente/cuenta";

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function back(params: Record<string, string>): never {
  const query = new URLSearchParams(params).toString();
  redirect(query ? `${BASE_PATH}?${query}` : BASE_PATH);
}

async function changePassword(formData: FormData): Promise<void> {
  "use server";
  const currentPassword = text(formData, "currentPassword");
  const newPassword = text(formData, "newPassword");
  const confirmPassword = text(formData, "confirmPassword");

  if (newPassword !== confirmPassword) {
    back({ error: "password_mismatch" });
  }

  const result = await changeClientPasswordAction({
    currentPassword,
    newPassword,
  });
  if (!result.ok) {
    back({ error: result.error ?? "password_failed" });
  }
  back({ ok: "password" });
}

async function requestEmailChange(formData: FormData): Promise<void> {
  "use server";
  const newEmail = text(formData, "newEmail").trim().toLowerCase();
  const currentPassword = text(formData, "currentPassword");

  const result = await requestClientEmailChangeAction({
    newEmail,
    currentPassword,
  });
  if (!result.ok) {
    back({ error: result.error ?? "email_failed" });
  }
  back({ ok: "email_code_sent", paso: "codigo" });
}

async function confirmEmailChange(formData: FormData): Promise<void> {
  "use server";
  const code = text(formData, "code").trim();

  const result = await confirmClientEmailChangeAction({ code });
  if (!result.ok) {
    back({ error: result.error ?? "code_invalid", paso: "codigo" });
  }
  back({ ok: "email" });
}

const inputClass =
  "w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none";
const buttonClass =
  "rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700";
const sectionClass = "space-y-4 rounded-lg border border-neutral-200 p-6";

export default async function ClientAccountPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await getClientAccess();
  if (!access) {
    redirect("/login");
  }

  const params = await searchParams;
  const copy = clientTeamCopy.account;
  const messages = copy.messages as Record<string, string | undefined>;

  const okMessage = params.ok ? messages[params.ok] : undefined;
  const errorMessage = params.error
    ? (messages[params.error] ?? messages.generic)
    : undefined;
  const awaitingCode = params.paso === "codigo";

  return (
    <div className="mx-auto max-w-2xl space-y-8 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p className="text-sm text-neutral-600">{copy.subtitle}</p>
      </header>

      {okMessage ? (
        <p
          role="status"
          className="rounded-md bg-green-50 px-4 py-3 text-sm text-green-800"
        >
          {okMessage}
        </p>
      ) : null}
      {errorMessage ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {errorMessage}
        </p>
      ) : null}

      <section className={sectionClass} aria-labelledby="password-heading">
        <h2 id="password-heading" className="text-lg font-medium">
          {copy.password.title}
        </h2>
        <p className="text-sm text-neutral-600">{copy.password.description}</p>
        <form action={changePassword} className="space-y-3">
          <label className="block space-y-1 text-sm">
            <span>{copy.password.current}</span>
            <input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              required
              className={inputClass}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>{copy.password.next}</span>
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              className={inputClass}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>{copy.password.confirm}</span>
            <input
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              className={inputClass}
            />
          </label>
          <button type="submit" className={buttonClass}>
            {copy.password.submit}
          </button>
        </form>
      </section>

      <section className={sectionClass} aria-labelledby="email-heading">
        <h2 id="email-heading" className="text-lg font-medium">
          {copy.email.title}
        </h2>
        <p className="text-sm text-neutral-600">{copy.email.description}</p>

        {awaitingCode ? (
          <form action={confirmEmailChange} className="space-y-3">
            <label className="block space-y-1 text-sm">
              <span>{copy.email.code}</span>
              <input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                className={inputClass}
              />
            </label>
            <button type="submit" className={buttonClass}>
              {copy.email.confirm}
            </button>
          </form>
        ) : (
          <form action={requestEmailChange} className="space-y-3">
            <label className="block space-y-1 text-sm">
              <span>{copy.email.newEmail}</span>
              <input
                name="newEmail"
                type="email"
                autoComplete="email"
                required
                className={inputClass}
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span>{copy.email.currentPassword}</span>
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
                className={inputClass}
              />
            </label>
            <button type="submit" className={buttonClass}>
              {copy.email.submit}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}