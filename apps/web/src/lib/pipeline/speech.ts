/** `base` followed by a dictated `transcript`, one space apart, cut to `max` characters. */
export function appendTranscript(base: string, transcript: string, max: number): string {
  const spoken = transcript.trim();
  if (!spoken) return base;
  const joined = base.trim() ? `${base.trimEnd()} ${spoken}` : spoken;
  return joined.slice(0, max);
}
