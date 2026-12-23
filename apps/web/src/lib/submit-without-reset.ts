import { startTransition, type FormEvent } from 'react';

/**
 * Sends the form without the reset React does after a form action: the reset
 * puts the checkboxes back to what they were on load, controlled or not, so
 * the next save would send the old set, and empties what was typed when the
 * server answers with an error.
 */
export function submitWithoutReset(action: (data: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  };
}
