import { parseThreshold } from './recouvrement-settings.logic';

/**
 * Règles pures des paramètres d'escalade d'une entité (F.06 phase 2, WP2F.5 — V195), alignées sur
 * `RecouvrementSettingsService.validateEscalation` côté serveur, qui reste juge (son message
 * s'affiche s'il refuse) :
 *
 * - seuils de palier en EUR : 0 ≤ seuil C ≤ seuil A ;
 * - décalages A / B / C : entiers, |décalage| ≤ 120 jours ; décalage de base minimal du palier A ≥ 0 ;
 * - jours ouvrés sans réponse avant un saut d'étape : 1 à 365 ;
 * - délai de grâce des plans de paiement : 0 à 365 jours ;
 * - week-end : noms anglais MONDAY … SUNDAY, au moins un jour ouvré.
 *
 * Les facteurs MCR, la période d'observation et le seuil de dérive arriveront avec FB2 (backend B3) :
 * aucun champ ici tant que le serveur ne les expose pas.
 */

export const WEEK_DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
export type WeekDay = typeof WEEK_DAYS[number];

export const MAX_DELTA_DAYS = 120;
export const MIN_OVERRIDE_DAYS = 1;
export const MAX_OVERRIDE_DAYS = 365;
export const MAX_GRACE_DAYS = 365;

/** `GET/PUT /recouvrement/settings/{paysId}/escalation` (EscalationSettingsDto). */
export interface EscalationSettingsDto {
  paysId:                          number;
  isoCode:                         string | null;
  tierAThresholdEur:               number;
  tierCThresholdEur:               number;
  tierADeltaDays:                  number;
  tierAMinOffsetDays:              number;
  tierBDeltaDays:                  number;
  tierCDeltaDays:                  number;
  /** Jours non ouvrés, noms `DayOfWeek` anglais, lundi → dimanche. */
  weekendDays:                     string[];
  overrideUnresponsiveWorkingDays: number;
  paymentPlanGraceDays:            number;
  /** Vrai quand l'entité n'a pas de ligne : valeurs par défaut. */
  defaults:                        boolean;
  updatedAt:                       string | null;
  updatedBy:                       number | null;
}

/** `PUT …/escalation` — remplacement complet, tous les champs obligatoires. */
export interface UpdateEscalationSettingsRequest {
  tierAThresholdEur:               number;
  tierCThresholdEur:               number;
  tierADeltaDays:                  number;
  tierAMinOffsetDays:              number;
  tierBDeltaDays:                  number;
  tierCDeltaDays:                  number;
  weekendDays:                     string[];
  overrideUnresponsiveWorkingDays: number;
  paymentPlanGraceDays:            number;
}

/** Le formulaire tel que saisi (texte ou nombre), validé à la volée. */
export interface EscalationForm {
  tierAThresholdEur:               string | number | null;
  tierCThresholdEur:               string | number | null;
  tierADeltaDays:                  string | number | null;
  tierAMinOffsetDays:              string | number | null;
  tierBDeltaDays:                  string | number | null;
  tierCDeltaDays:                  string | number | null;
  weekendDays:                     string[];
  overrideUnresponsiveWorkingDays: string | number | null;
  paymentPlanGraceDays:            string | number | null;
}

export type EscalationField = keyof EscalationForm;

/** Le formulaire pré-rempli avec les paramètres de l'entité. */
export function escalationFormOf(d: EscalationSettingsDto): EscalationForm {
  return {
    tierAThresholdEur: d.tierAThresholdEur,
    tierCThresholdEur: d.tierCThresholdEur,
    tierADeltaDays: d.tierADeltaDays,
    tierAMinOffsetDays: d.tierAMinOffsetDays,
    tierBDeltaDays: d.tierBDeltaDays,
    tierCDeltaDays: d.tierCDeltaDays,
    weekendDays: sortWeekDays(d.weekendDays ?? []),
    overrideUnresponsiveWorkingDays: d.overrideUnresponsiveWorkingDays,
    paymentPlanGraceDays: d.paymentPlanGraceDays,
  };
}

