import type { BankMatchSettingsDto } from '../../payments/bank-accounts/bank-account.model';
import type { BankAccountsAccess } from '../../payments/bank-accounts/bank-account.logic';
import { TOLERANCE_DECIMALS, TOLERANCE_MAX, parseTolerance } from './bank-account-form.logic';

/**
 * Règles pures de la carte « Tolérance de rapprochement de l'entité » (Administration › Comptes bancaires,
 * F.06 phase 3, WP3.2 / WP3.5 — lot P3-F1b), alignées sur `BankMatchSettingsService.update` : un pourcentage
 * OBLIGATOIRE de 0 à 100, 4 décimales au plus ; la tolérance d'un compte la remplace pour ce compte. Le
 * serveur reste juge (entité ARX, périmètre) ; son message s'affiche s'il refuse.
 */

/** Bornes affichées dans les messages. */
export const ENTITY_TOLERANCE_BOUNDS = { min: 0, max: TOLERANCE_MAX, decimals: TOLERANCE_DECIMALS } as const;

const ERR = 'ADMIN.BANK_ACCOUNTS.MATCHING.ERRORS';

export interface EntityToleranceCheck {
  /** Clé i18n de l'erreur, `null` si la valeur peut partir. */
  errorKey: string | null;
  value:    number | null;
}

/** Tolérance de l'entité saisie : obligatoire (le serveur refuse une valeur vide), 0 à 100, 4 décimales. */
export function checkEntityTolerance(v: unknown): EntityToleranceCheck {
  if (v == null || (typeof v === 'string' && !v.trim())) return { errorKey: `${ERR}.REQUIRED`, value: null };
  const parsed = parseTolerance(v);
  if (!parsed.ok || parsed.value == null) return { errorKey: `${ERR}.RANGE`, value: null };
  return { errorKey: null, value: parsed.value };
}

/** La saisie diffère-t-elle de la valeur enregistrée (comparaison numérique ; saisie illisible = modifiée) ? */
export function toleranceDirty(input: unknown, saved: number | null | undefined): boolean {
  const c = checkEntityTolerance(input);
  if (c.value == null) return true;
  return saved == null || Math.abs(c.value - Number(saved)) > 1e-9;
}

export interface MatchSettingsUi {
  /** La carte s'affiche (lecture des paramètres). */
  showCard: boolean;
  /** Champ + boutons (sinon la valeur en lecture seule). */
  editable: boolean;
}

/** Ce que la carte montre selon les droits — mêmes règles que `BankMatchSettingsController` (READ / WRITE). */
export function matchSettingsUi(access: BankAccountsAccess): MatchSettingsUi {
  return { showCard: access.canRead, editable: access.canManage };
}

export interface MatchSettingsView {
  /** Tolérance en vigueur pour l'entité. */
  valuePct:         number;
  systemDefaultPct: number;
  /** Aucune valeur enregistrée : la valeur par défaut (0,5 %) s'applique. */
  isSystemDefault:  boolean;
  updatedAt:        string | null;
}

const finite = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** La valeur à afficher ; repli sur la valeur par défaut du serveur, puis 0,5. */
export function matchSettingsView(dto: Partial<BankMatchSettingsDto> | null | undefined): MatchSettingsView | null {
  if (!dto) return null;
  const systemDefaultPct = finite(dto.systemDefaultPct) ?? 0.5;
  const valuePct = finite(dto.defaultTolerancePct) ?? systemDefaultPct;
  return { valuePct, systemDefaultPct, isSystemDefault: dto.stored !== true, updatedAt: dto.updatedAt ?? null };
}

/**
 * Colonne « Tolérance » d'un compte : sa propre tolérance, sinon celle de l'entité (avec sa valeur quand elle
 * est connue). `fmt` met un pourcentage en forme dans la langue de l'écran.
 */
export function accountToleranceLabel(accountPct: number | null | undefined, entityPct: number | null | undefined,
                                      fmt: (pct: number) => string,
                                      t: (key: string, params?: Record<string, unknown>) => string): string {
  const own = finite(accountPct);
  if (own != null) return fmt(own);
  const entity = finite(entityPct);
  return entity != null
    ? t('ADMIN.BANK_ACCOUNTS.TOLERANCE_DEFAULT_VALUE', { value: fmt(entity) })
    : t('ADMIN.BANK_ACCOUNTS.TOLERANCE_DEFAULT');
}
