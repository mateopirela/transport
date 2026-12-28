'use client';

import { loadsCopy } from '@transport/shared';
import { useEffect, useId, useState } from 'react';

import { Input } from '@/components/ui/input';
import {
  MIN_QUERY_LENGTH,
  autocompletePlaces,
  getPlace,
  isPermanentPlacesError,
  type PlaceSuggestion,
} from '@/lib/maps/amazon-places';
import { createPickGuard } from '@/lib/maps/pick-guard';
import { amazonLocationRegion } from '@/lib/maps/provider';
import type { PlaceValue } from '@/lib/loads/form';
import { placeFromAmazon } from '@/lib/loads/places';

const c = loadsCopy.form;
/** Wait this long after the last key before asking (each request is billed). */
const DEBOUNCE_MS = 250;

/**
 * The address search of the load form with Amazon Location Places v2
 * (AWS2): a combobox that suggests addresses in Mexico while the person
 * types and asks GetPlace for the one picked. Like Google's widget, typing
 * again discards the picked place, so what is saved always matches a
 * suggestion the person chose. `onFailure` turns the field into the preset
 * cities when the service does not answer (a wrong key, no quota, an outage).
 */
export function AmazonPlaceSearch({
  id,
  apiKey,
  invalid,
  onSelect,
  onFailure,
}: {
  id: string;
  apiKey: string;
  invalid: boolean;
  onSelect: (place: PlaceValue | null, problem: string | null) => void;
  onFailure: () => void;
}) {
  const listId = useId();
  const [query, setQuery] = useState('');
  // What is searched: only what the person types (a pick fills `query` with
  // the suggestion's title and must not search it again, each request is billed).
  const [search, setSearch] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [searching, setSearching] = useState(false);
  // Only the latest pick, while this search is on screen, may update the field
  // (details load asynchronously; see pick-guard.ts).
  const [guard] = useState(createPickGuard);
  const region = amazonLocationRegion();

  // Leaving the screen, or giving way to the presets, drops any pending pick.
  useEffect(() => () => guard.invalidate(), [guard]);

  useEffect(() => {
    const typed = search.trim();
    if (typed.length < MIN_QUERY_LENGTH) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      autocompletePlaces(typed, { key: apiKey, region, signal: controller.signal })
        .then((found) => {
          setSuggestions(found);
          setActive(-1);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          // Any failure to suggest (a refused key, a 5xx, no network) leaves the
          // person without a way to enter an address: use the presets, as
          // Google's widget does on `gmp-error`.
          setSuggestions([]);
          onFailure();
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, apiKey, region, onFailure]);

  async function pick(suggestion: PlaceSuggestion) {
    const request = guard.start();
    setQuery(suggestion.title);
    setOpen(false);
    setSuggestions([]);
    onSelect(null, null);
    try {
      const fields = await getPlace(suggestion.id, { key: apiKey, region });
      const place = placeFromAmazon(fields);
      if (guard.isCurrent(request)) onSelect(place, place ? null : c.placeIncomplete);
    } catch (error: unknown) {
      if (!guard.isCurrent(request)) return;
      onSelect(null, c.placeError);
      // A refused GetPlace (the key allows Autocomplete but not details) fails
      // every pick: use the presets. A transient error lets the person pick again.
      if (isPermanentPlacesError(error)) onFailure();
    }
  }

  // After a pick the field shows its title, not something to search.
  const showList = open && query === search && search.trim().length >= MIN_QUERY_LENGTH;
  return (
    <div className="relative">
      <Input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        placeholder={c.placeSearch}
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        value={query}
        maxLength={200}
        onChange={(event) => {
          // Typing again discards the picked place (and any details still loading).
          guard.invalidate();
          onSelect(null, null);
          setQuery(event.target.value);
          setSearch(event.target.value);
          setOpen(true);
          // The suggestions of the previous text must not be picked (Enter,
          // arrows) while the new search waits or loads.
          setSuggestions([]);
          setActive(-1);
          setSearching(event.target.value.trim().length >= MIN_QUERY_LENGTH);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (!showList || suggestions.length === 0) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive((index) => (index + step + suggestions.length) % suggestions.length);
          } else if (event.key === 'Enter' && active >= 0) {
            event.preventDefault();
            const suggestion = suggestions[active];
            if (suggestion) void pick(suggestion);
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label={c.placeSuggestions}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-auto border bg-cell"
        >
          {suggestions.length === 0 ? (
            <li className="px-3 py-2 text-footnote text-text-dim" aria-live="polite">
              {searching ? c.placeSearching : c.placeNoResults}
            </li>
          ) : (
            suggestions.map((suggestion, index) => (
              <li
                key={suggestion.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={`cursor-pointer px-3 py-2 text-subhead text-text ${
                  index === active ? 'bg-surface-high' : ''
                }`}
                // Before the input's blur closes the list.
                onMouseDown={(event) => {
                  event.preventDefault();
                  void pick(suggestion);
                }}
                onMouseEnter={() => setActive(index)}
              >
                {suggestion.title}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
