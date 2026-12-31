import type { GridRow } from './pl-template-grid/template-formula';

/**
 * P&L Reporting (F.08) — shared TypeScript interfaces for the whole `reporting` module.
 *
 * Mirrors, field for field, the real backend DTOs already built in
 * `daf360-facturation-service` (`modules/cost/dto/PlPeriodDto`, `modules/reporting/dto/*`) — see
 * `docs/superpowers/plans/2026-10-13-pl-reporting-plan.md` (Phase 3 / Task 3.1) and the design
 * doc `docs/superpowers/specs/2026-10-13-pl-reporting-design.md` in the backend repo. Do not
 * rename a field without checking the Java DTO first.
 */

// ── GroupCatalogueLine ────────────────────────────────────────────────────────

/** The 13 global (not per-pays) P&L catalogue lines: REVENUE + the 12 COST_CATEGORY codes. */
export interface GroupCatalogueLineDto {
  id: number;
  code: string;
  labelFr: string;
  labelEn: string;
  sortOrder: number;
  excelRow: string | null;
}

// ── PlPeriod ──────────────────────────────────────────────────────────────────

/** `PlPeriod.status` — the cost-close workflow (`FACT_VIEW_COST`/`FACT_MANAGE_COST`). */
export type PlPeriodStatus = 'OPEN' | 'CLOSED' | 'SUBMITTED' | 'APPROVED';

export interface PlPeriodDto {
  id: number;
  paysId: number;
  periodYear: number;
  periodMonth: number;
  status: PlPeriodStatus;
  revenueLocal: number;
  costBillableSalaries: number;
  costSubconsultants: number;
  costOpex: number;
  costSoftwareSubscriptions: number;
  costIntercompany: number;
  costCommunicationMarketing: number;
  totalOperatingCost: number;
  ebitda: number;
  intercompanyInbound: number;
  intersedeInbound: number;
  intersedeOutbound: number;
  wipPreviousYears: number;
  salaryRecharges: number;
  otherCostRecharges: number;
  wipBalanceAtClose: number;
  grossRevenue1Local: number;
  grossRevenue2Local: number;
  netRevenueLocal: number;
  ebitdaPct: number | null;
  closeStartedAt: string | null;
  submittedAt: string | null;
  approvedBy: number | null;
  approvedAt: string | null;
  /** P&L Complete WP5/DEC2 -- Template row 4 "Average FTE", a per-period manual input. `null`
   *  (no period has ever had one set before this fix) is treated as zero by the export, which
   *  makes rows 6-9's real formulas ("=20*8*(FTE-14)" etc.) evaluate to a nonsensical negative
   *  number -- see `PUT .../average-fte` / `PlPeriodService.setAverageFte`. */
  averageFte: number | null;
  /** Template row 5 "Order Intake" -- 100% manual per-period input (pays' reporting currency);
   *  `null` = not entered (blank in the workbook). See `PUT .../order-intake`. */
  orderIntake: number | null;
  /** Template row 22 "Normalization" -- signed manual per-period input (pays' reporting
   *  currency), part of Gross Revenue 2; `null` = not entered (0). See `PUT .../normalization`. */
  normalization: number | null;
  /** Template row 44 "Extraordinary Costs" -- manual per-period input entered as a positive cost
   *  (shown negated on row 44, with the categories linked to row 44); below EBITDA; `null` = not
   *  entered (0). See `PUT .../extraordinary-costs`. */
  extraordinaryCosts: number | null;
  /** Template row 45 "Extraordinary Revenue" -- manual per-period input entered as a positive
   *  revenue; below EBITDA; `null` = not entered (0). See `PUT .../extraordinary-revenue`. */
  extraordinaryRevenue: number | null;
  /** Balance-sheet manual inputs entered at close (V171); `null` = not entered. Row 54. */
  wipClaimAtRisk?: number | null;
  /** Row 57 "of which I-Co (AP)". */
  payablesIco?: number | null;
  /** Row 58 "of which VAT (third party invoices only AP)". */
  payablesVat?: number | null;
  /** Row 59 "of which under claim / at risk (AP)". */
  payablesClaimAtRisk?: number | null;
  /** Row 61 "Total invoices to receive". */
  invoicesToReceive?: number | null;
  /** EBITDA HT − EBITDA in the chosen HT/TTC bases (V180); null/absent = 0. `ebitda` and
   *  `ebitdaPct` already include it (always HT). */
  ebitdaHtAdjustment?: number | null;
  /** GR2 HT − GR2 in the chosen bases (V180); null/absent = 0. Denominator of EBITDA % only:
   *  `grossRevenue2Local` stays in the chosen bases. */
  grossRevenue2HtAdjustment?: number | null;
}

