import type { PlanOutput } from '../../src/types';
import { askClaude } from '../../src/runtime/claude';

/**
 * The client-facing summary. It is published in Novedades for every account,
 * so it describes the change and nothing else: no links, names or request text.
 */
export async function generateClientSummary(plan: PlanOutput): Promise<string> {
  const files = plan.files.map((file) => `- ${file.path} (${file.action}): ${file.description}`);
  const text = await askClaude(
    [
      'Escribe en español un resumen breve (uno o dos párrafos, máximo 120 palabras) de un cambio que se integró en la plataforma Transport, para usuarios no técnicos.',
      'Explica qué cambió y para qué les sirve. Sin jerga técnica, sin nombres de archivos, sin enlaces, sin nombres de personas y sin repetir la solicitud original.',
      'Escribe el resumen directamente, sin encabezados ni markdown.',
      '',
      `Enfoque: ${plan.approach}`,
      'Archivos:',
      ...files,
    ].join('\n'),
  );
  return text.trim();
}

/** Fallback when the model is unavailable. */
export function fallbackSummary(plan: PlanOutput): string {
  return `Se integró un cambio en la plataforma que toca ${String(plan.files.length)} parte(s) del sistema.`;
}
