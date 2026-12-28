import type { SandboxInstance } from '@blaxel/core';

import type { AgentResponse, PlanOutput } from '../../src/types';
import type { RepoConfig } from '../../src/runtime/config';
import { isLockfile, lockfileToPublish, WORKSPACE_LOCKFILE } from '../../src/runtime/edits';
import { fixValidationErrors } from '../../src/runtime/fix-validation';
import {
  assertPipelineBranch,
  checkoutRepository,
  publishRepositoryChanges,
  repositoryPath,
  shellArg,
} from '../../src/runtime/github-snapshot';
import { log } from '../../src/runtime/log';
import {
  createSandbox,
  deleteSandbox,
  runInSandbox,
  runValidation,
} from '../../src/runtime/sandbox';
import { generateFileChange } from './claude';
import { createPullRequest } from './github';

const MAX_FIX_ROUNDS = 2;

export interface CoderInput {
  requestId: string;
  plan: PlanOutput;
  repo: RepoConfig;
  branchPrefix: string;
}

export interface CoderOutput {
  branchName: string;
  prNumber: number;
  prUrl: string;
}

/**
 * Check out the default branch in a sandbox, apply the plan file by file,
 * validate (with up to two fix rounds), publish the edits to a new branch and
 * open a pull request. A file that cannot be generated is skipped and logged.
 */
export async function executeCode(input: CoderInput): Promise<AgentResponse<CoderOutput>> {
  const { requestId, plan, repo, branchPrefix } = input;
  const token = process.env['GITHUB_TOKEN'];
  if (!token) return { success: false, error: 'GITHUB_TOKEN is required.' };

  const shortId = requestId.slice(0, 8);
  const branchName = `${branchPrefix}req-${shortId}`;
  let sandbox: SandboxInstance | undefined;

  try {
    assertPipelineBranch(branchName, requestId);
    sandbox = await createSandbox(`coder-${shortId}-${String(Date.now())}`, '2h');
    const box = sandbox;
    const snapshot = await checkoutRepository(repo, repo.defaultBranch, token, (command) =>
      runInSandbox(box, command, '/'),
    );

    const repoContext = await box.fs
      .read(repositoryPath('CLAUDE.md'))
      .catch(() => `Repository ${repo.owner}/${repo.name}`);
    const planContext = [
      `Approach: ${plan.approach}`,
      `Complexity: ${plan.complexity}`,
      ...plan.files.map((file) => `- ${file.action} ${file.path}: ${file.description}`),
    ].join('\n');

    const changed = new Map<string, string>();
    const deleted = new Set<string>();
    const lockfileBefore = await box.fs.read(repositoryPath(WORKSPACE_LOCKFILE)).catch(() => null);

    for (const [index, file] of plan.files.entries()) {
      if (isLockfile(file.path)) {
        log(`[coder] Skipping lockfile ${file.path}; the install regenerates it`);
        continue;
      }
      log(
        `[coder] Step ${String(index + 1)}/${String(plan.files.length)}: ${file.action} ${file.path}`,
      );
      const path = repositoryPath(file.path);

      if (file.action === 'delete') {
        await runInSandbox(box, `rm -f -- ${shellArg(path)}`);
        deleted.add(file.path);
        changed.delete(file.path);
        continue;
      }

      const current = file.action === 'modify' ? await box.fs.read(path).catch(() => null) : null;
      let content: string;
      try {
        content = await generateFileChange({
          filePath: file.path,
          currentContent: current,
          description: file.description,
          planContext,
          repoContext,
        });
      } catch (error) {
        console.warn(
          `[coder] Skipping ${file.path}:`,
          error instanceof Error ? error.message : error,
        );
        continue;
      }
      const dir = file.path.split('/').slice(0, -1).join('/');
      if (dir) await runInSandbox(box, `mkdir -p -- ${shellArg(repositoryPath(dir))}`);
      await box.fs.write(path, content);
      deleted.delete(file.path);
      changed.set(file.path, content);
    }

    let validationPassed = false;
    for (let round = 0; round <= MAX_FIX_ROUNDS; round++) {
      const errors = await runValidation(box);
      if (!errors) {
        validationPassed = true;
        break;
      }
      if (round === MAX_FIX_ROUNDS) break;
      log(`[coder] Validation failed (round ${String(round + 1)}):\n${errors.slice(0, 2000)}`);
      const fixes = await fixValidationErrors({
        errors,
        filesChanged: [...changed].map(([path, content]) => ({ path, content })),
        planContext,
      });
      if (!fixes.length) break;
      for (const fix of fixes) {
        await box.fs.write(repositoryPath(fix.path), fix.content);
        deleted.delete(fix.path);
        changed.set(fix.path, fix.content);
      }
    }

    const lockfile = lockfileToPublish(
      changed.keys(),
      lockfileBefore,
      await box.fs.read(repositoryPath(WORKSPACE_LOCKFILE)).catch(() => null),
    );
    if (lockfile) changed.set(lockfile.path, lockfile.content);

    const commit = await publishRepositoryChanges({
      repo,
      snapshot,
      branch: branchName,
      token,
      message: `Pipeline: ${plan.approach.slice(0, 72)}`,
      changes: [
        ...[...changed].map(([path, content]) => ({ path, content })),
        ...[...deleted].map((path) => ({ path, content: null })),
      ],
      createBranch: true,
    });
    if (!commit) throw new Error('The plan produced no GitHub changes.');

    const pr = await createPullRequest({
      owner: repo.owner,
      repo: repo.name,
      head: branchName,
      base: repo.defaultBranch,
      title: `Pipeline: ${plan.approach.slice(0, 100)}`,
      body: pullRequestBody(plan, branchName, validationPassed),
      token,
    });
    log(`[coder] PR #${String(pr.number)} created: ${pr.url}`);
    return { success: true, data: { branchName, prNumber: pr.number, prUrl: pr.url } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[coder] Error for request ${requestId}: ${message}`);
    return { success: false, error: message };
  } finally {
    if (sandbox) await deleteSandbox(sandbox);
  }
}

function pullRequestBody(plan: PlanOutput, branchName: string, validationPassed: boolean): string {
  return [
    '## Approach',
    plan.approach,
    '',
    `## Files (${String(plan.files.length)})`,
    ...plan.files.map((file) => `- **${file.action}** \`${file.path}\`: ${file.description}`),
    ...(plan.risks.length ? ['', '## Risks', ...plan.risks.map((risk) => `- ${risk}`)] : []),
    '',
    '## Validation',
    validationPassed
      ? 'Install, typecheck and lint passed in the sandbox.'
      : 'Some validation checks did not pass; review carefully.',
    '',
    '---',
    `Branch \`${branchName}\` · complexity **${plan.complexity}** · opened by the pipeline`,
  ].join('\n');
}
