// Spanish copy of the transversal notices of Logística (L13, ola L). Its own file
// so the blocks of the wave do not collide in logistics.ts.

export const logisticsNoticesCopy = {
  documentExpiringTitle: 'Documento por vencer',
  documentExpiringBody: (requirement: string, company: string | null, when: string) =>
    `${requirement}${company ? ` de ${company}` : ''} ${when}. Revisa su expediente en el Directorio.`,
} as const;
