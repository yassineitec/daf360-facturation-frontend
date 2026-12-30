import type { McrSettingsDto, McrWipSource, UpdateMcrSettingsRequest } from '../../payments/recouvrement-mcr/mcr.model';
import { normalizeWipSource } from '../../payments/recouvrement-mcr/mcr-wip.logic';
import { parseInteger } from './escalation-settings.logic';

/**
 * Règles pures des paramètres MCR d'une entité (F.06 phase 2, WP2F.5 — V199), alignées sur
 * `McrSettingsService.validate` côté serveur, qui reste juge (son message s'affiche s'il refuse) :
 *
 * - seuil d'alerte : un ratio strictement positif, 99 999 au plus — ou aucun (alerte désactivée) ;
 * - fenêtre du GR1 moyen : 1 à 12 mois (classeur P&L : 3) ;
 * - facteur WIP : 0 à 10 (classeur : 1), 4 décimales ;
 * - profondeur du WIP : 1 à 36 mois clôturés glissants — ou vide = depuis janvier (classeur) ;
 * - source du WIP (F.06 phase 3, WP3.5 — V212) : PL_INTERIM (défaut) ou PM_TOOL ; envoyée seulement quand elle
 *   est connue (`null` = inchangée côté serveur : un formulaire sans la source ne la remet jamais à zéro).
 *
 * Les tranches de provision sont fixes (seuls leurs taux se paramètrent, section « Taux de provision »).
 */

export const MCR_THRESHOLD_MAX = 99_999;
export const MCR_GR1_MIN = 1;
export const MCR_GR1_MAX = 12;
export const MCR_WIP_FACTOR_MAX = 10;
export const MCR_LOOKBACK_MIN = 1;
export const MCR_LOOKBACK_MAX = 36;

/** Le formulaire tel que saisi (texte ou nombre), validé à la volée. */
export interface McrSettingsForm {
  /** Alerte de dérive activée ; décochée = seuil `null`. */
  driftEnabled:      boolean;
  driftThreshold:    string | number | null;
  gr1WindowMonths:   string | number | null;
  wipFactor:         string | number | null;
  /** Vide = WIP depuis janvier. */
  wipLookbackMonths: string | number | null;
  /** Source du WIP ; `null` / absente = inconnue (serveur de la phase 2) : non envoyée, donc inchangée. */
  wipSource?:        McrWipSource | null;
}

export type McrSettingsField = Exclude<keyof McrSettingsForm, 'driftEnabled' | 'wipSource'>;

/** Le formulaire pré-rempli avec les paramètres de l'entité. */
export function mcrSettingsFormOf(d: McrSettingsDto): McrSettingsForm {
  return {
    driftEnabled: d.driftThreshold != null,
    driftThreshold: d.driftThreshold,
    gr1WindowMonths: d.gr1WindowMonths,
    wipFactor: d.wipFactor,
    wipLookbackMonths: d.wipLookbackMonths,
    wipSource: d.wipSource == null ? null : normalizeWipSource(d.wipSource),
  };
}

/** Un décimal saisi (« 2,5 », « 2.5 », 2.5) → nombre ; `null` si vide ou illisible. */
export function parseDecimal(v: unknown): number | null {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(/\s/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const blank = (v: unknown) => v == null || (typeof v === 'string' && !v.trim());
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

export interface McrSettingsCheck {
  /** Clé i18n de la première erreur, `null` si le formulaire peut partir. */
  errorKey: string | null;
  field:    McrSettingsField | null;
  /** La requête, seulement quand tout est valable. */
  request:  UpdateMcrSettingsRequest | null;
}

const KO = (errorKey: string, field: McrSettingsField): McrSettingsCheck => ({ errorKey, field, request: null });

/** Mêmes règles que le serveur, dans l'ordre du formulaire. */
export function checkMcrSettings(f: McrSettingsForm): McrSettingsCheck {
  let threshold: number | null = null;
  if (f.driftEnabled) {
    const v = parseDecimal(f.driftThreshold);
    if (v == null || v > MCR_THRESHOLD_MAX || round4(v) <= 0) {
      return KO('ADMIN.RECOUVREMENT_SETTINGS.MCR.ERRORS.THRESHOLD', 'driftThreshold');
    }
    threshold = round4(v);
  }
  const gr1 = parseInteger(f.gr1WindowMonths);
  if (gr1 == null || gr1 < MCR_GR1_MIN || gr1 > MCR_GR1_MAX) {
    return KO('ADMIN.RECOUVREMENT_SETTINGS.MCR.ERRORS.GR1_WINDOW', 'gr1WindowMonths');
  }
  const factor = parseDecimal(f.wipFactor);
  if (factor == null || factor < 0 || factor > MCR_WIP_FACTOR_MAX) {
    return KO('ADMIN.RECOUVREMENT_SETTINGS.MCR.ERRORS.WIP_FACTOR', 'wipFactor');
  }
  let lookback: number | null = null;
  if (!blank(f.wipLookbackMonths)) {
    lookback = parseInteger(f.wipLookbackMonths);
    if (lookback == null || lookback < MCR_LOOKBACK_MIN || lookback > MCR_LOOKBACK_MAX) {
      return KO('ADMIN.RECOUVREMENT_SETTINGS.MCR.ERRORS.LOOKBACK', 'wipLookbackMonths');
    }
  }
  return {
    errorKey: null, field: null,
    request: {
      driftThreshold: threshold, gr1WindowMonths: gr1, wipFactor: round4(factor), wipLookbackMonths: lookback,
      ...(f.wipSource ? { wipSource: normalizeWipSource(f.wipSource) } : {}),
    },
  };
}
