import type { SandboxInstance } from '@blaxel/core';

import type { AgentResponse, ReviewComment } from '../../src/types';
import type { RepoConfig } from '../../src/runtime/config';
import { lockfileToPublish, WORKSPACE_LOCKFILE } from '../../src/runtime/edits';
import { fixValidationErrors } from '../../src/runtime/fix-validation';
import {
  assertPipelineBranch,
  checkoutRepository,
  publishRepositoryChanges,
  repositoryPath,
} from '../../src/runtime/github-snapshot';
import { log } from '../../src/runtime/log';
import {
  createSandbox,
  deleteSandbox,
  runInSandbox,
  runValidation,
} from '../../src/runtime/sandbox';
import { fixFileFromReview } from './claude';

const MAX_VALIDATION_ROUNDS = 1;
const SEVERITY_ORDER: Record<ReviewComment['severity'], number> = { error: 0, warning: 1, info: 2 };

export interface FixerInput {
  requestId: string;
  repo: Pick<RepoConfig, 'owner' | 'name'>;
  branchName: string;
  reviewComments: ReviewComment[];
  iteration: number;
}

export interface FixerOutput {
  pushed: boolean;
  commitSha: string;
}

/**
 * Check out the pipeline branch, address each review comment (errors first),
 * validate once more and push one commit. A comment that cannot be applied is
 * skipped; the next review sees what is left.
 */
export async function fixCode(input: FixerInput): Promise<AgentResponse<FixerOutput>> {
  const { requestId, repo, branchName, reviewComments, iteration } = input;
  const token = process.env['GITHUB_TOKEN'];
  if (!token) return { success: false, error: 'GITHUB_TOKEN is required.' };

  let sandbox: SandboxInstance | undefined;
  try {
    assertPipelineBranch(branchName, requestId);
    sandbox = await createSandbox(
      `fixer-${requestId.slice(0, 8)}-i${String(iteration)}-${String(Date.now())}`,
      '1h',
    );
    const box = sandbox;
    const snapshot = await checkoutRepository(repo, branchName, token, (command) =>
      runInSandbox(box, command, '/'),
    );

    const changed = new Map<string, string>();
    const lockfileBefore = await box.fs.read(repositoryPath(WORKSPACE_LOCKFILE)).catch(() => null);
    const ordered = [...reviewComments].sort(
      (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
    );
    for (const comment of ordered) {
      const path = repositoryPath(comment.file);
      const current = await box.fs.read(path).catch(() => null);
      if (current === null) {
        console.warn(`[fixer] ${comment.file} not found; skipping comment`);
        continue;
      }
      log(`[fixer] Fixing ${comment.severity} comment on ${comment.file}`);
      try {
        const fixed = await fixFileFromReview({
          filePath: comment.file,
          fileContent: current,
          comment,
        });
        await box.fs.write(path, fixed);
        changed.set(comment.file, fixed);
      } catch (error) {
        console.warn(
          `[fixer] Skipping comment on ${comment.file}:`,
          error instanceof Error ? error.message : error,
        );
      }
    }
    if (changed.size === 0) return { success: true, data: { pushed: false, commitSha: '' } };

    for (let round = 0; round <= MAX_VALIDATION_ROUNDS; round++) {
      const errors = await runValidation(box);
      if (!errors || round === MAX_VALIDATION_ROUNDS) break;
      const fixes = await fixValidationErrors({
        errors,
        filesChanged: [...changed].map(([path, content]) => ({ path, content })),
        planContext: `Addressing review feedback, round ${String(iteration)}.`,
      });
      if (!fixes.length) break;
      for (const fix of fixes) {
        await box.fs.write(repositoryPath(fix.path), fix.content);
        changed.set(fix.path, fix.content);
      }
    }

    const lockfile = lockfileToPublish(
      changed.keys(),
      lockfileBefore,
      await box.fs.read(repositoryPath(WORKSPACE_LOCKFILE)).catch(() => null),
    );
    if (lockfile) changed.set(lockfile.path, lockfile.content);

    const commitSha = await publishRepositoryChanges({
      repo,
      snapshot,
      branch: branchName,
      token,
      message: `fix: address review feedback (round ${String(iteration)})`,
      changes: [...changed].map(([path, content]) => ({ path, content })),
    });
    if (!commitSha) return { success: true, data: { pushed: false, commitSha: '' } };
    log(`[fixer] Pushed ${commitSha} to ${branchName}`);
    return { success: true, data: { pushed: true, commitSha } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[fixer] Error for request ${requestId}: ${message}`);
    return { success: false, error: message };
  } finally {
    if (sandbox) await deleteSandbox(sandbox);
  }
}