/** GET /pl-periods/category-amounts -- one month's amounts per catalogue code (costs positive),
 *  for the P&L page donut and its category filter (2026-12-29). */
export interface PlPeriodCategoryAmountsDto {
  periodId: number;
  periodYear: number;
  periodMonth: number;
  status: PlPeriodStatus;
  /** OPEN month: computed live, never stored. */
  provisional: boolean;
  /** Catalogue code → amount (pays' currency); empty when the month has no figures yet. */
  amountsLocal: Record<string, number>;
}

/** Body of POST /pl-periods/{id}/close -- the manual waterfall inputs. Every field optional;
 *  the backend treats a missing/null value as zero. */
export interface ClosePeriodRequest {
  intercompanyInbound?: number | null;
  intercompanyOutbound?: number | null;
  intersedeInbound?: number | null;
  intersedeOutbound?: number | null;
  wipPreviousYears?: number | null;
  /** Row 32, entered positive, shown negative. */
  salaryRecharges?: number | null;
  /** Row 36, entered positive, shown negative. */
  otherCostRecharges?: number | null;
  /** Row 4 fallback, used only when Timesheet/RH hours are missing. */
  averageFte?: number | null;
  /** Row 5 (100 % manual). */
  orderIntake?: number | null;
  /** Row 22, signed, part of Gross Revenue 2. */
  normalization?: number | null;
  /** Row 44, entered positive, shown negative, below EBITDA. */
  extraordinaryCosts?: number | null;
  /** Row 45, below EBITDA. */
  extraordinaryRevenue?: number | null;
  /** Balance-sheet manual inputs (V171). Row 54. */
  wipClaimAtRisk?: number | null;
  /** Row 57. */
  payablesIco?: number | null;
  /** Row 58. */
  payablesVat?: number | null;
  /** Row 59. */
  payablesClaimAtRisk?: number | null;
  /** Row 61. */
  invoicesToReceive?: number | null;
}

export interface CreatePlPeriodRequest {
  paysId: number;
  periodYear: number;
  periodMonth: number;
}

// ── PlReport ──────────────────────────────────────────────────────────────────

/** `PlReport.status` — the F.08 submission/endorsement/acceptance workflow. */
export type PlReportStatus =
  | 'DRAFT' | 'SUBMITTED' | 'CD_ENDORSED' | 'GROUP_ACCEPTED'
  | 'AMENDMENT_REQUESTED' | 'SUPERSEDED';

export interface PlReportDto {
  id: number;
  paysId: number;
  periodYear: number;
  periodMonth: number;
  version: number;
  plPeriodId: number;
  status: PlReportStatus;
  submittedBy: number | null;
  submittedAt: string | null;
  cdEndorsedBy: number | null;
  cdEndorsedAt: string | null;
  groupAcceptedBy: number | null;
  groupAcceptedAt: string | null;
  previousVersionId: number | null;
  supersessionReason: string | null;
  reopenMethod: string | null;
  reopenRationale: string | null;
  createdAt: string;
  updatedAt: string | null;
  /** Archivé depuis la liste (V174) ; null = non archivé. */
  archivedAt?: string | null;
  archivedBy?: number | null;
  /** Chiffres du mois de CETTE version, valeurs personnalisées comprises (V174) ; null tant
   *  qu'ils n'ont pas été calculés — la liste reprend alors ceux de la période. */
  netRevenue?: number | null;
  grossRevenue2?: number | null;
  ebitda?: number | null;
  ebitdaPct?: number | null;
  /** Row 15 « Gross Revenue 1 » of the report month (2026-12-29). */
  grossRevenue1?: number | null;
  /** Row 38 « Total Costs » of the report month, POSITIVE (like `PlPeriod.totalOperatingCost`). */
  totalCosts?: number | null;
  figuresModified?: boolean;
  /** Last action on this version (activity log, 2026-12-29): who and when; null = none known. */
  lastEditedBy?: string | null;
  lastEditedAt?: string | null;
}

