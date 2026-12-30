import type { DunningActionResult, DunningEventDetail, DunningQueueRow } from './recouvrement-dunning.model';

/**
 * Règles pures de la file de relance (F.06 WP1F.1), séparées du composant pour être testées
 * sans DOM.
 */

/** Issues d'envoi où le courriel est réellement traité (parti, ou enregistré par le puits SINK). */
const DONE_OUTCOMES = new Set(['SUNK', 'SENT']);

/**
 * Ce que l'écran fait d'un résultat d'envoi :
 * - `done`  : SENT / SUNK — toast de succès, la ligne quitte la file ;
 * - `kept`  : DISABLED / FAILED / NOT_SENT_STUB / NO_RECIPIENT / inconnu — toast d'avertissement
 *             avec le message de l'API, la ligne RESTE (le serveur l'a remise PROPOSED).
 */
export function sendOutcomeKind(result: Pick<DunningActionResult, 'mailOutcome'> | null | undefined): 'done' | 'kept' {
  const outcome = (result?.mailOutcome ?? '').toUpperCase();
  return DONE_OUTCOMES.has(outcome) ? 'done' : 'kept';
}

/** Clé i18n du bandeau de mode de courriel ; `null` en LIVE (rien à signaler). */
export function mailModeBannerKey(mailMode: string | null | undefined): string | null {
  switch ((mailMode ?? '').toUpperCase()) {
    case 'LIVE':     return null;
    case 'SINK':     return 'RECOUVREMENT.QUEUE.MAIL_MODE.SINK';
    case 'DISABLED': return 'RECOUVREMENT.QUEUE.MAIL_MODE.DISABLED';
    // Mode inconnu ou absent : on ne promet pas qu'un courriel partira.
    default:         return 'RECOUVREMENT.QUEUE.MAIL_MODE.UNKNOWN';
  }
}

/** Le palier a un brouillon client et le serveur suggère l'envoi : le bouton « Envoyer » existe. */
export function canSend(detail: Pick<DunningEventDetail, 'suggestedAction' | 'clientDraftAvailable'> | null | undefined): boolean {
  return !!detail && detail.suggestedAction === 'SEND_EMAIL' && detail.clientDraftAvailable;
}

/** Palier contentieux (J+120) : pas d'envoi, on renvoie vers la demande de contentieux. */
export function isContentiousStep(detail: Pick<DunningEventDetail, 'suggestedAction'> | null | undefined): boolean {
  return detail?.suggestedAction === 'REQUEST_CONTENTIOUS';
}

/** Libellé du palier dans la langue de l'écran, le code en dernier recours. */
export function stepLabel(row: Pick<DunningQueueRow, 'stepCode' | 'stepLabelFr' | 'stepLabelEn'>, lang: string | null | undefined): string {
  const en = (lang ?? '').toLowerCase().startsWith('en');
  return (en ? row.stepLabelEn || row.stepLabelFr : row.stepLabelFr || row.stepLabelEn) || row.stepCode;
}

/** Libellés de palier connus par code (tirés des événements ou des règles que l'écran a déjà lus). */
export type StepLabels = Record<string, Pick<DunningQueueRow, 'stepLabelFr' | 'stepLabelEn'>>;

/** Les libellés portés par des lignes / événements, indexés par code (le premier vu l'emporte). */
export function stepLabelsFrom(rows: readonly Pick<DunningQueueRow, 'stepCode' | 'stepLabelFr' | 'stepLabelEn'>[]): StepLabels {
  const out: StepLabels = {};
  for (const r of rows) {
    if (r.stepCode && !out[r.stepCode] && (r.stepLabelFr || r.stepLabelEn)) {
      out[r.stepCode] = { stepLabelFr: r.stepLabelFr, stepLabelEn: r.stepLabelEn };
    }
  }
  return out;
}

/**
 * Libellé d'un code de palier seul (plan de paiement, demande de saut d'étape) : le libellé connu
 * dans la langue de l'écran, sinon le code rendu lisible (`LETTRE_FORMELLE` → « Lettre formelle »).
 */
export function stepCodeLabel(code: string | null | undefined, labels: StepLabels, lang: string | null | undefined): string {
  const c = (code ?? '').trim();
  if (!c) return '—';
  const known = labels[c];
  if (known && (known.stepLabelFr || known.stepLabelEn)) {
    return stepLabel({ stepCode: c, stepLabelFr: known.stepLabelFr, stepLabelEn: known.stepLabelEn }, lang);
  }
  const words = c.replace(/_+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Libellé d'un code de tranche, comme `AgingBuckets.label` côté serveur :
 * `NOT_DUE` → « Non échue » ; `1-30` → « 1 à 30 j » ; `361+` → « Plus de 360 j ».
 */
export function agingBucketLabel(code: string | null | undefined, lang: string | null | undefined): string {
  if (!code) return '—';
  const en = (lang ?? '').toLowerCase().startsWith('en');
  if (code === 'NOT_DUE') return en ? 'Not due' : 'Non échue';
  const range = /^(\d{1,5})-(\d{1,5})$/.exec(code);
  if (range) return en ? `${range[1]}–${range[2]} d` : `${range[1]} à ${range[2]} j`;
  const open = /^(\d{1,5})\+$/.exec(code);
  if (open) {
    const last = Number(open[1]) - 1;
    return en ? `Over ${last} d` : `Plus de ${last} j`;
  }
  return code;
}

/** Ordre des tranches : non échue, puis par premier jour de retard ; codes inconnus en fin. */
export function agingBucketRank(code: string): number {
  if (code === 'NOT_DUE') return -1;
  const m = /^(\d{1,5})[-+]/.exec(code);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/**
 * Ordre des paliers d'après leur code (`J_MINUS_7`, `J_PLUS_30`, `CONTENTIEUX`) : avant
 * l'échéance, puis par jour de retard, le contentieux en dernier, les codes inconnus après.
 */
export function stepRank(code: string): number {
  const c = (code ?? '').toUpperCase();
  const signed = /(MINUS|PLUS)_(\d+)/.exec(c);
  if (signed) return (signed[1] === 'MINUS' ? -1 : 1) * Number(signed[2]);
  if (c === 'CONTENTIEUX') return 100_000;
  const m = /([+-]?\d+)/.exec(c);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/** Une ligne retirée de la file locale après un envoi ou un journal réussi. */
export function withoutEvent<T extends { id: number }>(rows: readonly T[], eventId: number): T[] {
  return rows.filter(r => r.id !== eventId);
}

/** Compteurs après le retrait d'un événement du palier `stepCode` (jamais sous zéro). */
export function decrementCount(counts: Record<string, number>, stepCode: string): Record<string, number> {
  const next = { ...counts };
  if (next[stepCode] != null) next[stepCode] = Math.max(0, next[stepCode] - 1);
  return next;
}
