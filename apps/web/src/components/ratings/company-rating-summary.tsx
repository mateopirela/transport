import { Stars } from './stars';
import { settlements } from '@transport/shared/copy';
import type { CompanyRatingSummary } from '@/lib/ratings/queries';

const copy = settlements.companyRating;

const STAR_LEVELS = [5, 4, 3, 2, 1] as const;

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('es-MX', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function distributionCount(
  distribution: CompanyRatingSummary['distribution'],
  level: number,
): number {
  if (Array.isArray(distribution)) {
    return distribution[level - 1] ?? 0;
  }
  return (distribution as Record<number, number>)[level] ?? 0;
}

export function CompanyRatingSummaryCard({ summary }: { summary: CompanyRatingSummary | null }) {
  const count = summary?.count ?? 0;

  if (!summary || count === 0 || summary.average === null) {
    return (
      <section aria-labelledby="company-rating-title" className="rounded-lg border p-4">
        <h2 id="company-rating-title" className="text-lg font-semibold">
          {copy.title}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">{copy.empty}</p>
      </section>
    );
  }

  const average = Number(summary.average);

  return (
    <section aria-labelledby="company-rating-title" className="rounded-lg border p-4">
      <h2 id="company-rating-title" className="text-lg font-semibold">
        {copy.title}
      </h2>

      <div className="mt-4 flex flex-col gap-6 sm:flex-row">
        <div className="flex flex-col items-start gap-1">
          <p className="text-4xl font-bold" data-testid="company-rating-average">
            {average.toFixed(1)}
          </p>
          <Stars value={average} />
          <p className="text-sm text-muted-foreground" data-testid="company-rating-count">
            {copy.count(count)}
          </p>
        </div>

        <ul className="flex-1 space-y-1" aria-label={copy.distribution}>
          {STAR_LEVELS.map((level) => {
            const levelCount = distributionCount(summary.distribution, level);
            const percent = count > 0 ? Math.round((levelCount / count) * 100) : 0;
            return (
              <li key={level} className="flex items-center gap-2 text-sm">
                <span className="w-6 text-right tabular-nums">{level}★</span>
                <div
                  className="h-2 flex-1 overflow-hidden rounded bg-muted"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                >
                  <div className="h-full bg-amber-400" style={{ width: `${percent}%` }} />
                </div>
                <span className="w-8 text-right tabular-nums text-muted-foreground">
                  {levelCount}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mt-6">
        <h3 className="text-base font-medium">{copy.commentsTitle}</h3>
        {summary.recentComments.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{copy.noComments}</p>
        ) : (
          <ul className="mt-2 divide-y">
            {summary.recentComments.map((item, index) => (
              <li key={item.id ?? index} className="py-3">
                <div className="flex items-center justify-between gap-2">
                  <Stars value={item.stars} />
                  {item.createdAt ? (
                    <time className="text-xs text-muted-foreground" dateTime={item.createdAt}>
                      {formatDate(item.createdAt)}
                    </time>
                  ) : null}
                </div>
                <p className="mt-1 text-sm">{item.comment}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export default CompanyRatingSummaryCard;