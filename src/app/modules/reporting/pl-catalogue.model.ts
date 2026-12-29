/**
 * P&L source catalogue admin (docs/PL_CATALOGUE_PLAN.md §6 in daf360-facturation-service).
 * Mirrors, field for field, the real backend DTOs in `modules/reporting/dto/*` — do not rename a
 * field without checking the Java record first.
 */

/** The 5 code-defined source types (`PlCatalogueConfigService.VALID_SOURCE_TYPES`) — never
 *  accepted as free text, always one of these five. */
export const PL_CATALOGUE_SOURCE_TYPES = [
  'COST_BOOKED', 'CUSTOMER_BILLED', 'CUSTOMER_OPEN', 'COST_PAYABLE', 'WIP_DECLARATION',
] as const;
export type PlCatalogueSourceType = typeof PL_CATALOGUE_SOURCE_TYPES[number];

/** Base des montants comptés par une version de rattachement (défaut HT). */
export type PlAmountBasis = 'HT' | 'TTC';
/** A category-mapping version's summary (2026-12-29: each cost category has its own basis). */
export type PlAmountBasisSummary = PlAmountBasis | 'MIXTE';

export type PlCatalogueConfigStatus = 'DEFAULT' | 'DRAFT' | 'ACTIVE' | 'ARCHIVED';

export interface PlCatalogueStatusEntryDto {
  status: string;
  selected: boolean;
  neverSelectable: boolean;
}

export interface PlCatalogueStatusConfigDto {
  paysId: number | null;
  sourceType: PlCatalogueSourceType;
  version: number | null;
  configStatus: PlCatalogueConfigStatus;
  entries: PlCatalogueStatusEntryDto[];
}

export interface SaveStatusConfigRequest {
  paysId: number | null;
  sourceType: PlCatalogueSourceType;
  selectedStatuses: string[];
}

export type PlCategoryMappingRole = 'COST' | 'EXTERNAL_COGS' | 'MANUAL' | 'EXCLUDED';

/** DEC-CATMAP-1 — one real, per-pays cost category (`fact_configurable_list_values` where
 *  `type_code='COST_CATEGORY'`), the SOURCE side of the mapping screen below. Distinct from
 *  `GroupCatalogueLineDto` (the unchanged TARGET side). */
export interface PlCostCategoryDto {
  code: string;
  labelFr: string;
  labelEn: string | null;
}

export interface PlCategoryLineMappingEntryDto {
  categoryCode: string;
  catalogueLineId: number;
  catalogueLineCode: string | null;
  mappingRole: PlCategoryMappingRole;
  /** The P&L cost line this entry feeds (legacy targets folded in, EXCLUDED = OUT_OF_PL);
   *  null when the target is no cost line. */
  costLineCode: string | null;
  /** HT | TTC: base of this category's cost amounts (2026-12-29). */
  amountBasis?: PlAmountBasis;
}

/** A P&L cost line a category can be linked to (`GET .../category-mapping/cost-lines`), in sheet
 *  order. `excelRow` is null for "Hors P&L" (OUT_OF_PL). */
export interface PlCostLineDto {
  id: number;
  code: string;
  excelRow: number | null;
  label: string;
}

export interface PlCategoryLineMappingDto {
  paysId: number | null;
  version: number | null;
  configStatus: PlCatalogueConfigStatus;
  /** HT, TTC or MIXTE: summary of the categories' own bases. */
  amountBasis?: PlAmountBasisSummary;
  entries: PlCategoryLineMappingEntryDto[];
}

export interface SaveCategoryMappingRequestEntry {
  categoryCode: string;
  catalogueLineId: number;
  mappingRole: PlCategoryMappingRole;
  amountBasis?: PlAmountBasis;
}

export interface SaveCategoryMappingRequest {
  paysId: number | null;
  amountBasis?: PlAmountBasis;
  entries: SaveCategoryMappingRequestEntry[];
}

export interface CoverageCheckResultDto {
  ok: boolean;
  unmappedCategoryCodes: string[];
  duplicatedCategoryCodes: string[];
}

// ── WP1(c): preview + version history ─────────────────────────────────────────

/** One past version of a status-config, as returned by `GET .../status-config/history`. */
export interface PlCatalogueStatusConfigVersionDto {
  version: number;
  configStatus: PlCatalogueConfigStatus;
  selectedStatuses: string[];
  createdBy: number | null;
  createdAt: string | null;
  approvedBy: number | null;
  approvedAt: string | null;
}

/** One past version of a category-mapping, as returned by `GET .../category-mapping/history`. */
export interface PlCategoryLineMappingVersionDto {
  version: number;
  configStatus: PlCatalogueConfigStatus;
  amountBasis?: PlAmountBasisSummary;
  entries: PlCategoryLineMappingEntryDto[];
  createdBy: number | null;
  createdAt: string | null;
  approvedBy: number | null;
  approvedAt: string | null;
}

/** What a DRAFT status-config version would compute for one closed period, vs. what the
 *  currently-ACTIVE configuration actually computes — `GET .../status-config/preview`. Nothing
 *  is persisted or activated by calling this. */
export interface PlCataloguePreviewResultDto {
  periodId: number;
  sourceType: PlCatalogueSourceType;
  draftVersion: number;
  activeStatuses: string[];
  draftStatuses: string[];
  activeValue: number;
  draftValue: number;
  delta: number;
}

// ── « Revenus → lignes P&L » (spec 2026-12-23) ─────────────────────────────────
export type RevenueTargetCode = 'L11' | 'L12' | 'L13' | 'L17' | 'L18' | 'L19' | 'L22' | 'EXCLUDED';

export interface RevenueSourceDto {
  code: string;
  labelFr: string;
  labelEn: string;
  side: 'TP' | 'IC';
  /** Reversal, negative by nature — « (−) » badge. */
  negative: boolean;
}

export interface RevenueLineDto {
  code: RevenueTargetCode;
  excelRow: number | null;
  labelFr: string;
  labelEn: string;
  /** Row 18: amounts shown as negative. */
  negates: boolean;
}

export interface RevenueMappingEntryDto {
  sourceCode: string;
  targetLine: RevenueTargetCode;
}

export interface RevenueMappingDto {
  paysId: number | null;
  version: number | null;
  configStatus: PlCatalogueConfigStatus;
  amountBasis?: PlAmountBasis;
  entries: RevenueMappingEntryDto[];
}

export interface RevenueMappingVersionDto {
  version: number;
  configStatus: PlCatalogueConfigStatus;
  amountBasis?: PlAmountBasis;
  entries: RevenueMappingEntryDto[];
  createdBy: number | null;
  createdAt: string | null;
  approvedBy: number | null;
  approvedAt: string | null;
}
