import { SandboxInstance } from '@blaxel/core';

import type { CommandResult } from './github-snapshot';
import { log } from './log';

/** Repo validation: install, then the scripts the repo defines (Transport uses pnpm). */
export const VALIDATE_COMMANDS = [
  '(command -v pnpm >/dev/null || npm install -g pnpm@12) && pnpm install',
  'pnpm run --if-present typecheck',
  'pnpm run --if-present lint',
];

export async function createSandbox(name: string, ttl: string): Promise<SandboxInstance> {
  const sandbox = await SandboxInstance.createIfNotExists({
    name,
    image: 'blaxel/node:latest',
    memory: 16384,
    ttl,
  });
  log(`[sandbox] ${name} ready`);
  return sandbox;
}

/** Run a command and wait for it; a non-zero exit is returned, not thrown. */
export async function runInSandbox(
  sandbox: SandboxInstance,
  command: string,
  workingDir = '/workspace',
): Promise<CommandResult> {
  const result = await sandbox.process.exec({
    name: `cmd-${String(Date.now())}`,
    command,
    workingDir,
    waitForCompletion: true,
    timeout: 600,
  });
  const output = result as Partial<{
    exitCode: number;
    stdout: string;
    stderr: string;
    logs: string;
  }>;
  return {
    exitCode: output.exitCode ?? 1,
    stdout: output.stdout ?? output.logs ?? '',
    stderr: output.stderr ?? '',
  };
}

/** Validation output of every failing command, or null when all pass. */
export async function runValidation(sandbox: SandboxInstance): Promise<string | null> {
  const errors: string[] = [];
  for (const command of VALIDATE_COMMANDS) {
    const result = await runInSandbox(sandbox, command);
    if (result.exitCode !== 0) {
      errors.push(`$ ${command}\n${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim());
    }
  }
  return errors.length > 0 ? errors.join('\n\n') : null;
}

/** Best effort: the sandbox's TTL removes it anyway. */
export async function deleteSandbox(sandbox: SandboxInstance): Promise<void> {
  try {
    await sandbox.delete();
  } catch (error) {
    console.warn(
      '[sandbox] Delete failed (ignored):',
      error instanceof Error ? error.message : error,
    );
  }
}
