import { agingBucketLabel } from '../../payments/recouvrement-queue/recouvrement-queue.logic';

/**
 * Règles pures de l'écran « Paramètres de recouvrement » (F.06 WP1F.6), alignées sur
 * `RecouvrementSettingsService.validateBounds` et `AgingBuckets.codes` côté serveur.
 */

/** Longueur maximale du CSV des bornes en base (`BOUNDS_MAX_LENGTH`). */
export const BOUNDS_CSV_MAX = 100;
export const DEFAULT_LANGUAGES = ['FR', 'EN'] as const;

/** Une borne saisie : entier > 0, ou vide / invalide (`null`). */
export function parseBound(v: unknown): number | null {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
  return Number.isInteger(n) && n > 0 ? n : null;
}

export interface BoundsCheck {
  /** Clé i18n de la première erreur, `null` si la liste est valide. */
  errorKey: string | null;
  /** Rang (0-based) de la borne fautive, `null` pour une erreur de liste. */
  index:    number | null;
  /** Les bornes analysées, seulement quand la liste est valide. */
  bounds:   number[] | null;
}

/**
 * Au moins une borne ; chacune un entier de jours > 0 ; strictement croissantes ; CSV ≤ 100
 * caractères. Mêmes règles que le serveur, qui reste juge (son message s'affiche s'il refuse).
 */
export function checkBounds(values: readonly unknown[]): BoundsCheck {
  if (!values.length) return { errorKey: 'ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUNDS_REQUIRED', index: null, bounds: null };
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const n = parseBound(values[i]);
    if (n == null) return { errorKey: 'ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUND_POSITIVE', index: i, bounds: null };
    if (out.length && n <= out[out.length - 1]) {
      return { errorKey: 'ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUNDS_INCREASING', index: i, bounds: null };
    }
    out.push(n);
  }
  if (out.join(',').length > BOUNDS_CSV_MAX) {
    return { errorKey: 'ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUNDS_TOO_MANY', index: null, bounds: null };
  }
  return { errorKey: null, index: null, bounds: out };
}

/** Codes de tranche d'une liste de bornes valide : `NOT_DUE`, `1-30`, `31-60`, …, `361+`. */
export function bucketCodes(bounds: readonly number[]): string[] {
  const codes = ['NOT_DUE'];
  let lower = 1;
  for (const b of bounds) {
    codes.push(`${lower}-${b}`);
    lower = b + 1;
  }
  codes.push(`${lower}+`);
  return codes;
}

/** Aperçu des tranches (code + libellé dans la langue de l'écran) ; vide si les bornes sont invalides. */
export function bucketPreview(values: readonly unknown[], lang: string | null | undefined): { code: string; label: string }[] {
  const { bounds } = checkBounds(values);
  return bounds ? bucketCodes(bounds).map(code => ({ code, label: agingBucketLabel(code, lang) })) : [];
}

/** Borne proposée par « Ajouter » : la dernière + 30 jours (30 pour une liste vide ou invalide). */
export function nextBoundSuggestion(values: readonly unknown[]): number {
  const valid = values.map(parseBound).filter((n): n is number => n != null);
  return valid.length ? Math.max(...valid) + 30 : 30;
}

/** Seuil de validation des encaissements manuels : montant ≥ 0 (EUR), `null` si invalide. */
export function parseThreshold(v: unknown): number | null {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Langue par défaut normalisée (FR / EN), `null` sinon. */
export function normalizeLanguage(v: string | null | undefined): 'FR' | 'EN' | null {
  const l = (v ?? '').trim().toUpperCase();
  return l === 'FR' || l === 'EN' ? l : null;
}
