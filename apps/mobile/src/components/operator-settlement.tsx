import { StyleSheet, Text, View } from 'react-native';

import {
  operatorSettlementView,
  type OperatorSettlementData,
} from './operator-settlement-view';

export type {
  OperatorSettlementData,
  OperatorSettlementLine,
  OperatorSettlementStatus,
} from './operator-settlement-view';

export interface OperatorSettlementProps {
  settlement: OperatorSettlementData | null | undefined;
}

export function OperatorSettlement({ settlement }: OperatorSettlementProps) {
  const view = operatorSettlementView(settlement);
  // Nothing is shown until the company issues the settlement.
  if (!view) {
    return null;
  }

  const isPaid = view.isPaid;

  return (
    <View style={styles.card} testID="operator-settlement">
      <Text style={styles.title} accessibilityRole="header">
        {view.title}
      </Text>
      <Text style={styles.amount} testID="operator-settlement-amount">
        {view.amountText}
      </Text>
      <View
        style={[styles.badge, isPaid ? styles.badgePaid : styles.badgePending]}
        testID="operator-settlement-status"
      >
        <Text style={[styles.badgeText, isPaid ? styles.badgeTextPaid : styles.badgeTextPending]}>
          {view.statusLabel}
        </Text>
      </View>

      {view.lines.length > 0 ? (
        <View style={styles.lines} testID="operator-settlement-lines">
          {view.lines.map((line) => (
            <View key={line.key} style={styles.lineRow}>
              <Text style={styles.lineLabel}>{line.label}</Text>
              <Text style={styles.lineAmount}>{line.amountText}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    padding: 16,
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111827',
  },
  amount: {
    fontSize: 28,
    fontWeight: '700',
    color: '#111827',
  },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgePending: {
    backgroundColor: '#fef3c7',
  },
  badgePaid: {
    backgroundColor: '#dcfce7',
  },
  badgeText: {
    fontSize: 13,
    fontWeight: '600',
  },
  badgeTextPending: {
    color: '#92400e',
  },
  badgeTextPaid: {
    color: '#166534',
  },
  lines: {
    marginTop: 8,
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: '#f3f4f6',
    paddingTop: 8,
  },
  lineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  lineLabel: {
    flex: 1,
    fontSize: 14,
    color: '#374151',
  },
  lineAmount: {
    fontSize: 14,
    fontWeight: '500',
    color: '#111827',
  },
});
