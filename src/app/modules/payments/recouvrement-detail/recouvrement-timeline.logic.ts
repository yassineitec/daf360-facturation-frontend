import type { DunningEventHistoryDto, ReceivableSummaryDto } from '../recouvrement-approvals/recouvrement-case.model';

/**
 * Règles pures de la chronologie de relance et de la créance de la fiche recouvrement
 * (F.06, endpoints `…/dunning-events` et `…/receivable`), testées sans DOM.
 */

const KNOWN_STATUS  = new Set(['PROPOSED', 'DONE', 'SUPERSEDED', 'OVERRIDDEN']);
/** Actions affichables ; CLIENT_RESPONSE (phase 2) = réponse du client consignée. */
const KNOWN_ACTIONS = new Set(['EMAIL_SENT', 'CALL_LOGGED', 'MEETING_LOGGED', 'LETTER_SENT', 'OTHER', 'CLIENT_RESPONSE']);
/** Actions qui valent « relance menée » — une réponse du client n'en est pas une. */
const REMINDER_ACTIONS = new Set(['EMAIL_SENT', 'CALL_LOGGED', 'MEETING_LOGGED', 'LETTER_SENT', 'OTHER']);
const KNOWN_OUTCOME = new Set(['SENT', 'SUNK', 'DISABLED', 'FAILED', 'NOT_SENT_STUB', 'NO_RECIPIENT']);

/** Pastille du statut d'un événement : proposée (à traiter), traitée, remplacée. */
export function dunningStatusView(status: string | null | undefined): { key: string; chip: string; icon: string } {
  const s = (status ?? '').toUpperCase();
  switch (s) {
    case 'PROPOSED':   return { key: 'RECOUVREMENT.TIMELINE.STATUS.PROPOSED',   chip: 'bg-info/10 text-info',     icon: 'pending_actions' };
    case 'DONE':       return { key: 'RECOUVREMENT.TIMELINE.STATUS.DONE',       chip: 'bg-teal/10 text-teal',     icon: 'task_alt' };
    case 'SUPERSEDED': return { key: 'RECOUVREMENT.TIMELINE.STATUS.SUPERSEDED', chip: 'bg-surface-container text-on-surface-variant', icon: 'history' };
    // Phase 2 (WP2.3) : étape sautée sur approbation du Country Director (client sans réponse).
    case 'OVERRIDDEN': return { key: 'RECOUVREMENT.TIMELINE.STATUS.OVERRIDDEN', chip: 'bg-warning/10 text-warning', icon: 'skip_next' };
    default:           return { key: '', chip: 'bg-surface-container text-on-surface-variant', icon: 'help' };
  }
}

export function isKnownDunningStatus(status: string | null | undefined): boolean {
  return KNOWN_STATUS.has((status ?? '').toUpperCase());
}

/** Clé i18n de l'action menée, `null` si aucune ou inconnue (le code brut s'affiche alors). */
export function dunningActionKey(action: string | null | undefined): string | null {
  const a = (action ?? '').toUpperCase();
  return KNOWN_ACTIONS.has(a) ? `RECOUVREMENT.TIMELINE.ACTION.${a}` : null;
}

/** Clé i18n de l'issue d'envoi (SUNK = mode test), `null` si aucune ou inconnue. */
export function mailOutcomeKey(outcome: string | null | undefined): string | null {
  const o = (outcome ?? '').toUpperCase();
  return KNOWN_OUTCOME.has(o) ? `RECOUVREMENT.TIMELINE.OUTCOME.${o}` : null;
}

/** Libellé du palier dans la langue de l'écran, le code en dernier recours. */
export function eventStepLabel(e: Pick<DunningEventHistoryDto, 'stepCode' | 'stepLabelFr' | 'stepLabelEn'>, lang: string | null | undefined): string {
  const en = (lang ?? '').toLowerCase().startsWith('en');
  return (en ? e.stepLabelEn || e.stepLabelFr : e.stepLabelFr || e.stepLabelEn) || e.stepCode;
}

/** Le courriel envoyé est consultable (objet ou corps présents). */
export function hasMail(e: Pick<DunningEventHistoryDto, 'emailSubject' | 'emailBody'>): boolean {
  return !!(e.emailSubject?.trim() || e.emailBody?.trim());
}

/** Libellé de la tranche de la créance : celui du serveur dans la langue de l'écran. */
export function receivableAgingLabel(r: Pick<ReceivableSummaryDto, 'agingBucket' | 'agingLabelFr' | 'agingLabelEn'> | null | undefined,
                                     lang: string | null | undefined): string | null {
  if (!r?.agingBucket) return null;
  const en = (lang ?? '').toLowerCase().startsWith('en');
  return (en ? r.agingLabelEn || r.agingLabelFr : r.agingLabelFr || r.agingLabelEn) || r.agingBucket;
}

/** Issues d'envoi qui valent « envoyé » à l'affichage (SUNK = mode test, comme la chronologie). */
const DELIVERED_OUTCOMES = new Set(['SENT', 'SUNK']);

/**
 * Événement de la file réellement mené : traité (DONE), daté, avec une action de relance (une réponse
 * du client, CLIENT_RESPONSE, n'est pas une relance envoyée). Un courriel
 * dont l'envoi a échoué ou n'est pas parti (FAILED, DISABLED, NOT_SENT_STUB, NO_RECIPIENT) ne compte
 * pas ; une issue absente (événement antérieur à son suivi) compte.
 */
export function isActionedDunningEvent(
  e: Pick<DunningEventHistoryDto, 'status' | 'action' | 'actedAt' | 'mailOutcome'>,
): boolean {
  if ((e.status ?? '').toUpperCase() !== 'DONE' || !e.actedAt) return false;
  const action = (e.action ?? '').toUpperCase();
  if (!REMINDER_ACTIONS.has(action)) return false;
  if (action === 'EMAIL_SENT' && e.mailOutcome) return DELIVERED_OUTCOMES.has(e.mailOutcome.toUpperCase());
  return true;
}

function toTime(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? -Infinity : t;
}

/**
 * « Dernière relance envoyée » de la fiche : la plus récente entre la dernière relance envoyée par
 * l'ancien circuit (`payment_reminders`, déjà calculée par l'appelant) et le dernier événement de la
 * file de relance réellement mené ({@link isActionedDunningEvent}). `null` si aucune.
 */
export function latestReminderSentAt(
  legacySentAt: string | null | undefined,
  events: readonly Pick<DunningEventHistoryDto, 'status' | 'action' | 'actedAt' | 'mailOutcome'>[] | null | undefined,
): string | null {
  let best: string | null = legacySentAt || null;
  for (const e of events ?? []) {
    if (isActionedDunningEvent(e) && toTime(e.actedAt) > toTime(best)) best = e.actedAt;
  }
  return best;
}
