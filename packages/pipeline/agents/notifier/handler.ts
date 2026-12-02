import type { AgentResponse, PlanOutput } from '../../src/types';
import { getRequest, updateRequest, type PipelineDb } from '../../src/runtime/db';
import { log } from '../../src/runtime/log';
import { sendNotificationEmail } from './email';
import { fallbackSummary, generateClientSummary } from './summary';

export interface NotifierInput {
  requestId: string;
  plan: PlanOutput;
}

export interface NotifierOutput {
  notified: boolean;
  previewUrl: string | null;
  summary: string;
}

/**
 * Write the client summary and email the person who asked. A failed email
 * does not fail the step: the summary is saved and the request page shows it.
 */
export async function notifyClient(
  input: NotifierInput,
  db: PipelineDb,
): Promise<AgentResponse<NotifierOutput>> {
  try {
    const summary = await generateClientSummary(input.plan).catch((error: unknown) => {
      console.warn(
        '[notifier] Summary failed, using fallback:',
        error instanceof Error ? error.message : error,
      );
      return fallbackSummary(input.plan);
    });
    await updateRequest(db, input.requestId, { client_summary: summary });

    const request = await getRequest(db, input.requestId);
    const { data, error } = await db.auth.admin.getUserById(request.submitted_by);
    const email = error ? null : data.user.email;
    let notified = false;
    if (email) {
      const appUrl = process.env['APP_URL'];
      const result = await sendNotificationEmail({
        to: email,
        summary,
        requestUrl: appUrl ? `${appUrl.replace(/\/$/, '')}/solicitudes/${input.requestId}` : null,
      });
      notified = result.sent;
      if (!result.sent) console.warn(`[notifier] Email not sent: ${result.error ?? ''}`);
    } else {
      console.warn(`[notifier] No email for the submitter of ${input.requestId}`);
    }
    log(
      `[notifier] Request ${input.requestId}: summary saved, email ${notified ? 'sent' : 'not sent'}`,
    );
    return { success: true, data: { notified, previewUrl: request.preview_url, summary } };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
