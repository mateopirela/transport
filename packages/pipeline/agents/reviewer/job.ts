import type { AgentResponse, ReviewResult } from '../../src/types';
import { pipelineConfig } from '../../src/runtime/config';
import { runGreptileReview } from '../../src/runtime/greptile';
import { runAgentJob } from '../../src/runtime/jobs';

async function review(input: Record<string, unknown>): Promise<AgentResponse<ReviewResult>> {
  const apiKey = process.env['GREPTILE_API_KEY'];
  const githubToken = process.env['GITHUB_TOKEN'];
  if (!apiKey || !githubToken) {
    return { success: false, error: 'GREPTILE_API_KEY and GITHUB_TOKEN are required.' };
  }
  const prNumber = input['prNumber'];
  if (typeof prNumber !== 'number') return { success: false, error: 'prNumber is required.' };
  const config = pipelineConfig();
  const threshold =
    typeof input['confidenceThreshold'] === 'number'
      ? input['confidenceThreshold']
      : config.greptileConfidenceThreshold;
  const data = await runGreptileReview({
    owner: config.repo.owner,
    repo: config.repo.name,
    prNumber,
    apiKey,
    githubToken,
    threshold,
    repositoryId: process.env['GREPTILE_REPOSITORY_ID'] || undefined,
    organization: process.env['GREPTILE_ORGANIZATION'] || undefined,
  });
  return { success: true, data };
}

runAgentJob('reviewer', review);
