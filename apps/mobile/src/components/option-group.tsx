import { StyleSheet, View } from 'react-native';

import { spacing } from '../theme';
import { Cell, ErrorText, Footnote, Group, GroupLabel } from './ui';

/**
 * A labelled choice among a few exclusive options (the registration kind),
 * as the phone's own settings: a group of rows, each with an optional line
 * under its title, the chosen one with a check, and the hint of the choice
 * (or the error) under it.
 */
export function OptionGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  hint,
  error,
}: {
  label: string;
  options: readonly { value: T; label: string; subtitle?: string | undefined }[];
  value: T;
  onChange: (value: T) => void;
  hint?: string | undefined;
  error?: string | undefined;
}) {
  return (
    <View style={styles.choice}>
      <GroupLabel>{label}</GroupLabel>
      <View accessibilityRole="radiogroup" accessibilityLabel={label}>
        <Group>
          {options.map((option) => (
            <Cell
              key={option.value}
              role="radio"
              title={option.label}
              subtitle={option.subtitle}
              lines={2}
              checked={value === option.value}
              onPress={() => onChange(option.value)}
            />
          ))}
        </Group>
      </View>
      {error ? (
        <View style={styles.error}>
          <ErrorText>{error}</ErrorText>
        </View>
      ) : hint ? (
        <Footnote>{hint}</Footnote>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  /**
   * The label and the hint pull a little towards the rows (negative margins),
   * so they need the gap of the Screen: inside a plain View they went under them (X9).
   */
  choice: { gap: spacing.md },
  /** The error lines up with the Footnote it takes the place of. */
  error: { paddingHorizontal: spacing.md, marginTop: -spacing.xs },
});
