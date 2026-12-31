/**
 * Réévaluation de change des créances (F.06 phase 3, WP3.3 — REC-10) — miroir exact des DTO du service
 * facturation `modules/payments/recouvrement/fx` (`FxRevaluationController`) :
 *
 * - `FxRevaluationRunDto[]`  ← GET  /api/fact/recouvrement/fx-revaluation/runs?paysId          (FACT_VIEW_FX_SNAPSHOT)
 * - `FxRevaluationLinesDto`  ← GET  …/lines?paysId&period&reportingCurrency&page&size          (FACT_VIEW_FX_SNAPSHOT)
 * - `FxRunResponse`          ← POST …/run?paysId&period     200 COMPUTED | COMPUTED_AND_LOCKED,
 *                                                           409 ALREADY_LOCKED | LOCKED_WITHOUT_RECOMPUTE
 *                                                           (FACT_MANAGE_RECOUVREMENT_SETTINGS)
 * - `FxCloseResponse`        ← POST …/close?paysId&period {note}  200, 409 déjà verrouillé
 *                                                           (FACT_MANAGE_RECOUVREMENT_SETTINGS)
 *
 * Un instantané est une table À PART : les montants d'origine (factures, créances) ne sont jamais
 * modifiés. Les `BigDecimal` arrivent en nombres JSON, les `LocalDate` en `AAAA-MM-JJ`, les
 * `OffsetDateTime` en chaînes ISO. Les refus 422 / 404 / 403 sont des ProblemDetail (`detail`) ; les
 * 409 de `run` / `close` portent `message` et l'en-tête `run` à jour.
 */

/** OPEN (recalculable, lignes remplacées) → LOCKED (figé : plus aucun recalcul, 409). */
export type FxRunStatus = 'OPEN' | 'LOCKED';

/** MANUAL (« Clôturer le mois ») | PL_PERIOD_CLOSED (clôture de la période P&L du mois). */
export type FxLockReason = 'MANUAL' | 'PL_PERIOD_CLOSED';

/** En-tête d'un instantané (entité × mois). */
export interface FxRevaluationRunDto {
  id:                   number;
  paysId:               number;
  /** `AAAA-MM`. */
  period:               string;
  /** Fin du mois (taux de fin de mois du mois EXACT). */
  asOfDate:             string | null;
  status:               FxRunStatus | string;
  /** Devise de l'entité (même résolution que l'ancienneté, les KPI, le MCR et les provisions). */
  entityCurrency:       string | null;
  /** Devise de l'entité puis EUR (dédoublonnées). */
  reportingCurrencies:  string[];
  receivableCount:      number;
  lineCount:            number;
  /** Lignes sans taux du mois : aucune valeur, jamais de taux inventé. */
  missingRateCount:     number;
  /** Lignes valorisées avec un taux non CONFIRMED (SOURCED, DERIVED…). */
  unconfirmedRateCount: number;
  /** MONTHLY (passage du 1er) | MANUAL (calcul à la demande). */
  lastTrigger:          string | null;
  computedAt:           string | null;
  computedBy:           number | null;
  computedByName:       string | null;
  lockedAt:             string | null;
  lockedBy:             number | null;
  lockedByName:         string | null;
  lockReason:           FxLockReason | string | null;
  lockNote:             string | null;
  /** La période P&L de ce mois est clôturée : l'instantané est / sera verrouillé. */
  plPeriodClosed:       boolean;
}

/** Une paire de devises (origine → reporting) sur TOUT l'instantané. */
export interface FxPairTotal {
  originalCurrency:    string;
  reportingCurrency:   string;
  lineCount:           number;
  missingRateCount:    number;
  /** Montants d'origine de toutes les lignes de la paire. */
  originalTotal:       number | null;
  /** Montants d'origine des lignes valorisées (à comparer au réévalué). */
  originalValuedTotal: number | null;
  /** Total réévalué (lignes avec taux), devise de reporting ; 0 quand aucune ligne n'a de taux. */
  revaluedTotal:       number | null;
  /** Taux croisé du mois (le même pour toute la paire) ; `null` s'il manque. */
  rateApplied:         number | null;
  rateStatus:          string | null;
}

/** Une ligne : une créance × une devise de reporting. */
export interface FxRevaluationLine {
  id:                number;
  invoiceId:         number;
  invoiceNumber:     string | null;
  receivableStatus:  string | null;
  originalCurrency:  string;
  /** COPIE du reste dû au moment du calcul (la créance n'est pas touchée). */
  originalAmountDue: number | null;
  reportingCurrency: string;
  /** Unités de la devise d'origine pour 1 EUR (fin de mois) ; 1 pour l'EUR. */
  fromRate:          number | null;
  fromRateStatus:    string | null;
  /** Unités de la devise de reporting pour 1 EUR (fin de mois). */
  toRate:            number | null;
  toRateStatus:      string | null;
  /** Unités de la devise de reporting pour 1 unité d'origine ; `null` si un taux manque. */
  rateApplied:       number | null;
  /** Statut le plus faible des deux jambes. */
  rateStatus:        string | null;
  revaluedAmount:    number | null;
  missingRate:       boolean;
  /** Paire(s) sans taux de fin de mois, séparées par des virgules (ex. « SAR/EUR »). */
  missingPairs:      string | null;
}

export interface FxRevaluationLinesDto {
  run:           FxRevaluationRunDto;
  totals:        FxPairTotal[];
  lines:         FxRevaluationLine[];
  page:          number;
  size:          number;
  /** Lignes du filtre (devise de reporting facultative). */
  totalElements: number;
}

export interface FxLinesQuery {
  paysId:             number | null;
  /** `AAAA-MM` ; absent = le plus récent (serveur). */
  period?:            string | null;
  reportingCurrency?: string | null;
  page?:              number;
  size?:              number;
}

/** Issue d'un calcul (`POST …/run`). */
export type FxRunOutcome = 'COMPUTED' | 'COMPUTED_AND_LOCKED' | 'LOCKED_WITHOUT_RECOMPUTE' | 'ALREADY_LOCKED';

export interface FxRunResponse {
  outcome: FxRunOutcome | string;
  created: boolean;
  run:     FxRevaluationRunDto | null;
  /** Texte du serveur (français) pour les issues autres que COMPUTED. */
  message?: string | null;
}

export interface FxCloseResponse {
  run:      FxRevaluationRunDto | null;
  message?: string | null;
}
