// The line of the history of an employee (L3): what they did, in Spanish, from
// the whitelisted fields logistics_employee_activity returns. Pure, so Vitest
// covers it; the screen only lays it out.
import {
  loadStatusLabels,
  offerStatusLabels,
  tripStatusLabels,
  verificationStatusLabels,
} from './copy/catalogs';
import { logisticsOwnerCopy } from './copy/logistics-owner';
import { formatMoney } from './formatters';
import {
  activityCents,
  activitySubject,
  type LogisticsActivityEntry,
  type LogisticsActivitySubject,
} from './logistics-activity';

const c = logisticsOwnerCopy.activity;

const STATUS_LABELS: Partial<Record<LogisticsActivitySubject, Record<string, string>>> = {
  loads: loadStatusLabels,
  trips: tripStatusLabels,
  offers: offerStatusLabels,
  documents: verificationStatusLabels,
};

const REASON_KEYS = ['cancellation_reason', 'status_reason', 'rejection_reason'] as const;
const AMOUNT_KEYS = Object.keys(c.amountLabels) as (keyof typeof c.amountLabels)[];

function text(data: Record<string, unknown> | null, key: string): string | null {
  const value = data?.[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export interface ActivityLine {
  /** "Cambió el precio al cliente", "Canceló una carga"... */
  title: string;
  /** What changed, one short line each. */
  details: string[];
}

/** What a row of the history says. `nameOf` turns a person's id into their name (or null). */
export function describeActivity(
  entry: Pick<
    LogisticsActivityEntry,
    'action' | 'table_name' | 'category' | 'before_data' | 'after_data'
  >,
  nameOf: (userId: string) => string | null = () => null,
): ActivityLine {
  const subject = activitySubject(entry.table_name);
  const before = entry.before_data;
  const after = entry.after_data;
  const details: string[] = [];

  const cancelled =
    entry.category === 'cancellation' && (subject === 'loads' || subject === 'trips');
  const view = text(after, 'view');
  const title =
    subject === 'directory_views'
      ? view === 'list' || view === 'profile'
        ? c.directoryView[view]
        : c.directoryView.other
      : cancelled
        ? c.cancelled(subject)
        : `${c.actions[entry.action]} ${subject ? c.subjects[subject] : c.otherSubject}`;

  const labels = subject ? STATUS_LABELS[subject] : undefined;
  const statusAfter = text(after, 'status');
  const statusBefore = text(before, 'status');
  if (labels && statusAfter && !cancelled) {
    const to = labels[statusAfter] ?? statusAfter;
    const from = statusBefore ? (labels[statusBefore] ?? statusBefore) : null;
    details.push(c.status(from && from !== to ? c.changedTo(from, to) : to));
  }

  for (const key of REASON_KEYS) {
    const reason = text(after, key);
    if (reason) {
      details.push(c.reason(reason));
      break;
    }
  }

  for (const key of AMOUNT_KEYS) {
    const now = activityCents(after, key);
    if (now === null) continue;
    const was = activityCents(before, key);
    const value =
      was !== null && was !== now
        ? c.changedTo(formatMoney(was), formatMoney(now))
        : formatMoney(now);
    details.push(c.amount(c.amountLabels[key], value));
  }

  if (subject === 'load_responsibles') {
    const to = text(after, 'responsible_id');
    const from = text(before, 'responsible_id');
    const toName = to ? (nameOf(to) ?? logisticsOwnerCopy.responsible.none) : null;
    const fromName = from ? (nameOf(from) ?? logisticsOwnerCopy.responsible.none) : null;
    const label = logisticsOwnerCopy.responsible.label;
    if (toName)
      details.push(
        `${label}: ${fromName && fromName !== toName ? c.changedTo(fromName, toName) : toName}`,
      );
    else if (fromName)
      details.push(`${label}: ${c.changedTo(fromName, logisticsOwnerCopy.responsible.none)}`);
  }

  return { title, details };
}