export interface PlReportLineDto {
  id: number;
  plReportId: number;
  catalogueLineId: number;
  catalogueLineCode: string;
  catalogueLineLabelFr: string;
  catalogueLineLabelEn: string;
  sortOrder: number;
  amountLocal: number;
  amountEur: number;
  budgetAmountLocal: number | null;
  /** Already ×100 — e.g. `12.34` means +12.34%. */
  variancePct: number | null;
  /** Montant système, avant valeurs personnalisées (V174) ; amountLocal = montant retenu. */
  systemAmountLocal?: number | null;
  modified?: boolean;
  /** Valeur personnalisée d'une ligne du Template alimentée par plusieurs lignes : répartie au prorata. */
  approximate?: boolean;
}

/** `GET /api/fact/pl-reports/{id}` — lines pre-sorted by `sortOrder` (REVENUE first). */
export interface PlReportDetailDto {
  report: PlReportDto;
  lines: PlReportLineDto[];
}

/** One row of the workbook's "Template" sheet, as the export computes it. */
export interface PlTemplateRowDto {
  /** Row number on the Template sheet. */
  excelRow: number;
  label: string;
  /** `PERCENT` values are already ×100; `BALANCE` is a stock (YTD = the month's balance). */
  style: 'LINE' | 'SUBTOTAL' | 'TOTAL' | 'PERCENT' | 'BALANCE' | 'COUNT';
  /** `null` when the report's own month could not be computed. */
  month: number | null;
  ytd: number | null;
  /** Montant de chaque mois, de janvier au mois du rapport (somme = `ytd`), pour convertir le YTD
   *  mois par mois au taux de chacun ; absent pour PERCENT, BALANCE, COUNT (ou ancien serveur). */
  monthly?: (number | null)[] | null;
}

/** `GET /api/fact/pl-reports/{id}/template` — Template sheet rows 11-42 + 52, month and YTD. */
export interface PlTemplateViewDto {
  reportId: number;
  periodYear: number;
  periodMonth: number;
  rows: PlTemplateRowDto[];
  excludedMonths: string[];
  /** Per catalogue line code, its amount for each month from January to the report's (index 0 =
   *  January, `null` = period not closed) — the recap's « Comparer avec ». Absent on an older server. */
  catalogueMonthly?: Record<string, (number | null)[]> | null;
  /** Lignes changées par des valeurs personnalisées, avec leurs valeurs système (V174). */
  modifiedRows?: PlModifiedRowDto[] | null;
  /** false : ancienne version dont les chiffres n'ont jamais été enregistrés (chiffres actuels du mois). */
  figuresSaved?: boolean;
  overrideCount?: number;
}

export interface PlModifiedRowDto {
  excelRow: number;
  systemMonth: number | null;
  systemYtd: number | null;
  systemMonthly?: (number | null)[] | null;
}

export type ReopenMethod = 'OPTION_1_VERSIONED' | 'OPTION_2_CONSUMED';

export interface ReopenReportRequest {
  method: ReopenMethod;
  rationale: string;
}

export interface RequestAmendmentRequest {
  reason: string;
}

// ── VarianceCommentary ───────────────────────────────────────────────────────

/** `null` for a per-line row; one of these four for the cross-cutting sections. */
export type VarianceSectionType = 'REVENUE' | 'COST' | 'EBITDA' | 'OTHER_NOTABLE';

