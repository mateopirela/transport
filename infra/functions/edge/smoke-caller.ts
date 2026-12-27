// Used by smoke.sh (AWS21): runs the functions' own session check against the
// real user pool. Each argument is a file with a token; prints one line per
// file: the platform user id, `refused` or `error <reason>`. Never a token.
import { readFileSync } from 'node:fs';
import { callerVerifierFromEnv } from './cognito-caller.ts';

const verify = callerVerifierFromEnv(process.env);
if (!verify) throw new Error('COGNITO_USER_POOL_ID or COGNITO_CLIENT_IDS is missing or malformed');

for (const file of process.argv.slice(2)) {
  const answer = await verify(readFileSync(file, 'utf8')).then(
    (id) => id ?? 'refused',
    (error: unknown) => `error ${error instanceof Error ? error.message : 'unknown'}`,
  );
  process.stdout.write(`${answer}\n`);
}
