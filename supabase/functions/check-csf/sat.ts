// Asks the SAT's QR validator (M3). The address is built by csfValidatorQuery
// on a fixed host, never taken from the file; a redirect is followed by hand
// and only inside sat.gob.mx over https, so nothing the file or the answer
// says can send this request elsewhere (SSRF). No cookie or key travels, and
// a CAPTCHA, a login or an error page is an unknown answer, never worked around.
import { normalizeCsfQrUrl } from '../../../packages/shared/src/csf-qr.ts';
import {
  parseSatValidator,
  type SatValidatorAnswer,
} from '../../../packages/shared/src/csf-check.ts';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** The page weighs about 20 KB. */
export const MAX_ANSWER_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
export const SAT_TIMEOUT_MS = 20_000;

/** The SAT did not answer: it can be asked again later. */
export class SatUnreachable extends Error {
  override name = 'SatUnreachable';
}

/** The body as text; null past `maxBytes`. */
async function boundedText(response: Response, maxBytes: number): Promise<string | null> {
  if (!response.body) return '';
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    // Leaving the loop cancels the stream.
    if (bytes > maxBytes) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

export async function askSat(
  url: string,
  fetch: FetchLike,
  timeoutMs = SAT_TIMEOUT_MS,
): Promise<SatValidatorAnswer> {
  // One limit for the whole exchange, redirects and body included.
  const signal = AbortSignal.timeout(timeoutMs);
  let target = normalizeCsfQrUrl(url);
  try {
    for (let hop = 0; target !== null && hop <= MAX_REDIRECTS; hop++) {
      const response = await fetch(target, {
        headers: { Accept: 'text/html' },
        redirect: 'manual',
        credentials: 'omit',
        signal,
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        target = location ? normalizeCsfQrUrl(new URL(location, target).toString()) : null;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new SatUnreachable(`status ${response.status}`);
      }
      const html = await boundedText(response, MAX_ANSWER_BYTES);
      return html === null ? { kind: 'unexpected' } : parseSatValidator(html);
    }
  } catch (error) {
    if (error instanceof SatUnreachable) throw error;
    throw new SatUnreachable(error instanceof Error ? error.name : 'fetch failed');
  }
  // A redirect out of the SAT, or too many.
  return { kind: 'unexpected' };
}
