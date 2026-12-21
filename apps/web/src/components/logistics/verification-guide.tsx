import { logisticsVerificationCopy } from '@transport/shared';
import { ExternalLink } from 'lucide-react';

import { Disclosure } from '@/components/ui/disclosure';
import { textLink } from '@/components/page-section';

const g = logisticsVerificationCopy.guide;

function Bullets({ items }: { items: readonly string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-subhead text-text">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * The guide of the reviewer (L9, request of JP of 2026-12-10): what to look at
 * in an INE and in a Constancia de Situación Fiscal, with the official sources
 * (INE and SAT). Folded, so it does not push the queue down.
 */
export function VerificationGuide() {
  return (
    <Disclosure summary={g.title}>
      <div className="space-y-5">
        <p className="text-subhead text-text-dim">{g.summary}</p>
        <p className="text-subhead text-text">{g.intro}</p>
        <div className="space-y-2">
          <h3 className="text-headline text-text">{g.ineTitle}</h3>
          <Bullets items={g.ine} />
        </div>
        <div className="space-y-2">
          <h3 className="text-headline text-text">{g.csfTitle}</h3>
          <Bullets items={g.csf} />
        </div>
        <p className="text-subhead text-text-dim">{g.limits}</p>
        <div className="space-y-2">
          <h3 className="text-headline text-text">{g.sourcesTitle}</h3>
          <ul className="space-y-1.5">
            {g.sources.map((source) => (
              <li key={source.url}>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1 text-subhead ${textLink}`}
                >
                  {source.label}
                  <ExternalLink aria-hidden className="size-3.5" />
                  <span className="sr-only">{g.external}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Disclosure>
  );
}
