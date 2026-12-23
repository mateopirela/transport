import { ratingsCopy } from '@transport/shared';
import { useCallback, useState } from 'react';

import { TripRatingRows } from '../../components/rating-list';
import {
  Button,
  Empty,
  Footnote,
  KpiGrid,
  KpiTile,
  LoadError,
  Screen,
  Skeleton,
} from '../../components/ui';
import { loadStaffRatings } from '../../lib/ratings-api';
import { supabase } from '../../lib/supabase';
import { useLoader } from '../../lib/use-loader';

const c = ratingsCopy.operator;

/** "Mis evaluaciones" (N7): the operator's own stars and comments, and nobody else's. */
export default function OperatorRatings() {
  const [pages, setPages] = useState(1);
  const load = useCallback(
    () => (supabase ? loadStaffRatings(supabase, pages) : new Promise<never>(() => undefined)),
    [pages],
  );
  const { state, reload } = useLoader(load);
  const own = state.status === 'ready' ? state.data.people[0]?.summary : null;
  return (
    <Screen title={c.title}>
      {state.status === 'loading' ? (
        <Skeleton />
      ) : state.status === 'error' ? (
        <LoadError onRetry={() => void reload()} />
      ) : state.data.latest.length === 0 ? (
        <Empty title={c.empty} />
      ) : (
        <>
          {own ? (
            <KpiGrid columns={1}>
              <KpiTile
                label={ratingsCopy.staff.rating}
                value={`★ ${ratingsCopy.average(own.average)}`}
                hint={ratingsCopy.count(own.count)}
              />
            </KpiGrid>
          ) : null}
          <Footnote>{c.description}</Footnote>
          <TripRatingRows ratings={state.data.latest} />
          {state.data.more ? (
            <Button
              label={ratingsCopy.staff.older}
              variant="secondary"
              onPress={() => setPages((n) => n + 1)}
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}
