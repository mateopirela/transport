import { authCopy, businessUnitNamesField } from '@transport/shared';
import { StyleSheet, View } from 'react-native';

import { spacing } from '../theme';
import { Button, ErrorText, FieldCell, Footnote, Group, SectionHeader } from './ui';

const copy = authCopy.businessUnits;

/**
 * What the shared schema says about the list as typed: the error of each row
 * (a repeated or too long name), by its position, and the one about the whole
 * list (too many). Empty rows are simply not sent, so they have none.
 */
export function businessUnitNameErrors(names: readonly string[]): {
  rows: Readonly<Record<number, string>>;
  list: string | null;
} {
  const parsed = businessUnitNamesField.safeParse([...names]);
  const rows: Record<number, string> = {};
  let list: string | null = null;
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const index = issue.path[0];
      if (typeof index === 'number') rows[index] ??= issue.message;
      else list ??= issue.message;
    }
  }
  return { rows, list };
}

/**
 * "Unidades de negocio (opcional)" of the company's fiscal data (T3, D19-E1),
 * as on the web: the Gerente or the hombre-camión may name the business
 * units of the company now, one field each, or leave it for Mi Empresa (the
 * company then keeps its internal unit, which no screen shows). `error` is
 * what the form's validation said about the list: the rows then show their
 * own errors, from the same shared schema.
 */
export function BusinessUnitNamesField({
  names,
  onChange,
  error,
}: {
  names: readonly string[];
  onChange: (names: string[]) => void;
  error?: string | undefined;
}) {
  const problems = error ? businessUnitNameErrors(names) : { rows: {}, list: null };
  const rowErrors: Readonly<Record<number, string>> = problems.rows;
  return (
    // One block of the form: it spaces its own parts as the screen spaces its sections.
    <View style={styles.field}>
      <SectionHeader title={copy.label} />
      {names.length > 0 ? (
        <Group>
          {names.map((name, index) => (
            // Rows have no identity but their place: the list is only ever edited in place.
            <View key={index}>
              <FieldCell
                label={copy.nameLabel(index + 1)}
                placeholder={copy.placeholder}
                value={name}
                onChangeText={(text) => onChange(names.map((n, i) => (i === index ? text : n)))}
                error={rowErrors[index]}
                autoCapitalize="words"
              />
              <View style={styles.remove}>
                <Button
                  label={copy.remove(index + 1)}
                  variant="plain"
                  size="small"
                  onPress={() => onChange(names.filter((_, i) => i !== index))}
                />
              </View>
            </View>
          ))}
        </Group>
      ) : null}
      {/* What is about the whole list (too many), or an error no row explains. */}
      {error && Object.keys(rowErrors).length === 0 ? (
        <ErrorText>{problems.list ?? error}</ErrorText>
      ) : null}
      <Button
        label={copy.add}
        variant="secondary"
        icon="add"
        onPress={() => onChange([...names, ''])}
      />
      <Footnote>{copy.hint}</Footnote>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.md },
  remove: {
    flexDirection: 'row',
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
  },
});
