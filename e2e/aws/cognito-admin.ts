import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// What the sign-up walk does with the job's AWS credentials (OIDC role of
// the staging environment), because nobody reads the mailbox of its address:
// confirm the account the test itself just registered, and delete it at the
// end. Only for addresses of the SES mailbox simulator and the operators the
// rehearsal invites (AWS22), so it can never touch a person's account nor a
// demo one.

const run = promisify(execFile);

/** Accepts every email and never bounces (docs.aws.amazon.com/ses, mailbox simulator). */
export function simulatorEmail(label: string): string {
  return `success+${label}@simulator.amazonses.com`;
}

async function aws(args: readonly string[]): Promise<string> {
  const { stdout } = await run('aws', [...args, '--output', 'text']);
  return stdout.trim();
}

const SIMULATOR_EMAIL = /^success\+[a-z0-9-]+@simulator\.amazonses\.com$/u;
/** Invited operators of the rehearsal (AWS22): phones 81 0000 XXXX, which nobody has. */
const REHEARSAL_OPERATOR = /^52810000\d{4}@tel\.transport\.invalid$/u;

async function userPool(email: string): Promise<string> {
  if (!SIMULATOR_EMAIL.test(email) && !REHEARSAL_OPERATOR.test(email)) {
    throw new Error(`Only accounts the rehearsal creates, not ${email}.`);
  }
  // transport-staging: never the production pool, whatever the credentials.
  const account = await aws(['sts', 'get-caller-identity', '--query', 'Account']);
  if (account !== '319698060311') throw new Error(`Not the staging account: ${account}.`);
  return aws([
    'ssm',
    'get-parameter',
    '--name',
    '/transport/auth/user-pool-id',
    '--query',
    'Parameter.Value',
  ]);
}

/** Does what typing the emailed code does: confirms the account and its email. */
export async function confirmSimulatorAccount(email: string): Promise<void> {
  const target = ['--user-pool-id', await userPool(email), '--username', email];
  await aws(['cognito-idp', 'admin-confirm-sign-up', ...target]);
  await aws([
    'cognito-idp',
    'admin-update-user-attributes',
    ...target,
    '--user-attributes',
    'Name=email_verified,Value=true',
  ]);
}

/**
 * Removes the account from Cognito; its rows leave with the next copy. An
 * account that was never created is fine; any other failure is not.
 */
export async function deleteRehearsalAccount(email: string): Promise<void> {
  const target = ['--user-pool-id', await userPool(email), '--username', email];
  try {
    await aws(['cognito-idp', 'admin-delete-user', ...target]);
  } catch (error) {
    if (!String((error as { stderr?: unknown }).stderr).includes('UserNotFoundException')) {
      throw error;
    }
  }
}
