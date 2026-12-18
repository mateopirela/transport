import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";

const DOCUMENTS_BUCKET = "documents";
const SIGNED_URL_TTL_SECONDS = 60;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteContext = {
  params: Promise<{ id: string }>;
};

function plain(status: number, message: string): NextResponse {
  return new NextResponse(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  const { id } = await context.params;

  if (!UUID_PATTERN.test(id)) {
    return plain(404, "Documento no encontrado.");
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return plain(401, "Inicia sesión para continuar.");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  // Only the logistics role may open files through this route.
  if (!profile || profile.role !== "logistics") {
    return plain(403, "No tienes permiso para ver este documento.");
  }

  const { data: document, error: documentError } = await supabase
    .from("documents")
    .select("storage_path")
    .eq("id", id)
    .maybeSingle();

  if (documentError || !document || !document.storage_path) {
    return plain(404, "Documento no encontrado.");
  }

  const { data: signed, error: signError } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .createSignedUrl(document.storage_path, SIGNED_URL_TTL_SECONDS);

  if (signError || !signed?.signedUrl) {
    return plain(404, "No se pudo abrir el archivo del documento.");
  }

  const response = NextResponse.redirect(signed.signedUrl, 302);
  response.headers.set("cache-control", "no-store");
  return response;
}