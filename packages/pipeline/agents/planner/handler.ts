import { planOutputSchema } from '../../src/schema';
import type { AgentResponse, PlanOutput } from '../../src/types';
import { askClaudeJson } from '../../src/runtime/claude';
import type { RepoConfig } from '../../src/runtime/config';
import { log } from '../../src/runtime/log';
import { buildSystemPrompt } from './prompt';

const MAX_LISTED_FILES = 1500;

export interface PlannerInput {
  requestId: string;
  description: string;
}

async function github<T>(repo: RepoConfig, token: string, path: string): Promise<T | null> {
  const response = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.name}${path}`, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  return response.ok ? ((await response.json()) as T) : null;
}

/** CLAUDE.md and the file list of the default branch, so the plan follows the repo. */
async function repoContext(repo: RepoConfig): Promise<{ claudeMd: string; structure: string }> {
  const token = process.env['GITHUB_TOKEN'];
  if (!token) return { claudeMd: '', structure: '' };
  const [readme, tree] = await Promise.all([
    github<{ content?: string }>(repo, token, `/contents/CLAUDE.md?ref=${repo.defaultBranch}`),
    github<{ tree?: { path: string; type: string }[] }>(
      repo,
      token,
      `/git/trees/${repo.defaultBranch}?recursive=1`,
    ),
  ]);
  const claudeMd = readme?.content ? Buffer.from(readme.content, 'base64').toString('utf8') : '';
  const files = (tree?.tree ?? [])
    .filter((entry) => entry.type === 'blob' && !entry.path.includes('node_modules/'))
    .map((entry) => entry.path);
  const structure =
    files.slice(0, MAX_LISTED_FILES).join('\n') +
    (files.length > MAX_LISTED_FILES
      ? `\n(${String(files.length - MAX_LISTED_FILES)} more files not listed)`
      : '');
  return { claudeMd, structure };
}

export async function planChanges(
  input: PlannerInput,
  repo: RepoConfig,
): Promise<AgentResponse<PlanOutput>> {
  try {
    const context = await repoContext(repo);
    const raw = await askClaudeJson(
      `Analyze this change request and produce the implementation plan.\n\n## Change request\n${input.description}`,
      buildSystemPrompt({ repoName: `${repo.owner}/${repo.name}`, ...context }),
    );
    const parsed = planOutputSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        success: false,
        error: `Plan validation failed: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      };
    }
    log(
      `[planner] Plan for ${input.requestId}: ${String(parsed.data.files.length)} files, complexity=${parsed.data.complexity}`,
    );
    return { success: true, data: parsed.data };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Planner failed: ${message}` };
  }
}
