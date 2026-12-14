// Tokens for infra/postgrest/test.sh (AWS13): two throwaway RSA keys, one
// trusted ("ours": the service key and a stand-in for the Cognito pool) and
// one foreign, the JWKS PostgREST gets and one token per case. Only node:crypto;
// nothing leaves the folder given as the first argument.
import { generateKeyPairSync, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
if (!out) throw new Error('usage: node test-tokens.mjs <folder>');

const SERVICE_KID = 'transport-service-00000000-0000-4000-8000-000000000013';
const COGNITO_KID = 'cognito-test-key';
const ours = generateKeyPairSync('rsa', { modulusLength: 2048 });
const cognito = generateKeyPairSync('rsa', { modulusLength: 2048 });
const foreign = generateKeyPairSync('rsa', { modulusLength: 2048 });

const jwk = (key, kid) => {
  const { n, e } = key.publicKey.export({ format: 'jwk' });
  return { kty: 'RSA', kid, alg: 'RS256', use: 'sig', n, e };
};
writeFileSync(
  join(out, 'jwks.json'),
  JSON.stringify({ keys: [jwk(cognito, COGNITO_KID), jwk(ours, SERVICE_KID)] }),
);

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims, { key = ours, kid = SERVICE_KID, alg = 'RS256' } = {}) => {
  const header = { alg, typ: 'JWT', ...(kid ? { kid } : {}) };
  const input = `${b64(header)}.${b64(claims)}`;
  if (alg === 'none') return `${input}.`;
  return `${input}.${sign('sha256', Buffer.from(input), key.privateKey).toString('base64url')}`;
};

const now = Math.floor(Date.now() / 1000);
const service = (overrides = {}) => ({
  iss: 'transport-service',
  aud: 'transport-postgrest',
  role: 'service_role',
  token_use: 'service',
  sub: 'dispatch-notifications',
  iat: now,
  exp: now + 600,
  jti: 'test',
  ...overrides,
});
const withoutAud = service();
delete withoutAud.aud;
const user = {
  sub: '22222222-2222-4222-8222-222222222222',
  iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test',
  token_use: 'access',
  client_id: 'webclient',
  role: 'authenticated',
  app_user_id: '33333333-3333-4333-8333-333333333333',
  aal: 'aal1',
  iat: now,
  exp: now + 600,
};
const asCognito = { key: cognito, kid: COGNITO_KID };

const tokens = {
  service: jwt(service()),
  'service-other-audience': jwt(service({ aud: 'authenticated' })),
  'service-no-audience': jwt(withoutAud),
  'service-foreign-key': jwt(service(), { key: foreign }),
  'service-foreign-key-no-kid': jwt(service(), { key: foreign, kid: null }),
  'service-unsigned': jwt(service(), { alg: 'none' }),
  'service-expired': jwt(service({ iat: now - 1200, exp: now - 600 })),
  'service-long-lived': jwt(service({ exp: now + 3600 })),
  'service-as-user': jwt(service({ role: 'authenticated', app_user_id: user.app_user_id })),
  user: jwt(user, asCognito),
  'user-asking-service-role': jwt({ ...user, role: 'service_role' }, asCognito),
  'user-id-token': jwt({ ...user, token_use: 'id', aud: 'webclient' }, asCognito),
};
for (const [name, token] of Object.entries(tokens)) writeFileSync(join(out, `${name}.jwt`), token);
