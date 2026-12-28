import { ratingsCopy, STAR_VALUES, type RatingSummary } from '@transport/shared';
import { Star } from 'lucide-react';

import { cn } from '@/lib/utils';

const c = ratingsCopy;

/** The stars of one rating: filled up to `value`, and said in words to a reader. */
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label={c.stars(value)}
      className={cn('inline-flex shrink-0 items-center gap-0.5', className)}
    >
      {STAR_VALUES.map((star) => (
        <Star
          key={star}
          aria-hidden
          className={cn('size-4', star <= value ? 'fill-current text-text' : 'text-control')}
        />
      ))}
    </span>
  );
}

/** "★ 4.5 (12)" next to a name; without ratings it says so. */
export function RatingBadge({
  summary,
  className,
}: {
  summary: RatingSummary | null | undefined;
  className?: string;
}) {
  if (!summary) {
    return (
      <span className={cn('text-footnote font-normal text-text-dim', className)}>{c.none}</span>
    );
  }
  return (
    <span
      role="img"
      aria-label={c.summaryLabel(summary.average, summary.count)}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-footnote font-semibold whitespace-nowrap text-text tabular-nums',
        className,
      )}
    >
      <Star aria-hidden className="size-3.5 fill-current" />
      {c.short(summary.average, summary.count)}
    </span>
  );
}