/** Un entier signé saisi (« -7 », « 15 »), `null` si vide ou non entier. */
export function parseInteger(v: unknown): number | null {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(/\s/g, ''));
  return Number.isInteger(n) ? n : null;
}

/** Jours triés lundi → dimanche, sans doublon ni nom inconnu (casse libre). */
export function sortWeekDays(days: readonly string[]): string[] {
  const set = new Set(days.map(d => (d ?? '').trim().toUpperCase()));
  return WEEK_DAYS.filter(d => set.has(d));
}

/** Coche / décoche un jour de week-end. */
export function toggleWeekDay(days: readonly string[], day: string): string[] {
  const d = day.toUpperCase();
  return sortWeekDays(days.map(x => x.toUpperCase()).includes(d) ? days.filter(x => x.toUpperCase() !== d) : [...days, d]);
}

export interface EscalationCheck {
  /** Clé i18n de la première erreur, `null` si le formulaire peut partir. */
  errorKey: string | null;
  /** Champ fautif. */
  field:    EscalationField | null;
  /** La requête, seulement quand tout est valable. */
  request:  UpdateEscalationSettingsRequest | null;
}

const KO = (errorKey: string, field: EscalationField): EscalationCheck => ({ errorKey, field, request: null });

/** Mêmes règles que le serveur, dans l'ordre des champs du formulaire. */
export function checkEscalation(f: EscalationForm): EscalationCheck {
  const thrA = parseThreshold(f.tierAThresholdEur);
  if (thrA == null) return KO('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.THRESHOLD', 'tierAThresholdEur');
  const thrC = parseThreshold(f.tierCThresholdEur);
  if (thrC == null) return KO('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.THRESHOLD', 'tierCThresholdEur');
  if (thrA < thrC) return KO('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.THRESHOLD_ORDER', 'tierCThresholdEur');

  const deltas: [EscalationField, number | null][] = [
    ['tierADeltaDays', parseInteger(f.tierADeltaDays)],
    ['tierBDeltaDays', parseInteger(f.tierBDeltaDays)],
    ['tierCDeltaDays', parseInteger(f.tierCDeltaDays)],
  ];
  for (const [field, v] of deltas) {
    if (v == null || Math.abs(v) > MAX_DELTA_DAYS) return KO('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.DELTA', field);
  }
  const minOffset = parseInteger(f.tierAMinOffsetDays);
  if (minOffset == null || minOffset < 0) return KO('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.MIN_OFFSET', 'tierAMinOffsetDays');

  const raw = f.weekendDays ?? [];
  const weekend = sortWeekDays(raw);
  if (weekend.length !== new Set(raw.map(d => d.toUpperCase())).size || weekend.length >= WEEK_DAYS.length) {
    return KO('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.WEEKEND', 'weekendDays');
  }

  const override = parseInteger(f.overrideUnresponsiveWorkingDays);
  if (override == null || override < MIN_OVERRIDE_DAYS || override > MAX_OVERRIDE_DAYS) {
    return KO('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.OVERRIDE_DAYS', 'overrideUnresponsiveWorkingDays');
  }
  const grace = parseInteger(f.paymentPlanGraceDays);
  if (grace == null || grace < 0 || grace > MAX_GRACE_DAYS) {
    return KO('ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.GRACE_DAYS', 'paymentPlanGraceDays');
  }

  return {
    errorKey: null, field: null,
    request: {
      tierAThresholdEur: thrA, tierCThresholdEur: thrC,
      tierADeltaDays: deltas[0][1] as number, tierAMinOffsetDays: minOffset,
      tierBDeltaDays: deltas[1][1] as number, tierCDeltaDays: deltas[2][1] as number,
      weekendDays: weekend, overrideUnresponsiveWorkingDays: override, paymentPlanGraceDays: grace,
    },
  };
}
