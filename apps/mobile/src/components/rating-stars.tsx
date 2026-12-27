import { ratingsCopy, STAR_VALUES } from '@transport/shared';
import { Pressable, StyleSheet, View } from 'react-native';

import { iconSize, spacing, useTheme } from '../theme';
import { Icon } from './icons';

/** The stars of one rating: filled up to `value`, and said in words to a reader. */
export function Stars({ value }: { value: number }) {
  const { colors } = useTheme();
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={ratingsCopy.stars(value)}
      style={styles.stars}
    >
      {STAR_VALUES.map((star) => (
        <Icon
          key={star}
          name="star"
          filled={star <= value}
          size={iconSize.small}
          color={star <= value ? colors.text : colors.textDim}
        />
      ))}
    </View>
  );
}

/** Five radio buttons drawn as stars, 48 points each. */
export function StarPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: number;
  onChange: (stars: number) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={ratingsCopy.form.stars}
      style={styles.picker}
    >
      {STAR_VALUES.map((star) => (
        <Pressable
          key={star}
          testID={`star-${star}`}
          accessibilityRole="radio"
          accessibilityLabel={ratingsCopy.stars(star)}
          accessibilityState={{ checked: value === star, disabled }}
          disabled={disabled}
          onPress={() => onChange(star)}
          style={styles.star}
        >
          <Icon
            name="star"
            filled={star <= value}
            size={32}
            color={star <= value ? colors.text : colors.textDim}
          />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stars: { flexDirection: 'row', gap: spacing.xs / 2 },
  picker: { flexDirection: 'row', marginLeft: -spacing.sm },
  star: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
