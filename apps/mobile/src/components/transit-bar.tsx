import { internalChatCopy, transitBarCopy as copy, type TripStatus } from '@transport/shared';
import type { Ref } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { finishPending, showsTransitBar, type FinishPending } from '../lib/transit-bar';
import type { OperatorTripDocument } from '../lib/trip-api';
import { font, iconSize, lookOf, opacity, shape, spacing, useTheme, type Look } from '../theme';
import { Icon, type IconName } from './icons';
import { OperatorDocumentsSection } from './operator-documents-section';
import { Sheet, type SheetHandle } from './sheet';
import { useKeyboardShown } from './tab-bar';
import { Button, Cell, Group, useTabBarClearance } from './ui';

/** How far the labels follow the phone's text size: past it a word no longer fits a third of 360 px. */
const LABEL_MAX_FONT_SCALE = 1.4;

/** One entry of the bar: its icon over its label, 48 high at least. */
function Entry({
  icon,
  label,
  accessibilityLabel,
  accessibilityHint,
  badge,
  primary = false,
  loading = false,
  disabled = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  accessibilityLabel?: string | undefined;
  accessibilityHint?: string | undefined;
  badge?: string | undefined;
  primary?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { theme, colors } = useTheme();
  const styles = STYLES[theme];
  const ink = disabled ? colors.textDim : primary ? colors.accentInk : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, busy: loading }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.entry,
        primary ? (disabled ? styles.primaryOff : styles.primary) : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <View>
        {loading ? (
          <ActivityIndicator color={ink} />
        ) : (
          <Icon name={icon} size={iconSize.cell} color={ink} />
        )}
        {badge ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText} maxFontSizeMultiplier={1}>
              {badge}
            </Text>
          </View>
        ) : null}
      </View>
      <Text
        style={[styles.label, { color: ink }]}
        numberOfLines={2}
        maxFontSizeMultiplier={LABEL_MAX_FONT_SCALE}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The operator's bar in transit (Y3): "Documentos", "Chat" and "Finalizar
 * viaje", fixed at the bottom of the trip, right above the tabs, only while
 * the load is on the road (lib/transit-bar.ts); nothing in the other statuses.
 * It opens what the trip already had. "Finalizar viaje" is the step "Terminar
 * descarga": while unloading it is the screen's one primary (the block "Tu
 * siguiente paso" leaves its button to it); before, or with photos missing,
 * `onPending` says what is left, never nothing. Without `chat` (the
 * hombre-camión has no coordinator, D13-E1) it has two entries.
 */
export function TransitBar({
  status,
  missingPhotos,
  chat,
  finishing,
  busy,
  onDocuments,
  onFinish,
  onPending,
  onHeight,
}: {
  status: TripStatus;
  /** Photos of the delivery still missing to reach the minimum. */
  missingPhotos: number;
  chat: { unread: number; onOpen: () => void } | null;
  /** The last step is being saved. */
  finishing: boolean;
  /** Something else of the trip is being saved: finishing waits. */
  busy: boolean;
  onDocuments: () => void;
  onFinish: () => void;
  onPending: (pending: FinishPending) => void;
  onHeight: (height: number) => void;
}) {
  const styles = STYLES[useTheme().theme];
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const keyboard = useKeyboardShown();
  if (!showsTransitBar(status)) return null;
  // As the tab bar under it: Android would lay it over the keyboard.
  if (keyboard && Platform.OS === 'android') return null;
  const pending = finishPending(status, missingPhotos);
  return (
    <View
      testID="transit-bar"
      accessibilityRole="toolbar"
      accessibilityLabel={copy.label}
      style={[styles.bar, { paddingBottom: (clearance || insets.bottom) + spacing.xs }]}
      onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
    >
      <Entry icon="documents" label={copy.documents} onPress={onDocuments} />
      {chat ? (
        <Entry
          icon="chat"
          label={copy.chat}
          accessibilityLabel={copy.chatLabel(chat.unread)}
          badge={chat.unread > 0 ? internalChatCopy.unreadBadge(chat.unread) : undefined}
          onPress={chat.onOpen}
        />
      ) : null}
      <Entry
        icon="checkCircle"
        label={copy.finish}
        accessibilityHint={pending ? copy.pendingHint : undefined}
        primary={status === 'unloading'}
        loading={finishing}
        disabled={busy || finishing}
        onPress={() => (pending ? onPending(pending) : onFinish())}
      />
    </View>
  );
}

/**
 * "Documentos" of the bar: the papers of the trip (D22) and, for an operator
 * of a company, the way to their own (INE, license). The section of the trip
 * moves here while the bar shows.
 */
export function TransitDocumentsSheet({
  ref,
  documents,
  own,
  onClose,
}: {
  ref: Ref<SheetHandle>;
  documents: readonly OperatorTripDocument[] | undefined;
  own: { label: string; onOpen: () => void } | null;
  onClose: () => void;
}) {
  return (
    <Sheet ref={ref} title={copy.documents}>
      <OperatorDocumentsSection documents={documents} />
      {own ? (
        <Group>
          <Cell icon="person" role="link" title={own.label} onPress={own.onOpen} />
        </Group>
      ) : null}
      <Button label={copy.close} variant="plain" onPress={onClose} />
    </Sheet>
  );
}

function makeStyles({ colors, type }: Look) {
  return StyleSheet.create({
    bar: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: 'row',
      gap: spacing.sm,
      paddingTop: spacing.xs,
      paddingHorizontal: spacing.sm,
      backgroundColor: colors.cell,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.separator,
    },
    entry: {
      flex: 1,
      minHeight: shape.buttonHeight,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
      paddingVertical: spacing.xs / 2,
      borderRadius: shape.button,
    },
    primary: { backgroundColor: colors.accent },
    primaryOff: { backgroundColor: colors.surfaceHigh },
    pressed: { opacity: opacity.pressed },
    label: { ...type.caption, fontFamily: font[600], textAlign: 'center' },
    badge: {
      position: 'absolute',
      top: -spacing.xs,
      left: iconSize.cell - spacing.sm,
      minWidth: iconSize.small + 1,
      height: iconSize.small + 1,
      borderRadius: shape.pill,
      paddingHorizontal: spacing.xs,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.accent,
    },
    badgeText: {
      ...type.caption,
      ...type.num,
      fontFamily: font[700],
      lineHeight: iconSize.small,
      color: colors.accentInk,
    },
  });
}

const STYLES = { light: makeStyles(lookOf('light')), dark: makeStyles(lookOf('dark')) };
