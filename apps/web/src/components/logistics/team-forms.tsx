"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LOGISTICS_PERMISSIONS, logistics as logisticsCopy } from "@transport/shared";
import type { LogisticsPermission } from "@transport/shared";
import {
  deactivateLogisticsEmployee,
  inviteLogisticsEmployee,
  updateLogisticsStaffAccess,
} from "@/lib/logistics/team";

const copy = logisticsCopy.team;

type PermissionMap = Record<LogisticsPermission, boolean>;

type ActionResult = {
  ok: boolean;
  error?: string;
  token?: string;
  expiresAt?: string;
};

const inputClass =
  "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none";
const labelClass = "flex flex-col gap-1 text-sm font-medium text-neutral-800";
const primaryButtonClass =
  "rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50";
const secondaryButtonClass =
  "rounded-md border border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-800 disabled:opacity-50";

function emptyPermissions(): PermissionMap {
  const map = {} as PermissionMap;
  for (const perm of LOGISTICS_PERMISSIONS) {
    // The "team" permission is reserved for the primary profile.
    map[perm] = false;
  }
  return map;
}

function assignablePermissions(): LogisticsPermission[] {
  return LOGISTICS_PERMISSIONS.filter((perm) => perm !== "team");
}

function PermissionCheckboxes({
  value,
  onChange,
  disabled,
}: {
  value: PermissionMap;
  onChange: (next: PermissionMap) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="text-sm font-medium text-neutral-800">{copy.permissionsLabel}</legend>
      {assignablePermissions().map((perm) => (
        <label key={perm} className="flex items-center gap-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={value[perm] === true}
            onChange={(event) => onChange({ ...value, [perm]: event.target.checked })}
          />
          <span>{copy.permissionNames[perm]}</span>
        </label>
      ))}
    </fieldset>
  );
}

