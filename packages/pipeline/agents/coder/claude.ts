import { askClaude } from '../../src/runtime/claude';
import { applyEdits, EDIT_FORMAT_INSTRUCTIONS } from '../../src/runtime/edits';

export interface FileChangeInput {
  filePath: string;
  currentContent: string | null;
  description: string;
  planContext: string;
  repoContext: string;
}

function systemPrompt(input: FileChangeInput, format: string): string {
  return [
    'You are an expert software engineer implementing one change of a larger plan.',
    'The result must be valid, working code that follows the repository conventions below.',
    format,
    '',
    '## Plan',
    input.planContext,
    '',
    '## Repository',
    input.repoContext,
  ].join('\n');
}

/**
 * New content for one file. An existing file is edited with search/replace
 * blocks; a new one is written whole, and a truncated answer throws.
 */
export async function generateFileChange(input: FileChangeInput): Promise<string> {
  if (input.currentContent !== null) {
    const response = await askClaude(
      `## Current file: ${input.filePath}\n${input.currentContent}\n\n## What to do\n${input.description}`,
      systemPrompt(input, EDIT_FORMAT_INSTRUCTIONS),
      { failOnTruncate: true },
    );
    const result = applyEdits(input.currentContent, response);
    if (!result.applied) {
      throw new Error(
        `No edit applied to ${input.filePath} (${String(result.failed)} did not match).`,
      );
    }
    if (result.failed) {
      console.warn(`[coder] ${String(result.failed)} edit(s) did not match in ${input.filePath}`);
    }
    return result.content;
  }

  const text = await askClaude(
    `## New file: ${input.filePath}\n\n## What to do\n${input.description}\n\nReturn the complete file content. No markdown fences. No explanation.`,
    systemPrompt(
      input,
      'Return ONLY the complete file content, with no markdown fences or commentary.',
    ),
    { failOnTruncate: true },
  );
  const content = text.trim();
  return /^```\w*\n([\s\S]*?)\n```$/.exec(content)?.[1] ?? content;
}
