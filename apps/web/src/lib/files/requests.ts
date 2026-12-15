import {
  CHAT_ATTACHMENT_MAX_BYTES,
  CHAT_ATTACHMENT_TYPES,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  DOCUMENT_OWNER_TYPES,
  TRIP_DOCUMENT_MAX_BYTES,
  TRIP_DOCUMENT_MIME_TYPES,
} from '@transport/shared';
import { z } from 'zod';

// What the browser may ask about files (AWS20): sign or confirm an upload to
// one of the three buckets the web writes, with the paths, types and sizes its
// own screens produce. The signer asks Postgres (RLS) with the user's token
// whether that user may upload there; this only keeps the endpoint closed.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

interface UploadRules {
  /** The folders before the file name. */
  readonly folder: string;
  readonly types: Readonly<Record<string, string>>;
  readonly maxBytes: number;
}

const BUCKETS = {
  chat: {
    folder: UUID,
    types: CHAT_ATTACHMENT_TYPES,
    maxBytes: CHAT_ATTACHMENT_MAX_BYTES,
  },
  documents: {
    folder: `${UUID}/(?:${DOCUMENT_OWNER_TYPES.join('|')})/${UUID}`,
    types: DOCUMENT_MIME_TYPES,
    maxBytes: DOCUMENT_MAX_BYTES,
  },
  'trip-documents': {
    folder: UUID,
    types: TRIP_DOCUMENT_MIME_TYPES,
    maxBytes: TRIP_DOCUMENT_MAX_BYTES,
  },
} as const satisfies Record<string, UploadRules>;

const bucket = z.enum(Object.keys(BUCKETS) as (keyof typeof BUCKETS)[]);

function pathPattern(rules: UploadRules, extensions: readonly string[]): RegExp {
  return new RegExp(`^${rules.folder}/${UUID}\\.(?:${extensions.join('|')})$`, 'u');
}

const uploadRequest = z
  .strictObject({
    action: z.literal('upload'),
    bucket,
    path: z.string(),
    contentType: z.string(),
    size: z.int().positive(),
  })
  .refine(({ bucket: name, path, contentType, size }) => {
    const rules: UploadRules = BUCKETS[name];
    if (size > rules.maxBytes || !Object.hasOwn(rules.types, contentType)) return false;
    // The extension is the one of the type, as the screens build it.
    return pathPattern(rules, [rules.types[contentType] as string]).test(path);
  });

const confirmRequest = z
  .strictObject({ action: z.literal('confirm'), bucket, path: z.string() })
  .refine(({ bucket: name, path }) =>
    pathPattern(BUCKETS[name], Object.values(BUCKETS[name].types)).test(path),
  );

const fileRequest = z.union([uploadRequest, confirmRequest]);
export type FileRequest = z.infer<typeof fileRequest>;

/** The request the signer gets, or null when it is not one of the web's own uploads. */
export function parseFileRequest(body: unknown): FileRequest | null {
  const parsed = fileRequest.safeParse(body);
  return parsed.success ? parsed.data : null;
}
