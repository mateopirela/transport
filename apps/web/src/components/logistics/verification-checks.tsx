import {
  logisticsVerificationCopy,
  worstCheck,
  type CheckResult,
  type VerificationCheck,
} from '@transport/shared';

import { Pill, type PillTone } from '@/components/ui/pill';

const TONE: Record<CheckResult, PillTone> = { pass: 'done', fail: 'problem', unknown: 'pending' };

/**
 * The automatic signals of an item of the queue: one pill per check, each with
 * its words (never the colour alone), and the worst one first in the line read
 * by a screen reader. They only order the queue (L-D5); what approves a
 * constancia is decided in Postgres (M-D3).
 */
export function VerificationChecks({ checks }: { checks: readonly VerificationCheck[] }) {
  const c = logisticsVerificationCopy.checks;
  const worst = worstCheck(checks);
  return (
    <div className="space-y-1.5">
      <p className="sr-only">{c.summary[worst]}</p>
      <ul className="flex flex-wrap gap-1.5">
        {checks.map((check) => (
          <li key={check.code}>
            <Pill tone={TONE[check.result]} title={c.explain[check.code]}>
              {c.line(c.names[check.code], c.results[check.result])}
            </Pill>
          </li>
        ))}
      </ul>
    </div>
  );
}
