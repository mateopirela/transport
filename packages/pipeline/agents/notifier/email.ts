export interface EmailInput {
  to: string;
  summary: string;
  requestUrl: string | null;
}

export interface EmailResult {
  sent: boolean;
  error?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** The "your request is done" email, sent through Resend. Missing config means no email. */
export async function sendNotificationEmail(input: EmailInput): Promise<EmailResult> {
  const apiKey = process.env['RESEND_API_KEY'];
  const from = process.env['RESEND_FROM'];
  if (!apiKey || !from)
    return { sent: false, error: 'RESEND_API_KEY and RESEND_FROM are required' };

  const link = input.requestUrl
    ? `<p><a href="${escapeHtml(input.requestUrl)}">Ver tu solicitud</a></p>`
    : '';
  const html = `<!DOCTYPE html><html lang="es"><body style="font-family: sans-serif; color: #18181b;">
<p>Tu solicitud de cambio quedó lista y está en revisión final.</p>
<p style="line-height: 1.6;">${escapeHtml(input.summary)}</p>
${link}
</body></html>`;

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: 'Tu solicitud de cambio quedó lista',
        html,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      return {
        sent: false,
        error: `Resend API error (${String(response.status)}): ${(await response.text()).slice(0, 300)}`,
      };
    }
    return { sent: true };
  } catch (error) {
    return { sent: false, error: error instanceof Error ? error.message : String(error) };
  }
}
