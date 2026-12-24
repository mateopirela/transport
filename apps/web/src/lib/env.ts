import { vapidPublicKey } from '@transport/shared';

/**
 * Public Supabase settings (anon key only: the service role never reaches the
 * web app). Returns `null` when they are missing so the app can still render
 * and show a notice instead of crashing.
 */
export function supabaseEnv(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && anonKey ? { url, anonKey } : null;
}

/**
 * The public VAPID key of the browser notifications (M4), read at run time: the
 * private one is only in the Edge Functions. Null turns the button off.
 */
export function webPushKey(): string | null {
  return vapidPublicKey(process.env.VAPID_PUBLIC_KEY);
}

/** Default Claude model for the logistics assistant when none is configured. */
const DEFAULT_ASSISTANT_MODEL = 'claude-sonnet-4-5';

/**
 * Server-only settings of the logistics assistant. Returns `null` when the API
 * key is missing so the route and the UI can degrade instead of failing.
 */
export function assistantEnv(): { apiKey: string; model: string } | null {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  const model = process.env.ASSISTANT_MODEL?.trim() || DEFAULT_ASSISTANT_MODEL;
  return { apiKey, model };
}

/** Public origin of the web app, used to build links in auth emails. */
export function siteUrl(requestOrigin: string | null): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  return (configured || requestOrigin || 'http://127.0.0.1:3000').replace(/\/+$/u, '');
}