export type VarianceCommentaryStatus = 'DRAFT' | 'UNDER_REVIEW';

export interface VarianceCommentaryDto {
  id: number;
  plReportId: number;
  catalogueLineId: number | null;
  sectionType: VarianceSectionType | null;
  varianceVsBudget: number | null;
  varianceVsPrior: number | null;
  narrative: string;
  aiDraftReference: string | null;
  authoredBy: number | null;
  reviewedBy: number | null;
  status: VarianceCommentaryStatus;
  /** Commentaire revu dont les chiffres ont changé depuis (V174) : à relire. */
  figuresChangedAfterReview?: boolean;
}

export interface UpdateCommentaryRequest {
  narrative: string;
}

// ── BudgetReference / BudgetLine ─────────────────────────────────────────────

export interface BudgetLineDto {
  id: number;
  catalogueLineId: number;
  month: number;
  amountLocal: number;
  currency: string;
}

/** DRAFT (modifiable) → SUBMITTED → APPROVED (définitif) ; renvoi = DRAFT. */
export type BudgetStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED';

/** Une cellule saisie, signe de l'onglet « Bud 26 EUR ». */
export interface BudgetRowAmountDto {
  rowCode: string;
  month: number;
  /** En EUR (nombre pour les FTE). */
  amount: number;
  /** Montant tapé et sa devise, s'il ne l'a pas été en EUR. */
  enteredAmount: number | null;
  enteredCurrency: string | null;
}

/** `amount` null = cellule vidée. */
export interface BudgetCellSave {
  rowCode: string;
  month: number;
  amount: number | null;
  /** Devise du montant tapé. */
  currency: string;
}

/** Un fichier de budget lu par le serveur, sans rien enregistrer. */
export interface BudgetImportDto {
  /** Devise des montants ; nulle si elle n'a pas pu être lue. */
  currency: string | null;
  /** Cellules choisies dans le fichier ; `amount` nul = vide. Aucune s'il y a des erreurs. */
  cells: { rowCode: string; month: number; amount: number | null; amountEur: number | null }[];
  /** Cellules remplies hors des lignes et mois choisis : non reprises. */
  ignored: number;
  /** Faux si le fichier ne dit pas de quel pays il est. */
  countryChecked: boolean;
  /** `cell` : « Tunisia Budget 2027!K36 », nul si l'erreur concerne tout le fichier. */
  errors: { cell: string | null; message: string }[];
}

export interface BudgetReferenceDto {
  id: number;
  paysId: number;
  year: number;
  version: number;
  loadedFrom: string;
  loadedBy: number | null;
  loadedAt: string;
  approvedBy: number | null;
  approvalDate: string | null;
  previousVersionId: number | null;
  /** Par ligne du catalogue P&L, dérivé de `rows` par le serveur (liste des rapports). */
  lines: BudgetLineDto[];
  status: BudgetStatus;
  submittedBy: number | null;
  submittedByName: string | null;
  submittedAt: string | null;
  approvedByName: string | null;
  cdApprovedAt: string | null;
  returnedByName: string | null;
  returnedAt: string | null;
  returnReason: string | null;
  rows: BudgetRowAmountDto[];
}

// ── SubmissionCalendar ───────────────────────────────────────────────────────

export interface SubmissionCalendarDto {
  id: number;
  year: number;
  month: number;
  submissionDeadline: string;
  setBy: number | null;
  setAt: string;
}

export interface UpsertSubmissionCalendarRequest {
  year: number;
  month: number;
  deadline: string;
}

/** One cost line still in the approval chain, returned in the 422 body of a refused period close
 *  (`blockingLines`) so the screen can link straight to its cost invoice. */
export interface PlCloseBlockingLine {
  costLineId: number;
  costInvoiceId: number | null;
  reference: string | null;
  status: string;
  statusLabel: string;
  netAmountLocal: number | null;
  currency: string | null;
  label: string | null;
}

