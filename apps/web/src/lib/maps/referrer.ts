// Referrer of the browser's requests to Amazon Location (AWS2).

/**
 * The referrer policy of every request to Amazon Location. The web key only
 * answers to the web's sites (its `Referer` restriction), but the pages with a
 * token in the URL (/compartido, /viaje) send no referrer at all. Sending only
 * the origin satisfies the key without leaking the path, and with it the token.
 */
export const AMAZON_REFERRER_POLICY: ReferrerPolicy = 'strict-origin';

/** MapLibre's `transformRequest`: the origin as referrer, only to Amazon Location. */
export function amazonRequest(url: string): { url: string; referrerPolicy?: ReferrerPolicy } {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return { url };
  }
  return host.endsWith('.amazonaws.com')
    ? { url, referrerPolicy: AMAZON_REFERRER_POLICY }
    : { url };
}
