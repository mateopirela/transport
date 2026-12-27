import { startTransition, useLayoutEffect, useRef, type FormEvent } from 'react';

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

/**
 * For a form sent with `submitWithoutReset` that starts over once its action
 * saves: the ref of the form, which goes back to its defaults after every
 * answer that `saved`, and only then. `state` is that answer (a new object
 * each time). A reset keeps the focus, which remounting the fields would lose.
 */
export function useResetAfterSave(state: object, saved: boolean) {
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (saved) form.current?.reset();
  }, [state, saved]);
  return form;
}