// ── « Excel personnalisé » : grille du Template avec surcharges des mois clôturés ──────────

/** One month column of the custom Template grid (index 0 = January). */
export interface TemplateGridMonthDto {
  month: number;
  periodId: number | null;
  status: PlPeriodStatus | null;
}

/** A saved override of one value cell (month × Template row). */
export interface TemplateOverrideDto {
  month: number;
  excelRow: number;
  value: number;
  systemValueAtSave: number | null;
  comment: string | null;
  /** User id of the last writer; `authorName` is their full name (null if unknown). */
  author: number | null;
  authorName: string | null;
  at: string | null;
  /** The system value has changed since the override was saved. */
  stale: boolean;
}

/** One change of one cell, read back from the audit trail
 *  (`GET /pl-reports/{id}/template-overrides/history?month=&excelRow=`), newest first. */
export interface TemplateOverrideHistoryEntry {
  /** CREATED: first custom value · UPDATED: value or comment changed · REVERTED: back to system. */
  action: 'CREATED' | 'UPDATED' | 'REVERTED';
  value: number | null;
  previousValue: number | null;
  systemValue: number | null;
  comment: string | null;
  author: string | null;
  at: string | null;
}

export type PlActivityKind = 'VALUE' | 'STATUS' | 'COMMENT' | 'DOWNLOAD';

/**
 * `GET /pl-reports/{id}/activity` -- one event of the « Activité » timeline, newest first.
 * VALUE: CREATED | UPDATED | REVERTED (month, excelRow, value, previousValue, comment) ·
 * STATUS: GENERATED | SUBMITTED | ENDORSED | ACCEPTED | AMENDMENT_REQUESTED (detail = reason) | REOPENED ·
 * COMMENT: UPDATED (commentaryId, comment = new text) | GENERATED ·
 * DOWNLOAD: SYSTEM | CUSTOM.
 */
export interface PlReportActivityEntry {
  kind: PlActivityKind;
  action: string;
  at: string | null;
  author: string | null;
  month: number | null;
  excelRow: number | null;
  value: number | null;
  previousValue: number | null;
  comment: string | null;
  commentaryId: number | null;
  detail: string | null;
  /** The month's version the event belongs to (logged on, or current at that time). */
  version?: number | null;
  reportId?: number | null;
}

/** `POST /pl-reports/{id}/restore-version/{sourceId}`: the new version and the custom values put back. */
export interface RestoreVersionResult {
  report: PlReportDto;
  /** Months whose custom values became the restored version's. */
  changedMonths: number[];
  /** Earlier months left as they are: their own report is already submitted. */
  skippedMonths: number[];
}

/** Where the grid's custom values come from: the month now, or the version's own saved ones. */
export type TemplateValuesSource = 'LIVE' | 'SNAPSHOT' | 'SNAPSHOT_OWN_MONTH';

/** `GET /pl-reports/{id}/template-grid` -- the grid carries SYSTEM values only; overrides are
 *  separate and applied client-side as edits. */
export interface TemplateGridDto {
  reportId: number;
  year: number;
  reportMonth: number;
  months: TemplateGridMonthDto[];
  rows: GridRow[];
  refs: Record<string, number>;
  overrides: TemplateOverrideDto[];
  canEdit: boolean;
  /** LIVE: an editable report (or an old version never saved); SNAPSHOT*: the version's own values. */
  valuesSource?: TemplateValuesSource;
  valuesVersion?: number | null;
}

/** One change of `PUT /pl-reports/{id}/template-overrides`; `value: null` = back to system. */
export interface TemplateOverrideChange {
  month: number;
  excelRow: number;
  value: number | null;
  comment: string | null;
}

export type WorkbookVersion = 'system' | 'custom';

/** A month of the P&L page's export (`GET /pl-periods/export-year/months`). */
export interface ExportMonthDto {
  month: number;
  /** Custom values of the month: 0 = nothing to choose, it is exported in system values. */
  customCount: number;
}
