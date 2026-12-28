// Which data API the AWS functions talk to (AWS13), the server side of
// DATA_BACKEND (packages/shared/src/data-backend.ts for the web and the app).
//
//   - anything but `aws` (the default): the configured Supabase project with
//     its static service role key, exactly as AWS6 and AWS9 left it;
//   - `aws`: PostgREST on AWS at DATA_URL (the CloudFront URL of AWS8, set by
//     CDK) with a service token minted by the function (token.ts). The
//     static key is never sent there.

/**
 * PostgREST on AWS needs no `apikey` (anon is a request without a token),
 * but the handlers refuse to start without one. The same placeholder the web
 * and the app use (AWS_DATA_PLACEHOLDER_KEY); it is never a bearer token.
 */
export const AWS_DATA_PLACEHOLDER_KEY = 'aws-postgrest-no-key';

export function isAwsDataBackend(value: string | undefined | null): boolean {
  return (value ?? '').trim().toLowerCase() === 'aws';
}

/** The origin of DATA_URL: https, no credentials, path, query or fragment. */
export function parseDataUrl(value: string | undefined | null): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== '/' && url.pathname !== '') return null;
  return url.origin;
}
