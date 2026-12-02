import type { ReviewComment } from '../../src/types';
import { askClaude } from '../../src/runtime/claude';
import { applyEdits, EDIT_FORMAT_INSTRUCTIONS } from '../../src/runtime/edits';

/** Edit one file to address one review comment; throws when no edit applies. */
export async function fixFileFromReview(input: {
  filePath: string;
  fileContent: string;
  comment: ReviewComment;
}): Promise<string> {
  const { comment } = input;
  const response = await askClaude(
    [
      `## File: ${input.filePath}\n\`\`\`\n${input.fileContent}\n\`\`\``,
      '',
      `## Review comment (${comment.severity})`,
      ...(comment.line === null ? [] : [`Line: ${String(comment.line)}`]),
      comment.body,
      '',
      'Output the edit blocks now.',
    ].join('\n'),
    [
      'You are an expert software engineer addressing one code review comment.',
      'Fix only what the comment describes: no unrelated refactors, no new features.',
      'The result must be valid, working code.',
      EDIT_FORMAT_INSTRUCTIONS,
    ].join('\n'),
    { failOnTruncate: true },
  );
  const result = applyEdits(input.fileContent, response);
  if (!result.applied) {
    throw new Error(
      `No edit applied to ${input.filePath} (${String(result.failed)} did not match).`,
    );
  }
  return result.content;
}
