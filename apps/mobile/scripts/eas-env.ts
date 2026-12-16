// The public EXPO_PUBLIC_* variables that point a build of the app at AWS or
// back at Supabase (AWS17, docs/release.md §7.16). mobile-release.yml runs it
// with Node.js and loads its output in the EAS environment of the profile
// with `eas env:push`. Everything here is compiled into the app and public:
// anything that does not look like the expected value is refused, so a secret
// pasted in the wrong place is neither printed nor published.
//
//   node scripts/eas-env.ts > file.env   (values in the environment, below)

/**
 * The web of each EAS environment and backend: the links of the app (shared
 * trips, invitations, terms) open there. AWS: AMPLIFY_WEB_ORIGINS of
 * infra/src/web-origins.ts (eas-env.test.ts compares them). The staging of
 * Supabase has no fixed address: its variable in EAS stays as it is.
 */
export const SITE_URLS: Readonly<Record<string, string>> = {
  'production aws': 'https://transport.amplify.app',
  'production supabase': 'https://transport-five-delta.vercel.app',
  'preview aws': 'https://preview-x3h3--transport-web.amplify.app',
};

type Source = Readonly<Record<string, string | undefined>>;

const PATTERNS = {
  EAS_PROJECT_ID: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u,
  COGNITO_REGION: /^[a-z]{2}-[a-z]+-[0-9]$/u,
  COGNITO_CLIENT_ID: /^[a-z0-9]{20,64}$/u,
  // TransportApi: the CloudFront distribution of PostgREST and the functions.
  DATA_URL: /^https:\/\/[a-z0-9]+\.cloudfront\.net$/u,
  REALTIME_HOST: /^[a-z0-9]+\.appsync-api\.[a-z0-9-]+\.amazonaws\.com$/u,
} as const;

function read(source: Source, name: keyof typeof PATTERNS): string {
  const value = source[name]?.trim() ?? '';
  if (!PATTERNS[name].test(value)) {
    // Never the value: it could be a secret in the wrong variable.
    throw new Error(`${name} is ${value ? 'not valid' : 'missing'}`);
  }
  return value;
}

/** The variables of a build, by the backend it talks to (BACKEND). */
export function easEnv(source: Source): Record<string, string> {
  const environment = source.EAS_ENVIRONMENT;
  if (environment !== 'production' && environment !== 'preview') {
    throw new Error('EAS_ENVIRONMENT must be production or preview');
  }
  const siteUrl = SITE_URLS[`${environment} ${source.BACKEND}`];
  const common = {
    EXPO_PUBLIC_EAS_PROJECT_ID: read(source, 'EAS_PROJECT_ID'),
    ...(siteUrl ? { EXPO_PUBLIC_SITE_URL: siteUrl } : {}),
  };
  if (source.BACKEND === 'supabase') {
    // The way back (docs/runbook-corte-aws.md §6). The other AWS values may
    // stay in EAS: without these switches the app does not read them.
    return {
      ...common,
      EXPO_PUBLIC_AUTH_BACKEND: 'supabase',
      EXPO_PUBLIC_DATA_BACKEND: 'supabase',
      EXPO_PUBLIC_STORAGE_BACKEND: 'supabase',
      EXPO_PUBLIC_MAPS_PROVIDER: 'google',
    };
  }
  if (source.BACKEND !== 'aws') throw new Error('BACKEND must be aws or supabase');
  const dataUrl = read(source, 'DATA_URL');
  return {
    ...common,
    EXPO_PUBLIC_AUTH_BACKEND: 'cognito',
    EXPO_PUBLIC_COGNITO_REGION: read(source, 'COGNITO_REGION'),
    EXPO_PUBLIC_COGNITO_CLIENT_ID: read(source, 'COGNITO_CLIENT_ID'),
    EXPO_PUBLIC_DATA_BACKEND: 'aws',
    EXPO_PUBLIC_DATA_URL: dataUrl,
    EXPO_PUBLIC_REALTIME_HOST: read(source, 'REALTIME_HOST'),
    EXPO_PUBLIC_STORAGE_BACKEND: 'aws',
    // AWS15: the signer answers only through CloudFront and AWS WAF.
    EXPO_PUBLIC_STORAGE_SIGNER_URL: `${dataUrl}/functions/v1/storage-signer`,
    EXPO_PUBLIC_MAPS_PROVIDER: 'aws',
  };
}

export function toEnvFile(variables: Record<string, string>): string {
  return Object.entries(variables)
    .map(([name, value]) => `${name}=${value}\n`)
    .join('');
}

// Run by Node.js, not imported by its test.
if (process.argv[1]?.endsWith('/eas-env.ts')) {
  try {
    process.stdout.write(toEnvFile(easEnv(process.env)));
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : 'invalid settings'}`);
    process.exitCode = 1;
  }
}
