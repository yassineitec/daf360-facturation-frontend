/**
 * P&L monthly exchange-rates admin (WP6(f,h,i)/DEC19 in daf360-facturation-service). Mirrors the
 * real backend DTOs in `modules/cost/dto/*` — do not rename a field without checking the Java
 * record first. Gated by `FACT_MANAGE_FX_RATES`, distinct from `FACT_ADMIN_PL_CATALOGUE`.
 */

export type PlFxRateStatus = 'SEED' | 'DERIVED' | 'SOURCED' | 'CONFIRMED' | 'REVIEW';

/** One row of `pl_monthly_exchange_rates`. */
/** Cours d'un jour publié par l'API Forex (`pl_daily_exchange_rates`) — « TND/EUR » = TND pour 1 EUR. */
export interface PlDailyExchangeRateDto {
  id: number;
  currencyPair: string;
  rateDate: string;      // AAAA-MM-JJ
  rate: number;
  provider: string;
  fetchedAt: string;
}

export interface PlMonthlyExchangeRateDto {
  id: number;
  currencyPair: string;
  rateYear: number;
  rateMonth: number;
  rateMonthEnd: number | null;
  rateMonthAvg: number | null;
  nLines: number | null;
  rateMin: number | null;
  rateMax: number | null;
  status: PlFxRateStatus;
  source: string;
  comment: string | null;
  createdBy: number | null;
  createdAt: string | null;
  confirmedBy: number | null;
  confirmedAt: string | null;
  /** Dernière écriture (API Forex, saisie, import) ; nul si jamais modifiée depuis la création. */
  updatedAt?: string | null;
}

/** WP6(h) — one month's "rates used" entry for a closed period, shown in-app before export,
 *  never in the workbook itself. */
export interface RatesUsedPanelRowDto {
  currencyPair: string;
  rateYear: number;
  rateMonth: number;
  minRateApplied: number | null;
  maxRateApplied: number | null;
  anyFallbackUsed: boolean;
  frozenLineRateCount: number;
}

/** Import of the finance FX workbook (Forex.xlsx, "Local currency to EUR" block). `rate` is
 *  already in the table's convention: units of currency per 1 EUR. */
export type FxImportAction = 'CREATE' | 'UPDATE' | 'UNCHANGED' | 'CONFIRMED_DIFFERS';

export interface FxImportRowDto {
  currency: string;
  currencyPair: string;
  rateYear: number;
  rateMonth: number;
  /** Value as written in the file: EUR per 1 unit of currency. */
  fileValueEurPerUnit: number;
  rate: number;
  existingRate: number | null;
  existingStatus: PlFxRateStatus | null;
  action: FxImportAction;
}

export interface FxImportWarningDto {
  currency: string;
  rateYear: number | null;
  rateMonth: number | null;
  message: string;
}

export interface FxImportPreviewDto {
  fileName: string | null;
  /** `YYYY-MM` */
  months: string[];
  currencies: string[];
  rows: FxImportRowDto[];
  warnings: FxImportWarningDto[];
  /** Autres blocs du classeur (EGP, USD…), pour la visualisation seulement : jamais enregistrés. */
  blocks?: FxImportBlockDto[];
}

/** Bloc « Local currency to {base} » : `rate` = unités de la devise pour 1 `base` (inverse de la valeur du fichier). */
export interface FxImportBlockDto {
  base: string;
  months: string[];
  currencies: string[];
  cells: { currency: string; rateYear: number; rateMonth: number; fileValue: number; rate: number }[];
}

export interface FxImportApplyRequest {
  rows: { currencyPair: string; rateYear: number; rateMonth: number; rate: number }[];
  replaceConfirmed: boolean;
  fileName: string | null;
}

export interface FxImportResultDto {
  created: number;
  updated: number;
  unchanged: number;
  skippedConfirmed: number;
  replacedConfirmed: number;
}

/** Manual entry/correction of one month's rate; `rateMonthEnd` defaults to the average. */
export interface ManualFxRateRequest {
  currencyPair: string;
  rateYear: number;
  rateMonth: number;
  rateMonthAvg: number;
  rateMonthEnd?: number | null;
  comment?: string | null;
}

/** Résultat de `POST /api-refresh` : taux mensuels remplis depuis l'API Forex (Frankfurter v2 ou Fixer.io). */
export interface FxApiRefreshResult {
  /** « USD/EUR 2026-11 » écrits : mois qui n'avaient aucun taux (taux de secours). */
  written: string[];
  skippedConfirmed: string[];
  /** Importés du classeur ou saisis à la main : laissés tels quels. */
  skippedManual: string[];
  /** Devises que l'API ne publie pas (TND, EGP…) : import du classeur ou saisie. */
  unsupportedCurrencies: string[];
  monthsWithoutData: string[];
  /** Taux de l'API gardés dans le journal (mois qui avaient déjà un taux), à appliquer par « Mettre à jour ». */
  proposed?: unknown[];
}