function InviteLinkBox({ token, expiresAt }: { token: string; expiresAt?: string }) {
  const [copied, setCopied] = useState(false);
  const link =
    typeof window === "undefined"
      ? `/invitacion/${token}`
      : `${window.location.origin}/invitacion/${token}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      className="flex flex-col gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3"
      role="status"
    >
      <p className="text-sm font-medium text-emerald-900">{copy.inviteLinkReady}</p>
      <div className="flex gap-2">
        <input
          readOnly
          value={link}
          aria-label={copy.inviteLinkLabel}
          className={inputClass}
          onFocus={(event) => event.currentTarget.select()}
        />
        <button type="button" className={secondaryButtonClass} onClick={copyLink}>
          {copied ? copy.copied : copy.copyLink}
        </button>
      </div>
      <p className="text-xs text-emerald-900">
        {copy.inviteLinkNotice}
        {expiresAt ? ` ${copy.inviteExpiresOn(new Date(expiresAt).toLocaleString("es-MX"))}` : ""}
      </p>
    </div>
  );
}

export function InviteEmployeeForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [permissions, setPermissions] = useState<PermissionMap>(emptyPermissions());
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ token: string; expiresAt?: string } | null>(null);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setInvite(null);
    startTransition(async () => {
      const result: ActionResult = await inviteLogisticsEmployee({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        permissions,
      });
      if (!result.ok || !result.token) {
        setError(result.error ?? copy.genericError);
        return;
      }
      setInvite({ token: result.token, expiresAt: result.expiresAt });
      setFullName("");
      setEmail("");
      setPhone("");
      setPermissions(emptyPermissions());
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <h2 className="text-lg font-semibold text-neutral-900">{copy.inviteTitle}</h2>
      <label className={labelClass}>
        {copy.fullNameLabel}
        <input
          className={inputClass}
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          autoComplete="off"
          required
        />
      </label>
      <label className={labelClass}>
        {copy.emailLabel}
        <input
          className={inputClass}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="off"
          required
        />
      </label>
      <label className={labelClass}>
        {copy.phoneLabel}
        <input
          className={inputClass}
          type="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          autoComplete="off"
          required
        />
      </label>
      <PermissionCheckboxes value={permissions} onChange={setPermissions} disabled={pending} />
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <div>
        <button type="submit" className={primaryButtonClass} disabled={pending}>
          {pending ? copy.inviting : copy.inviteSubmit}
        </button>
      </div>
      {invite ? <InviteLinkBox token={invite.token} expiresAt={invite.expiresAt} /> : null}
    </form>
  );
}

export type EditableStaff = {
  id: string;
  fullName: string;
  permissions: Partial<Record<LogisticsPermission, boolean>>;
  maxRateChange: number | null;
  maxMarginChange: number | null;
};

function parseLimit(raw: string): number | null | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return undefined;
  return value;
}

export function EditStaffAccessForm({ staff }: { staff: EditableStaff }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [permissions, setPermissions] = useState<PermissionMap>({
    ...emptyPermissions(),
    ...staff.permissions,
  } as PermissionMap);
  const [rateLimit, setRateLimit] = useState(
    staff.maxRateChange === null ? "" : String(staff.maxRateChange),
  );
  const [marginLimit, setMarginLimit] = useState(
    staff.maxMarginChange === null ? "" : String(staff.maxMarginChange),
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    const maxRateChange = parseLimit(rateLimit);
    const maxMarginChange = parseLimit(marginLimit);
    if (maxRateChange === undefined || maxMarginChange === undefined) {
      setError(copy.invalidLimit);
      return;
    }
    startTransition(async () => {
      const result: ActionResult = await updateLogisticsStaffAccess({
        staffId: staff.id,
        permissions,
        maxRateChange,
        maxMarginChange,
      });
      if (!result.ok) {
        setError(result.error ?? copy.genericError);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <h3 className="text-base font-semibold text-neutral-900">
        {copy.editAccessTitle(staff.fullName)}
      </h3>
      <PermissionCheckboxes value={permissions} onChange={setPermissions} disabled={pending} />
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelClass}>
          {copy.rateLimitLabel}
          <input
            className={inputClass}
            inputMode="decimal"
            value={rateLimit}
            onChange={(event) => setRateLimit(event.target.value)}
            placeholder={copy.limitPlaceholder}
          />
        </label>
        <label className={labelClass}>
          {copy.marginLimitLabel}
          <input
            className={inputClass}
            inputMode="decimal"
            value={marginLimit}
            onChange={(event) => setMarginLimit(event.target.value)}
            placeholder={copy.limitPlaceholder}
          />
        </label>
      </div>
      <p className="text-xs text-neutral-600">{copy.limitHint}</p>
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="text-sm text-emerald-800">
          {copy.saved}
        </p>
      ) : null}
      <div>
        <button type="submit" className={primaryButtonClass} disabled={pending}>
          {pending ? copy.saving : copy.save}
        </button>
      </div>
    </form>
  );
}

export function DeactivateStaffButton({
  staffId,
  fullName,
}: {
  staffId: string;
  fullName: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function confirmDeactivate() {
    setError(null);
    startTransition(async () => {
      const result: ActionResult = await deactivateLogisticsEmployee({ staffId });
      if (!result.ok) {
        setError(result.error ?? copy.genericError);
        return;
      }
      setConfirming(false);
      router.refresh();
    });
  }

  if (!confirming) {
    return (
      <button
        type="button"
        className="rounded-md border border-red-300 px-3 py-2 text-sm font-medium text-red-700"
        onClick={() => setConfirming(true)}
      >
        {copy.deactivate}
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-red-300 bg-red-50 p-3">
      <p className="text-sm text-red-900">{copy.deactivateConfirm(fullName)}</p>
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          className="rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          onClick={confirmDeactivate}
          disabled={pending}
        >
          {pending ? copy.deactivating : copy.deactivateConfirmButton}
        </button>
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => setConfirming(false)}
          disabled={pending}
        >
          {copy.cancel}
        </button>
      </div>
    </div>
  );
}