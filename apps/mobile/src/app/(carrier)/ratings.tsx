import { ratingsCopy } from '@transport/shared';
import { Stack } from 'expo-router';
import { useCallback, useState } from 'react';

import { CompanyRatingSection, PeopleRatings, TripRatingRows } from '../../components/rating-list';
import {
  Button,
  Empty,
  Footnote,
  LoadError,
  Screen,
  SectionHeader,
  Skeleton,
} from '../../components/ui';
import { loadCompanyRatings, loadStaffRatings } from '../../lib/ratings-api';
import { useCarrierData, type CarrierContext } from '../../lib/use-carrier';

const c = ratingsCopy.staff;

/**
 * "Evaluaciones" (N7): for the Gerente, the stars of every coordinator and
 * operator; for a Coordinador, their own and their operators'. Postgres
 * decides what comes back. The Gerente reads first what the clients say of
 * the company (Q3); nobody else in it does.
 */
export default function RatingsScreen() {
  const [pages, setPages] = useState(1);
  const [companyPages, setCompanyPages] = useState(1);
  const load = useCallback(
    async ({ client, isManager }: CarrierContext) => {
      const [staff, company] = await Promise.all([
        loadStaffRatings(client, pages),
        isManager ? loadCompanyRatings(client, companyPages) : null,
      ]);
      return { ...staff, company };
    },
    [pages, companyPages],
  );
  const { carrier, state, reload } = useCarrierData(load);
  const manager = carrier?.isManager === true;
  const people = state.status === 'ready' ? state.data.people : [];
  const names = new Map(people.map((person) => [person.id, person.name]));
  return (
    <Screen belowHeader>
      <Stack.Screen options={{ title: c.title }} />
      {state.status === 'loading' ? (
        <Skeleton />
      ) : state.status === 'error' ? (
        <LoadError onRetry={() => void reload()} />
      ) : (
        <>
          <Footnote>{manager ? c.managerDescription : c.coordinatorDescription}</Footnote>
          {state.data.company ? (
            <CompanyRatingSection
              rating={state.data.company}
              onOlder={() => setCompanyPages((n) => n + 1)}
            />
          ) : null}
          <PeopleRatings
            title={manager ? c.coordinators : c.own}
            empty={c.noCoordinators}
            people={people.filter((person) => person.subject === 'coordinator')}
          />
          <PeopleRatings
            title={c.operators}
            empty={c.noOperators}
            people={people.filter((person) => person.subject === 'operator')}
          />
          <SectionHeader title={c.latest} />
          {state.data.latest.length === 0 ? (
            <Empty title={c.empty} body={c.emptyHint} />
          ) : (
            <TripRatingRows
              ratings={state.data.latest}
              nameOf={(id) => (id && names.get(id)) ?? c.formerMember}
            />
          )}
          {state.data.more ? (
            <Button label={c.older} variant="secondary" onPress={() => setPages((n) => n + 1)} />
          ) : null}
        </>
      )}
    </Screen>
  );
}
