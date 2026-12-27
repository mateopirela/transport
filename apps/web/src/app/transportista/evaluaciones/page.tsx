import {
  formatDate,
  parsePageParam,
  parseRatingPerson,
  ratingsCopy,
  RATINGS_PAGE_SIZE,
  tripFolio,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageSection, textLink } from '@/components/page-section';
import { Pager } from '@/components/pager';
import { CompanyRating } from '@/components/ratings/company-rating';
import { RatingBadge, Stars } from '@/components/ratings/stars';
import { buttonVariants } from '@/components/ui/button';
import { Cell } from '@/components/ui/cell';
import { Empty } from '@/components/ui/empty';
import { Group } from '@/components/ui/group';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { carrierContext } from '@/lib/carrier/context';
import { withParams } from '@/lib/pagination';
import {
  getCompanyRatings,
  listStaffRatings,
  listTripRatings,
  type StaffRating,
} from '@/lib/ratings/queries';
import { carrierTripPath, paths } from '@/lib/routing';

const c = ratingsCopy.staff;

export const metadata: Metadata = { title: c.title };

/** People with their stars; each opens the trips behind them. */
function People({
  people,
  empty,
  selected,
}: {
  people: readonly StaffRating[];
  empty: string;
  selected: string | null;
}) {
  if (people.length === 0) return <Empty title={empty} />;
  return (
    <Group>
      {people.map((person) => (
        <Cell
          key={person.id}
          title={person.name}
          value={<RatingBadge summary={person.summary} />}
          href={
            person.summary && person.id !== selected
              ? `${withParams(paths.carrierRatings, {}, { persona: person.id })}#viajes`
              : undefined
          }
        />
      ))}
    </Group>
  );
}

/**
 * "Evaluaciones" (N7): for the Gerente, the stars of every coordinator and
 * operator; for a Coordinador, their own and those of their operators. The
 * policy of trip_ratings and staff_rating_summaries decide what comes back.
 * The Gerente reads first what the clients say of the company (Q3); nobody
 * else in it does.
 */
export default async function CarrierRatingsPage({
  searchParams,
}: PageProps<'/transportista/evaluaciones'>) {
  const { supabase, isManager } = await carrierContext(paths.carrierRatings);
  const query = await searchParams;
  const personId = parseRatingPerson(query.persona);
  const page = parsePageParam(query.p);
  const companyPage = parsePageParam(query.pe);
  const [people, ratings, company] = await Promise.all([
    listStaffRatings(supabase),
    listTripRatings(supabase, { personId }, page),
    isManager ? getCompanyRatings(supabase, companyPage) : null,
  ]);
  const names = new Map(people.map((person) => [person.id, person.name]));
  const selected = personId ? names.get(personId) : undefined;
  const coordinators = people.filter((person) => person.subject === 'coordinator');
  const operators = people.filter((person) => person.subject === 'operator');
  return (
    <>
      <PageHeader
        title={c.title}
        description={isManager ? c.managerDescription : c.coordinatorDescription}
      />
      <div className="space-y-8">
        {company && (
          <CompanyRating
            rating={company}
            page={companyPage}
            pageHref={(n) =>
              `${withParams(
                paths.carrierRatings,
                { persona: personId ?? undefined, p: page > 1 ? String(page) : undefined },
                { pe: n > 1 ? n : undefined },
              )}#empresa`
            }
          />
        )}
        <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
          <PageSection title={isManager ? c.coordinators : c.own}>
            <People people={coordinators} empty={c.noCoordinators} selected={personId} />
          </PageSection>
          <PageSection title={c.operators}>
            <People people={operators} empty={c.noOperators} selected={personId} />
          </PageSection>
        </div>
        <PageSection
          id="viajes"
          title={selected ? c.latestOf(selected) : c.latest}
          action={
            personId ? (
              <Link
                href={paths.carrierRatings}
                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
              >
                {c.all}
              </Link>
            ) : undefined
          }
        >
          {ratings.items.length === 0 ? (
            <Empty title={c.empty} description={c.emptyHint} />
          ) : (
            <Table cards headers={[c.person, c.rating, c.comment, c.date]}>
              {ratings.items.map((rating) => (
                <TableRow key={rating.id}>
                  <TableCell primary>
                    <span className="block">
                      <span className="block">
                        {(rating.personId && names.get(rating.personId)) ?? c.formerMember}
                      </span>
                      <Link
                        href={carrierTripPath(rating.tripId)}
                        className={`text-footnote font-normal ${textLink}`}
                      >
                        {c.trip(tripFolio(rating.tripId) ?? '')}
                      </Link>
                    </span>
                  </TableCell>
                  <TableCell label={c.rating}>
                    <Stars value={rating.stars} />
                  </TableCell>
                  <TableCell label={c.comment}>
                    {rating.comment ? (
                      <span className="block max-w-prose wrap-anywhere whitespace-pre-line">
                        {rating.comment}
                      </span>
                    ) : (
                      <span className="text-text-dim">{c.noComment}</span>
                    )}
                  </TableCell>
                  <TableCell label={c.date} className="whitespace-nowrap tabular-nums">
                    {formatDate(rating.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </Table>
          )}
          <Pager
            page={page}
            pageSize={RATINGS_PAGE_SIZE}
            shown={ratings.items.length}
            total={ratings.total}
            href={(n) =>
              withParams(
                paths.carrierRatings,
                {
                  persona: personId ?? undefined,
                  pe: companyPage > 1 ? String(companyPage) : undefined,
                },
                { p: n > 1 ? n : undefined },
              )
            }
          />
        </PageSection>
      </div>
    </>
  );
}
