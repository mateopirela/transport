// The optional business units of the company's fiscal data form (T2,
// D19-E1) <-> `businessUnitNamesField` (packages/shared). Pure. The form
// sends one `businessUnits` input per row; the generic `formEntries` keeps a
// single string per name, so the rows are read apart and refilled under
// indexed keys (`businessUnits.0`, …), the same keys the schema reports its
// errors on.

/** Name of every row's input. */
export const BUSINESS_UNITS_FIELD = 'businessUnits';

const indexed = (index: number) => `${BUSINESS_UNITS_FIELD}.${index}`;

/**
 * The rows as typed, in order and with the empty ones (so a schema error
 * points at the row it is about), or `undefined` when the form has no such
 * field or every row is empty: the key is then left out and the company keeps
 * its internal unit.
 */
export function businessUnitRows(formData: FormData): string[] | undefined {
  const rows = formData
    .getAll(BUSINESS_UNITS_FIELD)
    .filter((value): value is string => typeof value === 'string');
  return rows.some((row) => row.trim() !== '') ? rows : undefined;
}

/** The entries of a form with its business unit rows, as the registration schemas read them. */
export function withBusinessUnits<T extends Record<string, string>>(
  entries: T,
  formData: FormData,
): Omit<T, typeof BUSINESS_UNITS_FIELD> & { businessUnits?: string[] } {
  const { [BUSINESS_UNITS_FIELD]: _single, ...rest } = entries;
  const rows = businessUnitRows(formData);
  return rows ? { ...rest, businessUnits: rows } : rest;
}

/** The rows under indexed keys, to send back with the form's values. */
export function businessUnitRefill(rows: readonly string[] | undefined): Record<string, string> {
  return Object.fromEntries((rows ?? []).map((row, index) => [indexed(index), row]));
}

/** The rows a form state carries (businessUnitRefill), in order; one empty row when none. */
export function businessUnitInitialRows(values: Record<string, string> | undefined): string[] {
  const rows: string[] = [];
  for (let index = 0; values && Object.hasOwn(values, indexed(index)); index += 1) {
    rows.push(values[indexed(index)] ?? '');
  }
  return rows.length > 0 ? rows : [''];
}

/** The error of one row, if any. */
export function businessUnitRowError(
  fieldErrors: Record<string, string> | undefined,
  index: number,
): string | undefined {
  return fieldErrors?.[indexed(index)];
}
