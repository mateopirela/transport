import { financeMonthLabel, ratingsCopy, RATINGS_PAGE_SIZE } from '@transport/shared';

import { PageSection } from '@/components/page-section';
import { Pager } from '@/components/pager';
import { Empty } from '@/components/ui/empty';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import type { CompanyRatings } from '@/lib/ratings/queries';

import { RatingBadge, Stars } from './stars';

const c = ratingsCopy.company;
const s = ratingsCopy.staff;

/**
 * "Calificación de tu empresa" (Q3), for the Gerente only: the average the
 * clients see and what they said, by month, without who or on which trip.
 */
export function CompanyRating({
  rating,
  page,
  pageHref,
}: {
  rating: CompanyRatings;
  page: number;
  pageHref: (page: number) => string;
}) {
  const { summary, items, shared, notShown } = rating;
  return (
    <div data-testid="company-rating">
      <PageSection
        id="empresa"
        title={c.title}
        description={c.description}
        action={summary ? <RatingBadge summary={summary} /> : undefined}
      >
        {!summary ? (
          <Empty title={c.empty} description={c.emptyHint} />
        ) : items.length === 0 ? (
          <Empty title={c.noneShared} />
        ) : (
          <Table cards headers={[s.rating, s.comment, c.month]}>
            {items.map((item, i) => (
              // The rows carry no id on purpose, and nothing here keeps state.
              <TableRow key={i}>
                <TableCell label={s.rating}>
                  <Stars value={item.stars} />
                </TableCell>
                <TableCell label={s.comment}>
                  {item.comment ? (
                    <span className="block max-w-prose wrap-anywhere whitespace-pre-line">
                      {item.comment}
                    </span>
                  ) : (
                    <span className="text-text-dim">{s.noComment}</span>
                  )}
                </TableCell>
                <TableCell label={c.month} className="whitespace-nowrap">
                  {financeMonthLabel(item.month)}
                </TableCell>
              </TableRow>
            ))}
          </Table>
        )}
        <Pager
          page={page}
          pageSize={RATINGS_PAGE_SIZE}
          shown={items.length}
          total={shared}
          href={pageHref}
        />
        {notShown > 0 && <p className="text-footnote text-text-dim">{c.notShown(notShown)}</p>}
      </PageSection>
    </div>
  );
}
