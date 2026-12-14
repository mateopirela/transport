// Splits SOURCE_DB_URL (postgresql://user:password@host:port/db?sslmode=...)
// into the PG* variables of libpq, one per line, for `docker run --env-file`
// (dump-source.sh). The URL holds the password, so it never goes on a command
// line; this prints to stdout, which the caller sends to a 0600 file.
//
// TLS: a remote source is always `verify-full` against the CA that
// dump-source.sh mounts at /ca/root.crt (SOURCE_DB_CA_CERT), so the password
// only goes to the server whose certificate that CA signed; a URL asking for
// less is refused. A local source (loopback, or a single-label Docker name
// as in test.sh) may set its own sslmode and defaults to `disable`.

const raw = process.env.SOURCE_DB_URL ?? '';
let url;
try {
  url = new URL(raw);
} catch {
  console.error('SOURCE_DB_URL is not a valid postgresql:// URL.');
  process.exit(1);
}
if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
  console.error('SOURCE_DB_URL must start with postgresql://.');
  process.exit(1);
}

const local =
  ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !url.hostname.includes('.');
const requested = url.searchParams.get('sslmode');
if (!local && requested && requested !== 'verify-full') {
  console.error('A remote SOURCE_DB_URL must use sslmode=verify-full (or leave it out).');
  process.exit(1);
}
const values = {
  PGHOST: url.hostname.replace(/^\[|\]$/gu, ''),
  PGPORT: url.port || '5432',
  PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password),
  PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//u, '')) || 'postgres',
  PGSSLMODE: local ? (requested ?? 'disable') : 'verify-full',
  PGAPPNAME: 'transport-aws-copy',
  ...(local ? {} : { PGSSLROOTCERT: '/ca/root.crt' }),
};
for (const [name, value] of Object.entries(values)) {
  if (!value) {
    console.error(`SOURCE_DB_URL has no ${name.slice(2).toLowerCase()}.`);
    process.exit(1);
  }
  // docker --env-file takes the rest of the line literally.
  if (/[\r\n]/u.test(value)) {
    console.error(`SOURCE_DB_URL has a line break in its ${name.slice(2).toLowerCase()}.`);
    process.exit(1);
  }
  process.stdout.write(`${name}=${value}\n`);
}
