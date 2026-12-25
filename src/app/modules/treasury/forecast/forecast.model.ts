/**
 * Miroir TypeScript de `TreasuryForecastDto` (facturation-service,
 * `modules/treasury/forecast/dto`). Mêmes noms de champs ; un `BigDecimal` Java devient
 * `number | null`.
 */

/** ACTUAL = mois clos · CURRENT = réel à date + prévision · FORECAST = mois à venir. */
export type ForecastMonthKind = 'ACTUAL' | 'CURRENT' | 'FORECAST';

/** Sections du catalogue de lignes (`TreasuryLines.Section`). */
export type ForecastSection = 'OPENING' | 'IN_TP' | 'IN_IC' | 'OUT_TP' | 'OUT_IC' | 'NONOP';

/** IN : saisi positif, compté + · OUT : saisi positif, compté − · SIGNED : compté tel que saisi. */
export type ForecastDirection = 'IN' | 'OUT' | 'SIGNED';

export interface ForecastMonth {
  /** `AAAA-MM` */
  key: string;
  year: number;
  month: number;
  kind: ForecastMonthKind;
}

export interface ForecastLine {
  code: string;
  section: ForecastSection | string;
  /** Groupe d'affichage du template (`TP_IN_INVOICES`, `IC_IN`, `NONOP`…). */
  group: string;
  /** Libellé anglais de l'Excel de référence. */
  label: string;
  direction: ForecastDirection | string;
  /** Alimentée par CORE360 : une saisie y est un ajustement. */
  auto: boolean;
  order: number;
  /** Signé, auto + saisie, devise d'affichage — un par mois affiché. */
  values: (number | null)[];
  /** Saisie « naturelle » telle qu'entrée, devise de l'entité (null = pas de saisie). */
  manual: (number | null)[];
  /** Commentaire de la saisie (null = aucun). */
  comments: (string | null)[];
}

export interface ForecastTotals {
  month: string;
  opening: number | null;
  cashInTp: number | null;
  cashInIc: number | null;
  cashOutTp: number | null;
  cashOutIc: number | null;
  operative: number | null;
  nonOperative: number | null;
  total: number | null;
  closing: number | null;
}

export interface ForecastKpis {
  openingLiquidity: number | null;
  totalCashIn: number | null;
  totalCashOut: number | null;
  operativeCashFlow: number | null;
  nonOperativeCashFlow: number | null;
  totalCashFlow: number | null;
  closingLiquidity: number | null;
  minimumCash: number | null;
  /** `AAAA-MM` du point bas. */
  minimumCashMonth: string | null;
  runwayMonths: number | null;
  intercompanyNet: number | null;
  thirdPartyDependencyPct: number | null;
  coverage: number | null;
}

export interface TreasuryForecast {
  /** Devise d'affichage des montants. */
  currency: string;
  /** Devise de l'entité (celle des saisies). */
  entityCurrency: string;
  paysId: number | null;
  /** `AAAA-MM-JJ` côté serveur. */
  today: string;
  months: ForecastMonth[];
  lines: ForecastLine[];
  totals: ForecastTotals[];
  kpis: ForecastKpis;
  /** Aides à la saisie : kind (`SALARIES_LAST_ACTUAL`, `SOCIAL_FROM_PAYSLIPS`…) → mois → montant. */
  aids: Record<string, Record<string, number | null>>;
  hasOpeningAnchor: boolean;
  payrollUnavailable: boolean;
  ignoredCurrencies: string[];
  fxApproximate: boolean;
}

/** `TreasuryDrilldownItemDto` */
export interface DrilldownItem {
  source: string;
  id: number | null;
  reference: string | null;
  label: string | null;
  tiers: string | null;
  date: string | null;
  amount: number | null;
  kind: string | null;
}

/** Une saisie manuelle envoyée au serveur ; `amount: null` = suppression. */
export interface ManualEntry {
  year: number;
  month: number;
  lineCode: string;
  amount: number | null;
  comment: string | null;
}

export const FORECAST_HORIZONS = [3, 6, 12] as const;
export type ForecastHorizon = (typeof FORECAST_HORIZONS)[number];

export const FORECAST_TABS = ['synthese', 'cash-in', 'cash-out', 'cash-flow', 'detail', 'saisie'] as const;
export type ForecastTab = (typeof FORECAST_TABS)[number];
