import type { ReminderDto } from '../invoicing/invoice.model';

/**
 * État d'affichage d'une ligne d'échéancier de relance (F.06 phase 1).
 *
 * Depuis le circuit de recouvrement, une ligne « traitée » (`isSent`) ne veut plus forcément dire
 * qu'un courriel est parti : le serveur la marque aussi quand elle est devenue une proposition de
 * la file de relance, ou quand le palier a été dépassé. `handledBy` le dit :
 *
 * | handledBy          | état         | libellé                                       |
 * |--------------------|--------------|-----------------------------------------------|
 * | `PROPOSAL_CREATED` | `proposal`   | « Action proposée (file de relance) » + lien  |
 * | `STEP_PASSED`      | `stepPassed` | « Étape dépassée »                            |
 * | `SENT`             | `sent`       | « Envoyée » (ancien circuit)                  |
 * | `null`             | `suspended` / `pending` selon `isSuspended`                  |
 *
 * Un serveur plus ancien (sans `handledBy`) : une ligne `isSent` reste « Envoyée ».
 */
export type ReminderRowState = 'proposal' | 'stepPassed' | 'sent' | 'suspended' | 'pending';

export function reminderRowState(r: Pick<ReminderDto, 'isSent' | 'isSuspended' | 'handledBy'>): ReminderRowState {
  switch ((r.handledBy ?? '').toUpperCase()) {
    case 'PROPOSAL_CREATED': return 'proposal';
    case 'STEP_PASSED':      return 'stepPassed';
    case 'SENT':             return 'sent';
  }
  if (r.isSent) return 'sent';
  return r.isSuspended ? 'suspended' : 'pending';
}

/** Tri de la colonne statut : l'ordre du cycle d'une relance. */
export const REMINDER_STATE_RANK: Record<ReminderRowState, number> = {
  pending: 0, suspended: 1, proposal: 2, stepPassed: 3, sent: 4,
};

/** Une ligne encore « à venir » : ni traitée ni suspendue (l'échéancier est actif tant qu'il en reste). */
export function isReminderPending(r: Pick<ReminderDto, 'isSent' | 'isSuspended' | 'handledBy'>): boolean {
  return reminderRowState(r) === 'pending';
}

/** Une ligne réellement envoyée au client (ancien circuit) — pour « dernier envoi ». */
export function isReminderSent(r: Pick<ReminderDto, 'isSent' | 'isSuspended' | 'handledBy'>): boolean {
  return reminderRowState(r) === 'sent';
}

/**
 * Libellé, icône et pastille des deux états nés du circuit de recouvrement — classes littérales et
 * complètes (CSS du remote). « Envoyée », « Suspendue » et « En attente » gardent les libellés
 * existants de chaque écran.
 */
export const HANDLED_STATE_VIEW: Record<'proposal' | 'stepPassed', { labelKey: string; icon: string; chip: string }> = {
  proposal:   { labelKey: 'RECOUVREMENT.REMINDER_STATE.PROPOSAL',    icon: 'assignment_ind', chip: 'bg-info/10 text-info' },
  stepPassed: { labelKey: 'RECOUVREMENT.REMINDER_STATE.STEP_PASSED', icon: 'skip_next',      chip: 'bg-surface-container text-on-surface-variant' },
};

/**
 * Résumé de l'échéancier pour la carte d'identité (« Relances ») :
 *
 * - `active`    : il reste au moins une ligne à venir (ni traitée ni suspendue) ;
 * - `suspended` : sinon, au moins une ligne est réellement suspendue (`isSuspended`) ;
 * - `queue`     : sinon, les lignes non envoyées ont été prises en charge par la file de relance
 *                 (`PROPOSAL_CREATED` / `STEP_PASSED`) — ni actives ni suspendues ;
 * - `none`      : rien à venir (liste vide, ou tout a été envoyé par l'ancien circuit).
 *
 * F.06 phase 2 (WP2F.3) : un plan de paiement ACTIVE prime sur tout le reste (`plan`) — le serveur ne
 * propose plus aucune relance pour la facture tant que le plan est honoré, même si des lignes de
 * l'échéancier restent « à venir » (elles ne sont pas réécrites).
 */
export type RemindersSummary = 'plan' | 'active' | 'suspended' | 'queue' | 'none';

export function remindersSummary(
  rows: readonly Pick<ReminderDto, 'isSent' | 'isSuspended' | 'handledBy'>[],
  options: { planActive?: boolean } = {},
): RemindersSummary {
  if (options.planActive) return 'plan';
  const states = rows.map(reminderRowState);
  if (states.includes('pending'))   return 'active';
  if (states.includes('suspended')) return 'suspended';
  if (states.some(s => s === 'proposal' || s === 'stepPassed')) return 'queue';
  return 'none';
}

/** Clé i18n du résumé (« Actives », « Suspendues », « Gérées par la file de relance », …). */
export const REMINDERS_SUMMARY_KEY: Record<RemindersSummary, string> = {
  plan:      'RECOUVREMENT.PLAN.SUMMARY_SUSPENDED',
  active:    'PAYMENTS.DETAIL.REMINDERS.ACTIVE',
  suspended: 'PAYMENTS.DETAIL.REMINDERS.SUSPENDED',
  queue:     'RECOUVREMENT.REMINDER_STATE.SUMMARY_QUEUE',
  none:      'RECOUVREMENT.REMINDER_STATE.SUMMARY_NONE',
};
