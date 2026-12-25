/**
 * The sections of the workbook's « Template » sheet (merged cells of column B) and their
 * groups (column D), by excel row. Shared by the report's « Template » tab (editable statement)
 * and the « Réserve » tab (read-only statement), so both read the sheet the same way.
 */

export type TplSectionId = 'kpis' | 'income' | 'assets' | 'liabilities' | 'cash';

/**
 * How a group of the sheet reads in the statement:
 * - `group` — a header (the column-D label, collapsible) with its lines indented under it;
 * - `lead`  — the group's first row IS its total (« Total Receivables »), the « of which » rows
 *             indented under it (balance sheet);
 * - `total` — a cascade subtotal (GR1, GR2, Net Revenue, Total Costs, EBITDA): a coloured band;
 * - `line`  — a lone row outside any group (Normalization).
 */
export type TplGroupKind = 'group' | 'lead' | 'total' | 'line';

export interface TplGroupDef {
  /** Suffixe i18n `REPORTING.DETAIL.SECTIONS.GROUP.<key>` (titre d'en-tête de groupe). */
  key: string;
  kind: TplGroupKind;
  rows: number[];
}

export interface TplSectionDef {
  id: TplSectionId;
  icon: string;
  /** `tiles`: a few headline figures (KPIs, cash-in); `statement`: the P&L / balance table. */
  layout: 'tiles' | 'statement';
  groups: TplGroupDef[];
}

export const TEMPLATE_SECTIONS: TplSectionDef[] = [
  { id: 'kpis', icon: 'speed', layout: 'tiles', groups: [
    { key: 'KPIS', kind: 'line', rows: [4, 5, 6, 7, 8] },
  ] },
  { id: 'income', icon: 'receipt_long', layout: 'statement', groups: [
    { key: 'THIRD_PARTY',   kind: 'group', rows: [11, 12, 13] },
    { key: 'GR1',           kind: 'total', rows: [15] },
    { key: 'INTERNAL_COGS', kind: 'group', rows: [17, 18, 19, 20] },
    { key: 'NORMALIZATION', kind: 'line',  rows: [22] },
    { key: 'GR2',           kind: 'total', rows: [24] },
    { key: 'EXTERNAL_COGS', kind: 'group', rows: [26, 27] },
    { key: 'NET_REVENUE',   kind: 'total', rows: [29] },
    { key: 'SALARY',        kind: 'group', rows: [31, 32] },
    { key: 'OTHER_COSTS',   kind: 'group', rows: [34, 35, 36] },
    { key: 'TOTAL_COSTS',   kind: 'total', rows: [38] },
    { key: 'EBITDA',        kind: 'total', rows: [40, 42] },
    { key: 'EXTRAORDINARY', kind: 'group', rows: [44, 45] },
  ] },
  { id: 'assets', icon: 'account_balance', layout: 'statement', groups: [
    { key: 'RECEIVABLES', kind: 'lead', rows: [47, 48, 49, 50] },
    { key: 'WIP',         kind: 'lead', rows: [52, 53, 54] },
  ] },
  { id: 'liabilities', icon: 'request_quote', layout: 'statement', groups: [
    { key: 'PAYABLES',   kind: 'lead', rows: [56, 57, 58, 59] },
    { key: 'TO_RECEIVE', kind: 'lead', rows: [61, 62, 63] },
  ] },
  // `point_of_sale`, never `savings` (the piggy bank is banned from the app).
  { id: 'cash', icon: 'point_of_sale', layout: 'tiles', groups: [
    { key: 'CASH_IN', kind: 'line', rows: [65] },
  ] },
];

/** Excel's accounting format: a negative amount in parentheses, without its minus sign. */
export function accountingFormat(formatted: string, negative: boolean): string {
  if (!negative) return formatted;
  return `(${formatted.replace(/[-−‐]/, '').trim()})`;
}
