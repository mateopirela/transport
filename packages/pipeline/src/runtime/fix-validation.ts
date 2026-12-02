import { askClaude } from './claude';

export interface ChangedFile {
  path: string;
  content: string;
}

/**
 * Ask Claude to fix install, typecheck or lint errors in the changed files.
 * An answer without usable fixes yields none: validation is best effort and
 * the reviewer sees whatever is left.
 */
export async function fixValidationErrors(input: {
  errors: string;
  filesChanged: readonly ChangedFile[];
  planContext: string;
}): Promise<ChangedFile[]> {
  const files = input.filesChanged
    .map((file) => `### ${file.path}\n\`\`\`\n${file.content}\n\`\`\``)
    .join('\n\n');
  const text = await askClaude(
    `## Validation errors\n\`\`\`\n${input.errors.slice(0, 20_000)}\n\`\`\`\n\n## Changed files\n${files}\n\nFix the errors and return a JSON object with a "files" array. Each element has "path" and "content" (the complete corrected file). Include only files that need changes.`,
    [
      'You are an expert software engineer fixing lint and type-check errors.',
      'Fix only the errors; do not refactor or add features.',
      '',
      '## Plan context',
      input.planContext,
    ].join('\n'),
    { failOnTruncate: true },
  ).catch((error: unknown) => {
    console.warn(
      '[validation] Fix request failed:',
      error instanceof Error ? error.message : error,
    );
    return '';
  });

  try {
    const parsed = JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0] ?? '') as { files?: unknown };
    if (Array.isArray(parsed.files)) {
      return parsed.files.filter(
        (file): file is ChangedFile =>
          typeof file === 'object' &&
          file !== null &&
          typeof (file as ChangedFile).path === 'string' &&
          typeof (file as ChangedFile).content === 'string',
      );
    }
  } catch {
    // Not JSON: no fixes.
  }
  console.warn('[validation] No file fixes returned:', text.slice(0, 300));
  return [];
}
