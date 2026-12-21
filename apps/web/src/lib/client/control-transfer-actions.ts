"use server";

import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Public server action: a legal representative asks to recover or take over
 * control of a client company. It is deliberately independent of the previous
 * administrator's session and email. Only a platform admin can approve the
 * request later (see supabase/migrations/20270101000200_client_control_transfer.sql).
 *
 * Documents are uploaded to a private storage bucket with the service role,
 * and the request is registered through an RPC. UI texts live in
 * packages/shared/src/copy/, so this action returns error codes that the form
 * maps to copy.
 */

export type ControlTransferErrorCode =
  | "unavailable"
  | "invalid_company"
  | "invalid_name"
  | "invalid_email"
  | "invalid_phone"
  | "invalid_reason"
  | "missing_identity"
  | "missing_power_of_attorney"
  | "invalid_file_type"
  | "file_too_large"
  | "upload_failed"
  | "company_not_found"
  | "already_pending"
  | "unknown";

export type ControlTransferState = {
  ok: boolean;
  code?: ControlTransferErrorCode;
  requestId?: string;
};

export const initialControlTransferState: ControlTransferState = { ok: false };

const BUCKET = "company-control-transfers";
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Map<string, string>([
  ["application/pdf", "pdf"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
]);

const RFC_PATTERN = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[\d\s-]{10,16}$/;

function getServiceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function readText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function readFile(formData: FormData, key: string): File | null {
  const value = formData.get(key);
  if (value instanceof File && value.size > 0) return value;
  return null;
}

function checkFile(file: File): ControlTransferErrorCode | null {
  if (!ALLOWED_MIME.has(file.type)) return "invalid_file_type";
  if (file.size > MAX_FILE_BYTES) return "file_too_large";
  return null;
}

function mapRpcError(message: string | undefined): ControlTransferErrorCode {
  const text = message ?? "";
  if (text.includes("company_not_found")) return "company_not_found";
  if (text.includes("transfer_already_pending")) return "already_pending";
  if (text.includes("invalid_")) return "unknown";
  return "unknown";
}

export async function submitControlTransferRequest(
  _previous: ControlTransferState,
  formData: FormData,
): Promise<ControlTransferState> {
  const companyRfc = readText(formData, "company_rfc").toUpperCase().replace(/\s+/g, "");
  const repName = readText(formData, "representative_name");
  const repEmail = readText(formData, "representative_email").toLowerCase();
  const repPhone = readText(formData, "representative_phone");
  const reason = readText(formData, "reason");

  if (!RFC_PATTERN.test(companyRfc)) return { ok: false, code: "invalid_company" };
  if (repName.length < 3 || repName.length > 120) return { ok: false, code: "invalid_name" };
  if (!EMAIL_PATTERN.test(repEmail) || repEmail.length > 254) {
    return { ok: false, code: "invalid_email" };
  }
  if (!PHONE_PATTERN.test(repPhone)) return { ok: false, code: "invalid_phone" };
  if (reason.length < 10 || reason.length > 2000) return { ok: false, code: "invalid_reason" };

  const identity = readFile(formData, "identity_document");
  const power = readFile(formData, "power_of_attorney");
  const act = readFile(formData, "incorporation_act");

  if (!identity) return { ok: false, code: "missing_identity" };
  if (!power) return { ok: false, code: "missing_power_of_attorney" };

  for (const file of [identity, power, act]) {
    if (!file) continue;
    const problem = checkFile(file);
    if (problem) return { ok: false, code: problem };
  }

  const admin = getServiceClient();
  if (!admin) return { ok: false, code: "unavailable" };

  const folder = `${companyRfc}/${randomUUID()}`;
  const uploaded: string[] = [];

  async function upload(kind: string, file: File): Promise<string | null> {
    const extension = ALLOWED_MIME.get(file.type) ?? "bin";
    const path = `${folder}/${kind}.${extension}`;
    const { error } = await admin!.storage
      .from(BUCKET)
      .upload(path, await file.arrayBuffer(), {
        contentType: file.type,
        upsert: false,
      });
    if (error) return null;
    uploaded.push(path);
    return path;
  }

  async function cleanup(): Promise<void> {
    if (uploaded.length === 0) return;
    await admin!.storage.from(BUCKET).remove(uploaded);
  }

  const identityPath = await upload("identity", identity);
  const powerPath = identityPath ? await upload("power-of-attorney", power) : null;
  const actPath = act && powerPath ? await upload("incorporation-act", act) : null;

  if (!identityPath || !powerPath || (act && !actPath)) {
    await cleanup();
    return { ok: false, code: "upload_failed" };
  }

  const { data, error } = await admin.rpc("request_company_control_transfer", {
    p_company_rfc: companyRfc,
    p_representative_name: repName,
    p_representative_email: repEmail,
    p_representative_phone: repPhone,
    p_reason: reason,
    p_identity_path: identityPath,
    p_power_of_attorney_path: powerPath,
    p_incorporation_act_path: actPath,
  });

  if (error) {
    await cleanup();
    return { ok: false, code: mapRpcError(error.message) };
  }

  return {
    ok: true,
    requestId: typeof data === "string" ? data : undefined,
  };
}