/** `text` cut to `max` characters with an ellipsis (the description in lists and titles). */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;
}
