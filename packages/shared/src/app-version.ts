// The minimum version of the app (AWS17, docs/release.md §7.14). Postgres has
// it (platform settings mobile.*, RPC mobile_app_requirements); the app
// compares its own version before anything else and, when it is older, only
// asks to update. The patterns are the ones of admin_set_platform_setting
// (20261221000300_mobile_min_version.sql).

export type AppPlatform = 'ios' | 'android';

export const APP_PLATFORMS = ['ios', 'android'] as const satisfies readonly AppPlatform[];

/** The platform settings the admin changes in /admin/ajustes. */
export const APP_VERSION_SETTING_KEYS = {
  ios: { minVersion: 'mobile.min_version_ios', updateUrl: 'mobile.update_url_ios' },
  android: { minVersion: 'mobile.min_version_android', updateUrl: 'mobile.update_url_android' },
} as const satisfies Record<AppPlatform, { minVersion: string; updateUrl: string }>;

const APP_VERSION_PATTERN = /^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$/u;

/** The stores and the builds of EAS: the only places the "update" button opens. */
const APP_UPDATE_URL_PATTERN =
  /^https:\/\/(apps\.apple\.com|testflight\.apple\.com|play\.google\.com|expo\.dev)\/[A-Za-z0-9/?=&._~%-]+$/u;
export const APP_UPDATE_URL_MAX_LENGTH = 300;

export function isAppVersion(value: unknown): value is string {
  return typeof value === 'string' && APP_VERSION_PATTERN.test(value);
}

export function isAppUpdateUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= APP_UPDATE_URL_MAX_LENGTH &&
    APP_UPDATE_URL_PATTERN.test(value)
  );
}

/** What Postgres asks of a platform; null where nothing (valid) is set. */
export interface AppRequirements {
  minVersion: string | null;
  updateUrl: string | null;
}

/** The answer of mobile_app_requirements; null when it is not one. */
export function parseAppRequirements(data: unknown): AppRequirements | null {
  if (typeof data !== 'object' || data === null || !('minVersion' in data)) return null;
  const { minVersion, updateUrl } = data as { minVersion: unknown; updateUrl?: unknown };
  return {
    minVersion: isAppVersion(minVersion) ? minVersion : null,
    updateUrl: isAppUpdateUrl(updateUrl) ? updateUrl : null,
  };
}

/**
 * Whether `version` is older than `minVersion`, number by number (0.10.0 is
 * newer than 0.9.0). Without a minimum, or with a version that cannot be
 * read, nobody is blocked.
 */
export function isAppVersionOutdated(
  version: string | null | undefined,
  minVersion: string | null,
): boolean {
  if (!isAppVersion(version) || !isAppVersion(minVersion)) return false;
  const own = version.split('.').map(Number);
  const least = minVersion.split('.').map(Number);
  for (const [index, part] of least.entries()) {
    const mine = own[index] ?? 0;
    if (mine !== part) return mine < part;
  }
  return false;
}
