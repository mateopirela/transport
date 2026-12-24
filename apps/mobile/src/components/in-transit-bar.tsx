import { Pressable, StyleSheet, Text, View } from 'react-native';

export type InTransitAction = 'documents' | 'chat' | 'assistant' | 'finish';

export type InTransitBarLabels = {
  documents: string;
  chat: string;
  assistant: string;
  finish: string;
  /** Accessibility label for the whole bar. */
  barAccessibility: string;
};

export type InTransitBarProps = {
  /** The bar renders only while the trip is in transit. */
  inTransit: boolean;
  labels: InTransitBarLabels;
  onOpenDocuments: () => void;
  onOpenChat: () => void;
  onFinishTrip: () => void;
  /** When omitted (or `assistantEnabled` is false) the assistant shortcut is hidden. */
  onOpenAssistant?: () => void;
  assistantEnabled?: boolean;
  /** Currently selected shortcut, if the parent tracks one. */
  active?: InTransitAction | null;
  /** Unread coordinator messages, shown as a badge on the chat shortcut. */
  unreadChat?: number;
  /** Disables the finish shortcut while the finish RPC is running. */
  finishing?: boolean;
  testID?: string;
};

type BarItem = {
  key: InTransitAction;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  badge?: number;
  primary?: boolean;
};

export function InTransitBar({
  inTransit,
  labels,
  onOpenDocuments,
  onOpenChat,
  onOpenAssistant,
  onFinishTrip,
  assistantEnabled = true,
  active = null,
  unreadChat = 0,
  finishing = false,
  testID = 'in-transit-bar',
}: InTransitBarProps) {
  if (!inTransit) return null;

  const items: BarItem[] = [
    { key: 'documents', label: labels.documents, onPress: onOpenDocuments },
    { key: 'chat', label: labels.chat, onPress: onOpenChat, badge: unreadChat },
  ];

  if (assistantEnabled && onOpenAssistant) {
    items.push({ key: 'assistant', label: labels.assistant, onPress: onOpenAssistant });
  }

  items.push({
    key: 'finish',
    label: labels.finish,
    onPress: onFinishTrip,
    disabled: finishing,
    primary: true,
  });

  return (
    <View
      accessibilityLabel={labels.barAccessibility}
      style={styles.bar}
      testID={testID}
    >
      {items.map((item) => {
        const isActive = active === item.key;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{ disabled: !!item.disabled, selected: isActive }}
            disabled={item.disabled}
            onPress={item.onPress}
            style={({ pressed }) => [
              styles.item,
              item.primary ? styles.itemPrimary : null,
              isActive ? styles.itemActive : null,
              item.disabled ? styles.itemDisabled : null,
              pressed ? styles.itemPressed : null,
            ]}
            testID={`${testID}-${item.key}`}
          >
            <Text
              numberOfLines={2}
              style={[styles.label, item.primary ? styles.labelPrimary : null]}
            >
              {item.label}
            </Text>
            {item.badge && item.badge > 0 ? (
              <View style={styles.badge} testID={`${testID}-${item.key}-badge`}>
                <Text style={styles.badgeText}>{item.badge > 99 ? '99+' : String(item.badge)}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    padding: 8,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
  },
  item: {
    flexGrow: 1,
    flexBasis: '22%',
    minHeight: 56,
    minWidth: 72,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
  },
  itemPrimary: {
    backgroundColor: '#111827',
    borderColor: '#111827',
  },
  itemActive: {
    borderColor: '#2563EB',
    borderWidth: 2,
  },
  itemDisabled: {
    opacity: 0.5,
  },
  itemPressed: {
    opacity: 0.8,
  },
  label: {
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    color: '#111827',
  },
  labelPrimary: {
    color: '#FFFFFF',
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#DC2626',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});