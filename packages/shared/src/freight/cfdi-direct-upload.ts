// The CFDI upload straight to S3 (AWS14), from the web and the app. With
// files on AWS (STORAGE_BACKEND=aws) the XML and the PDF never go through
// the function, so they never hit Lambda's 6 MB request limit:
//
//   1. `sign`: the function of the direction checks the session (and the
//      second factor for Fulmis' invoice) and answers presigned PUTs;
//   2. each file goes to its URL with the headers the function gave (signed:
//      type, size, never overwrite, pending tag);
//   3. `submit`: the function reads the files from S3, validates the CFDI and
//      records it, with the same answers as the multipart upload.
//
// The function's rules live in supabase/functions/_shared/cfdi-upload.ts.
// Pure: the caller gives the function call and the PUT, so the web, the app
// and the tests share it.

/** A function's answer: its status (null when there was none) and JSON body. */
export interface CfdiFunctionAnswer {
  readonly ok: boolean;
  readonly status: number | null;
  readonly body: unknown;
}

export interface CfdiDirectUploadDeps<File> {
  /** Calls the function of the direction with a JSON body and the user's session. */
  call(body: Record<string, unknown>): Promise<CfdiFunctionAnswer>;
  /** PUTs a file to a presigned URL; true when S3 took it. */
  put(url: string, headers: Record<string, string>, file: File): Promise<boolean>;
}

export interface CfdiDirectFile<File> {
  readonly size: number;
  readonly file: File;
}

export type CfdiDirectUploadResult =
  | { ok: true; validation: 'validated' | 'unvalidated' }
  | { ok: false; status: number | null; body: unknown };

interface SignedFile {
  path: string;
  url: string;
  headers: Record<string, string>;
}

function signedFile(value: unknown): SignedFile | null {
  if (typeof value !== 'object' || value === null) return null;
  const { path, url, headers } = value as Record<string, unknown>;
  if (typeof path !== 'string' || typeof url !== 'string' || !url.startsWith('https://')) {
    return null;
  }
  if (typeof headers !== 'object' || headers === null) return null;
  const entries = Object.entries(headers);
  if (!entries.every(([, v]) => typeof v === 'string')) return null;
  return { path, url, headers: Object.fromEntries(entries) as Record<string, string> };
}

/** The answer of a step that went wrong, as the upload errors read it. */
const failed = (answer: CfdiFunctionAnswer): CfdiDirectUploadResult => ({
  ok: false,
  status: answer.status,
  body: answer.body,
});

const UNAVAILABLE: CfdiDirectUploadResult = { ok: false, status: 502, body: null };

/** Uploads a trip's CFDI through S3; the errors are told like the multipart upload's. */
export async function uploadCfdiDirect<File>(
  deps: CfdiDirectUploadDeps<File>,
  tripId: string,
  files: { xml: CfdiDirectFile<File>; pdf: CfdiDirectFile<File> | null },
): Promise<CfdiDirectUploadResult> {
  const signed = await deps.call({
    step: 'sign',
    tripId,
    xmlSize: files.xml.size,
    ...(files.pdf ? { pdfSize: files.pdf.size } : {}),
  });
  if (!signed.ok) return failed(signed);
  const answer = (signed.body ?? {}) as Record<string, unknown>;
  const xml = signedFile(answer.xml);
  const pdf = files.pdf ? signedFile(answer.pdf) : null;
  if (!xml || (files.pdf && !pdf)) return UNAVAILABLE;

  if (!(await deps.put(xml.url, xml.headers, files.xml.file))) return UNAVAILABLE;
  if (pdf && files.pdf && !(await deps.put(pdf.url, pdf.headers, files.pdf.file))) {
    return UNAVAILABLE;
  }

  const submitted = await deps.call({
    step: 'submit',
    tripId,
    xmlPath: xml.path,
    ...(pdf ? { pdfPath: pdf.path } : {}),
  });
  if (!submitted.ok) return failed(submitted);
  const validation = (submitted.body as { validation?: unknown } | null)?.validation;
  return { ok: true, validation: validation === 'validated' ? 'validated' : 'unvalidated' };
}
