import type { PipelineRequest, PipelineStep } from '@transport/pipeline';
import { ExternalLink } from 'lucide-react';

import { Pill } from '@/components/ui/pill';
import { Panel } from '@/components/ui/panel';
import { Steps } from '@/components/ui/steps';
import { pipelineCopy, priorityTone } from '@/lib/pipeline/copy';
import { pipelineProgress } from '@/lib/pipeline/progress';

const c = pipelineCopy;

/** Format a date string to a short Spanish locale string. */
function shortDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('es-MX', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function RequestDetail({
  request,
  steps,
}: {
  request: PipelineRequest;
  steps: PipelineStep[];
}) {
  const progressSteps = pipelineProgress(request.status);

  return (
    <div className="space-y-8">
      <Pill tone={priorityTone(request.priority)}>{c.priority[request.priority]}</Pill>

      {/* Progress stepper */}
      <Panel title={c.steps}>
        <div className="px-5 py-4">
          <Steps label={c.steps} steps={progressSteps} orientation="horizontal" />
        </div>
      </Panel>

      {/* Description */}
      <Panel title={c.detail.description}>
        <p className="whitespace-pre-wrap px-5 py-4 text-body text-text">{request.description}</p>
      </Panel>

      {/* Client summary */}
      {request.client_summary && (
        <Panel title={c.detail.clientSummary}>
          <p className="whitespace-pre-wrap px-5 py-4 text-body text-text">
            {request.client_summary}
          </p>
        </Panel>
      )}

      {/* Plan */}
      {request.plan && (
        <Panel title={c.detail.plan}>
          <div className="space-y-4 px-5 py-4">
            <div>
              <p className="text-label text-text-dim">{c.detail.planApproach}</p>
              <p className="mt-1 text-body text-text">{request.plan.approach}</p>
            </div>
            <div>
              <p className="text-label text-text-dim">{c.detail.planComplexity}</p>
              <p className="mt-1 text-body text-text">{c.complexity[request.plan.complexity]}</p>
            </div>
            {request.plan.files.length > 0 && (
              <div>
                <p className="text-label text-text-dim">{c.detail.planFiles}</p>
                <ul className="mt-2 space-y-1">
                  {request.plan.files.map((f, i) => (
                    <li key={i} className="text-subhead text-text">
                      <code className="rounded bg-surface-high px-1.5 py-0.5 font-mono text-footnote">
                        {f.path}
                      </code>
                      <span className="ml-2 text-footnote text-text-dim">
                        {c.fileAction[f.action]} &mdash; {f.description}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {request.plan.risks.length > 0 && (
              <div>
                <p className="text-label text-text-dim">{c.detail.planRisks}</p>
                <ul className="mt-1 list-inside list-disc space-y-1">
                  {request.plan.risks.map((risk, i) => (
                    <li key={i} className="text-subhead text-text">
                      {risk}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Panel>
      )}

      {/* PR link */}
      {request.pr_url && (
        <Panel title={c.detail.prLink}>
          <div className="px-5 py-4">
            <a
              href={request.pr_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-sm text-subhead font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
            >
              {c.detail.openPr}
              <ExternalLink aria-hidden className="size-4" />
            </a>
          </div>
        </Panel>
      )}

      {/* Preview URL */}
      {request.preview_url && (
        <Panel title={c.detail.previewUrl}>
          <div className="px-5 py-4">
            <a
              href={request.preview_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-sm text-subhead font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
            >
              {c.detail.openPreview}
              <ExternalLink aria-hidden className="size-4" />
            </a>
          </div>
        </Panel>
      )}

      {/* Error */}
      {request.error_message && (
        <Panel title={c.detail.error}>
          <p className="whitespace-pre-wrap px-5 py-4 text-body text-red-text">
            {request.error_message}
          </p>
        </Panel>
      )}

      {/* Timeline */}
      {steps.length > 0 && (
        <Panel title={c.detail.timeline}>
          <div className="px-5 py-4">
            <Steps
              label={c.detail.timeline}
              steps={steps.map((s) => ({
                label: s.action,
                description: s.detail ?? undefined,
                meta: shortDateTime(s.created_at),
                state: 'done' as const,
              }))}
            />
          </div>
        </Panel>
      )}
    </div>
  );
}
