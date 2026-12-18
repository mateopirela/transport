"use server";

import { revalidatePath } from "next/cache";

import { inviteAccountSchema, reviewDecisionSchema } from "@transport/shared";

import { createClient } from "@/lib/supabase/server";

import { mapReviewRpcError } from "./review-errors";

export type LogisticsActionResult = { ok: true } | { ok: false; error: string };

const DIRECTORY_PATH = "/logistica/directorio";
const DETAIL_PATH = "/logistica/directorio/[kind]/[id]";

function revalidateDirectory(): void {
  revalidatePath(DIRECTORY_PATH);
  revalidatePath(DETAIL_PATH, "page");
}

/**
 * Approves, rejects or requests a correction on a document that requires
 * manual review. All state transitions happen inside the
 * `logistics_review_document` RPC, which validates the caller's role,
 * reuses the existing verification transitions and writes the history.
 */
export async function reviewDocument(input: unknown): Promise<LogisticsActionResult> {
  const parsed = reviewDecisionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? mapReviewRpcError(undefined),
    };
  }

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) {
    return { ok: false, error: mapReviewRpcError("not_authenticated") };
  }

  const { documentId, decision, reason } = parsed.data;
  const { error } = await supabase.rpc("logistics_review_document", {
    p_document_id: documentId,
    p_decision: decision,
    p_reason: reason?.trim() ? reason.trim() : null,
  });

  if (error) {
    return { ok: false, error: mapReviewRpcError(error.message) };
  }

  revalidateDirectory();
  return { ok: true };
}

/**
 * Invites a new client or carrier to register. Role checks and
 * duplicate detection live in the `logistics_invite_account` RPC.
 */
export async function inviteAccount(input: unknown): Promise<LogisticsActionResult> {
  const parsed = inviteAccountSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? mapReviewRpcError(undefined),
    };
  }

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) {
    return { ok: false, error: mapReviewRpcError("not_authenticated") };
  }

  const { kind, email, phone } = parsed.data;
  const { error } = await supabase.rpc("logistics_invite_account", {
    p_kind: kind,
    p_email: email?.trim() ? email.trim() : null,
    p_phone: phone?.trim() ? phone.trim() : null,
  });

  if (error) {
    return { ok: false, error: mapReviewRpcError(error.message) };
  }

  revalidatePath(DIRECTORY_PATH);
  return { ok: true };
}