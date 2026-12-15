import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// scripts/amplify-web-closed.sh (AWS23) with a fake `aws` and `curl`: real
// data goes to staging only when every address of its web is closed.

const root = fileURLToPath(new URL('../..', import.meta.url));
let bin = '';

beforeAll(() => {
  bin = mkdtempSync(join(tmpdir(), 'web-closed-'));
  const fake = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake('aws', 'case "$2" in env) echo "$ENVIRONMENTS" ;; *) echo "$DEPLOYMENTS" ;; esac');
  // The status is the start of the host name: https://401-a--web.amplify.app.
  // The redirect is REDIRECT.
  fake('curl', 'for url; do :; done; url=${url#https://}; printf "%s %s" "${url%%-*}" "$REDIRECT"');
});
afterAll(() => {
  rmSync(bin, { recursive: true, force: true });
});

const web = (host: string) => `https://${host}--web.amplify.app`;

function run(
  hosts: string[],
  extra: object = {},
  environments: unknown[] = [],
  actions = 'false',
  redirect = '',
) {
  const { status, stdout } = spawnSync(
    'bash',
    [join(root, 'scripts/amplify-web-closed.sh'), 'web'],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
        GITHUB_ACTIONS: actions,
        REDIRECT: redirect,
        ENVIRONMENTS: JSON.stringify({ environments }),
        DEPLOYMENTS: JSON.stringify({
          deployments: hosts.map((host) => ({ DomainName: web(host) })),
          ...extra,
        }),
      },
    },
  );
  return { status, stdout };
}

describe('amplify-web-closed.sh', () => {
  it('passes when every address is closed or gone', () => {
    const result = run(['401-a', '403-b', '404-c', '410-d'], {}, [
      { Url: web('401-preview') },
      { Url: '' },
    ]);
    expect(result).toMatchObject({ status: 0 });
    expect(result.stdout).toContain('The 5 addresses of web are closed.');
  });

  it.each(['200-a', '307-a', '500-a', '000-a'])('refuses an address that answers %s', (host) => {
    const result = run(['401-ok', host]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`${web(host)} (${host.slice(0, 3)})`);
    expect(result.stdout).toContain('1 of 2 addresses');
  });

  it("passes an address that Amplify's access control sends to sign in", () => {
    const signIn = 'https://us-east-1.signin.aws/platform/authorize?request_uri=token';
    expect(run(['302-a'], {}, [], 'false', signIn).status).toBe(0);
    // The same target with another status is not how access control answers.
    expect(run(['200-a'], {}, [], 'false', signIn).status).toBe(1);
  });

  it.each([
    '',
    'https://302-a--web.amplify.app/cliente',
    'https://us-east-1.signin.aws.example.com/platform/authorize?x=1',
    'https://example.com/?next=https://us-east-1.signin.aws/platform/authorize?',
  ])('refuses a 302 to anywhere else (%s)', (redirect) => {
    const result = run(['302-a'], {}, [], 'false', redirect);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`${web('302-a')} (302)`);
  });

  it('keeps the open addresses out of the public log of a workflow', () => {
    const result = run(['200-a'], {}, [], 'true');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('1 of 1 addresses');
    expect(result.stdout).not.toContain(web('200-a'));
  });

  it('refuses an open environment address, an empty list and an incomplete one', () => {
    expect(run(['401-a'], {}, [{ Url: web('200-preview') }]).status).toBe(1);
    expect(run([]).status).toBe(1);
    expect(run(['401-a'], { nextToken: 'more' }).status).toBe(1);
  });

  it('refuses a list it cannot read', () => {
    expect(run(['401-a'], { deployments: null }).status).not.toBe(0);
  });

  it('runs in aws-rehearsal.yml before anything is read from the source', () => {
    const workflow = readFileSync(join(root, '.github/workflows/aws-rehearsal.yml'), 'utf8');
    const check = workflow.indexOf('bash scripts/amplify-web-closed.sh transport-web');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(workflow.indexOf('- name: Dump the source (read only)'));
    // Only a demo run may go on with open addresses.
    expect(workflow.match(/continue-on-error: .*/gu)).toEqual([
      "continue-on-error: ${{ inputs.source == 'demo' }}",
    ]);
  });
});
