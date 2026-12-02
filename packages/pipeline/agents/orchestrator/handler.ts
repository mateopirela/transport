import type { PlanOutput, ReviewResult } from '../../src/types';
import type { PipelineConfig } from '../../src/runtime/config';
import {
  getRequest,
  transitionRequest,
  updateRequest,
  type PipelineDb,
} from '../../src/runtime/db';
import { runJob } from '../../src/runtime/jobs';
import { log } from '../../src/runtime/log';
import { mergeWhenGreen } from '../../src/runtime/merge';

const MINUTE = 60_000;
/** How long the orchestrator waits for each step; each job's own timeout is a bit longer. */
const WAIT = {
  planner: 20 * MINUTE,
  coder: 130 * MINUTE,
  reviewer: 35 * MINUTE,
  fixer: 70 * MINUTE,
  notifier: 15 * MINUTE,
  merge: 45 * MINUTE,
};

/**
 * Drive a pending request through plan → code → review (with fix rounds) →
 * notify. Each step is its own job; a step that fails or times out rejects
 * the request.
 */
export async function runPipeline(
  requestId: string,
  config: PipelineConfig,
  db: PipelineDb,
): Promise<void> {
  try {
    const request = await getRequest(db, requestId);
    if (request.status !== 'pending') {
      console.warn(
        `[orchestrator] Request ${requestId} is ${request.status}, not pending; skipping.`,
      );
      return;
    }

    // Taking the request is the claim: pipeline_transition lets only one run
    // move it out of pending.
    try {
      await transitionRequest(db, requestId, 'planning', 'orchestrator', 'start_planning');
    } catch (error) {
      console.warn(
        `[orchestrator] Request ${requestId} was taken by another run:`,
        error instanceof Error ? error.message : error,
      );
      return;
    }

    // ---- Plan ----------------------------------------------------------
    const planned = await runJob(
      db,
      config.jobs.planner,
      { requestId, description: request.description },
      WAIT.planner,
    );
    if (!planned.success) {
      await failRequest(db, requestId, `Planner failed: ${planned.error ?? 'unknown error'}`);
      return;
    }
    const plan = planned.data as PlanOutput | undefined;
    if (!plan || !Array.isArray(plan.files)) {
      await failRequest(db, requestId, 'Planner returned no plan');
      return;
    }
    await updateRequest(db, requestId, { plan });
    await transitionRequest(db, requestId, 'planned', 'orchestrator', 'planning_complete');

    // ---- Code ----------------------------------------------------------
    await transitionRequest(db, requestId, 'coding', 'orchestrator', 'start_coding');
    const coded = await runJob(
      db,
      config.jobs.coder,
      { requestId, plan, repo: config.repo, branchPrefix: config.branchPrefix },
      WAIT.coder,
    );
    if (!coded.success) {
      await failRequest(db, requestId, `Coder failed: ${coded.error ?? 'unknown error'}`);
      return;
    }
    const pr = (coded.data ?? {}) as Record<string, unknown>;
    const branchName = pr['branchName'];
    const prNumber = pr['prNumber'];
    const prUrl = pr['prUrl'];
    if (
      typeof branchName !== 'string' ||
      typeof prNumber !== 'number' ||
      typeof prUrl !== 'string'
    ) {
      await failRequest(db, requestId, 'Coder returned no pull request');
      return;
    }
    await updateRequest(db, requestId, {
      branch_name: branchName,
      pr_number: prNumber,
      pr_url: prUrl,
    });
    await transitionRequest(db, requestId, 'coded', 'orchestrator', 'coding_complete');

    // ---- Review, with fix rounds ---------------------------------------
    const repo = { owner: config.repo.owner, name: config.repo.name };
    let fixIterations = 0;
    let approvedSha: string | undefined;
    for (;;) {
      await transitionRequest(db, requestId, 'reviewing', 'orchestrator', 'start_reviewing');
      const reviewed = await runJob(
        db,
        config.jobs.reviewer,
        {
          requestId,
          repo,
          prNumber,
          confidenceThreshold: config.greptileConfidenceThreshold,
        },
        WAIT.reviewer,
      );
      if (!reviewed.success) {
        await failRequest(db, requestId, `Reviewer failed: ${reviewed.error ?? 'unknown error'}`);
        return;
      }
      const review = reviewed.data as ReviewResult | undefined;
      if (review) await updateRequest(db, requestId, { review_score: review.confidence });
      if (review?.approved) {
        approvedSha = review.headSha;
        break;
      }

      if (fixIterations >= config.maxFixIterations) {
        await updateRequest(db, requestId, {
          error_message: `Review not approved after ${String(config.maxFixIterations)} fix rounds`,
        });
        await transitionRequest(
          db,
          requestId,
          'rejected',
          'orchestrator',
          'max_iterations_reached',
        );
        return;
      }
      // The fixer works from the reviewer's comments; without any there is nothing to change.
      const reviewComments = review?.comments ?? [];
      if (reviewComments.length === 0) {
        await failRequest(db, requestId, 'Review not approved and the reviewer left no comments');
        return;
      }

      fixIterations += 1;
      await transitionRequest(db, requestId, 'fixing', 'orchestrator', 'start_fixing');
      const fixed = await runJob(
        db,
        config.jobs.fixer,
        { requestId, repo, branchName, prNumber, reviewComments, iteration: fixIterations },
        WAIT.fixer,
      );
      if (!fixed.success) {
        await failRequest(db, requestId, `Fixer failed: ${fixed.error ?? 'unknown error'}`);
        return;
      }
      await updateRequest(db, requestId, { fix_iterations: fixIterations });
      await transitionRequest(db, requestId, 'coded', 'orchestrator', 'fix_complete');
    }

    // ---- Approved: notify ----------------------------------------------
    await transitionRequest(db, requestId, 'approved', 'orchestrator', 'review_approved');

    // Owner decision 2026-12-01: approved PRs merge themselves, and merging to
    // main deploys to production, so it only happens once all of CI passed.
    const githubToken = process.env['GITHUB_TOKEN'];
    let mergeProblem: string | null;
    if (!githubToken) mergeProblem = 'GITHUB_TOKEN is not set; not merging.';
    else if (!approvedSha)
      mergeProblem = 'The review did not report the commit it approved; not merging.';
    else {
      try {
        mergeProblem = await mergeWhenGreen(repo, prNumber, githubToken, {
          approvedSha,
          maxWaitMs: WAIT.merge,
        });
      } catch (error) {
        // The code is approved either way; a failed merge must not reject the request.
        mergeProblem = `Merge failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    const mergeOutcome = mergeProblem ?? `PR #${String(prNumber)} merged.`;
    log(`[orchestrator] ${mergeOutcome}`);
    const notified = await runJob(
      db,
      config.jobs.notifier,
      { requestId, prUrl, plan, deployTarget: config.deployTarget },
      WAIT.notifier,
    );
    if (notified.success) {
      const data = (notified.data ?? {}) as Record<string, unknown>;
      const summary = data['summary'];
      const previewUrl = data['previewUrl'];
      await updateRequest(db, requestId, {
        ...(typeof summary === 'string' ? { client_summary: summary } : {}),
        ...(typeof previewUrl === 'string' ? { preview_url: previewUrl } : {}),
      });
    } else {
      // The code is approved; a failed notification does not undo that.
      console.error(`[orchestrator] Notifier failed for ${requestId}: ${notified.error ?? ''}`);
    }
    await transitionRequest(
      db,
      requestId,
      'notified',
      'orchestrator',
      'notification_sent',
      mergeOutcome,
    );
    log(`[orchestrator] Pipeline completed for request ${requestId}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[orchestrator] Unhandled error for ${requestId}:`, message);
    try {
      await failRequest(db, requestId, message);
    } catch (failError) {
      console.error(`[orchestrator] Could not reject ${requestId}:`, failError);
    }
  }
}

async function failRequest(db: PipelineDb, requestId: string, message: string): Promise<void> {
  console.error(`[orchestrator] Rejecting request ${requestId}: ${message}`);
  await updateRequest(db, requestId, { error_message: message });
  await transitionRequest(db, requestId, 'rejected', 'orchestrator', 'pipeline_failed', message);
}
