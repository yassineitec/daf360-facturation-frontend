/**
 * Les lignes du budget : exactement celles de l'onglet « Bud 26 EUR » du classeur P&L (mêmes
 * numéros, même ordre, mêmes formules ; libellés traduits). Les coûts sont négatifs, comme dans Excel.
 *
 * Les deux lignes de refacturations viennent du fichier de budget du Groupe (Budget 2027) ; l'onglet ne
 * les a pas, l'export les ajoute en dessous (37 et 38).
 *
 * Miroir de `BudgetSheetRow` (facturation-service) pour les lignes saisies ; les lignes
 * calculées ne sont jamais envoyées au serveur.
 */
export type BudgetRowKind = 'money' | 'count' | 'percent';

export interface BudgetSheetRowDef {
  /** Numéro de ligne dans l'onglet. */
  excelRow: number;
  /** Libellé : `REPORTING.BUDGET.ROWS.<code>`. */
  code: string;
  /** Rubrique affichée au-dessus de la ligne quand elle commence : `REPORTING.BUDGET.SECTIONS.<clé>`. */
  section?: string;
  /** Sous-poste, affiché en retrait. */
  indent?: boolean;
  kind: BudgetRowKind;
  /** Signe exigé pour une ligne saisie. */
  sign?: 'positive' | 'negative';
  /** Ligne calculée (lecture seule). */
  computed?: boolean;
}

export const BUDGET_SHEET_ROWS: readonly BudgetSheetRowDef[] = [
  { excelRow: 2,  code: 'AVG_FTE', section: 'KPI', kind: 'count', sign: 'positive' },
  { excelRow: 3,  code: 'ORDER_INTAKE', kind: 'money' },
  { excelRow: 4,  code: 'PROD_FTE', section: 'INCOME', kind: 'count', sign: 'positive' },
  { excelRow: 5,  code: 'NONPROD_FTE', kind: 'count', sign: 'positive' },
  { excelRow: 6,  code: 'INVOICED', kind: 'money' },
  { excelRow: 7,  code: 'WIP_PREVIOUS_YEARS', kind: 'money' },
  { excelRow: 8,  code: 'WIP', kind: 'money' },
  { excelRow: 9,  code: 'GROSS_REVENUE_1', kind: 'money', computed: true },
  { excelRow: 10, code: 'COMMITTED', indent: true, kind: 'money' },
  { excelRow: 11, code: 'PIPELINE', indent: true, kind: 'money' },
  { excelRow: 12, code: 'TO_BID', indent: true, kind: 'money' },
  { excelRow: 13, code: 'INTERSEDE_IN', section: 'INTERNAL_COGS', kind: 'money', sign: 'positive' },
  { excelRow: 14, code: 'INTERSEDE_OUT', kind: 'money', sign: 'negative' },
  { excelRow: 15, code: 'INTERCO_IN', kind: 'money', sign: 'positive' },
  { excelRow: 16, code: 'INTERCO_OUT', kind: 'money', sign: 'negative' },
  { excelRow: 17, code: 'NORMALIZATION', kind: 'money' },
  { excelRow: 18, code: 'GROSS_REVENUE_2', kind: 'money', computed: true },
  { excelRow: 19, code: 'MATERIAL_ENERGY', section: 'EXTERNAL_COGS', kind: 'money', sign: 'negative' },
  { excelRow: 20, code: 'SUBCONTRACTORS', kind: 'money', sign: 'negative' },
  { excelRow: 21, code: 'NET_REVENUE', kind: 'money', computed: true },
  { excelRow: 22, code: 'SALARY', kind: 'money', computed: true },
  { excelRow: 37, code: 'SALARY_RECHARGES', indent: true, kind: 'money' },
  { excelRow: 23, code: 'PROD_SALARY', indent: true, kind: 'money', sign: 'negative' },
  { excelRow: 24, code: 'NONPROD_SALARY', indent: true, kind: 'money', sign: 'negative' },
  { excelRow: 25, code: 'HQ_COST', section: 'OTHER_COSTS', kind: 'money', computed: true },
  { excelRow: 26, code: 'RENT', kind: 'money', sign: 'negative' },
  { excelRow: 27, code: 'CONSULTING', kind: 'money', sign: 'negative' },
  { excelRow: 28, code: 'IT', kind: 'money', sign: 'negative' },
  { excelRow: 29, code: 'MARKETING', kind: 'money', sign: 'negative' },
  { excelRow: 30, code: 'INSURANCE', kind: 'money', sign: 'negative' },
  { excelRow: 31, code: 'TRAVEL', kind: 'money', sign: 'negative' },
  { excelRow: 38, code: 'OTHER_COST_RECHARGES', kind: 'money' },
  { excelRow: 32, code: 'OTHER_COSTS', kind: 'money', sign: 'negative' },
  { excelRow: 33, code: 'TOTAL_COSTS', kind: 'money', computed: true },
  { excelRow: 34, code: 'EBITDA', kind: 'money', computed: true },
  { excelRow: 35, code: 'EBITDA_PCT', kind: 'percent', computed: true },
  { excelRow: 36, code: 'BONDS', section: 'BONDS', kind: 'money' },
];

/** 12 mois par code de ligne ; null = cellule vide. */
export type BudgetCells = Record<string, (number | null)[]>;

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

export function emptyCells(): BudgetCells {
  const out: BudgetCells = {};
  for (const r of BUDGET_SHEET_ROWS) if (!r.computed) out[r.code] = new Array<number | null>(12).fill(null);
  return out;
}

/** Les lignes saisies plus les lignes calculées, avec les formules de l'onglet. */
export function withComputedRows(cells: BudgetCells): BudgetCells {
  const out: BudgetCells = { ...cells };
  const set = (code: string, f: (m: number) => number | null) => {
    out[code] = Array.from({ length: 12 }, (_, m) => {
      const v = f(m);
      return v == null ? null : v;
    });
  };
  const sum = (codes: string[]) => (m: number) =>
    round3(codes.reduce((acc, c) => acc + (out[c]?.[m] ?? 0), 0));

  set('GROSS_REVENUE_1', sum(['INVOICED', 'WIP_PREVIOUS_YEARS', 'WIP']));
  set('GROSS_REVENUE_2', sum(['GROSS_REVENUE_1', 'INTERSEDE_IN', 'INTERSEDE_OUT', 'INTERCO_IN', 'INTERCO_OUT', 'NORMALIZATION']));
  set('NET_REVENUE',     sum(['GROSS_REVENUE_2', 'MATERIAL_ENERGY', 'SUBCONTRACTORS']));
  set('SALARY',          sum(['SALARY_RECHARGES', 'PROD_SALARY', 'NONPROD_SALARY']));
  // « + 0 » : pas de « -0 » quand le chiffre d'affaires est nul.
  set('HQ_COST',         m => round3((out['GROSS_REVENUE_2'][m] ?? 0) * -0.05) + 0);
  set('TOTAL_COSTS',     sum(['SALARY', 'HQ_COST', 'RENT', 'CONSULTING', 'IT', 'MARKETING', 'INSURANCE', 'TRAVEL', 'OTHER_COST_RECHARGES', 'OTHER_COSTS']));
  set('EBITDA',          sum(['NET_REVENUE', 'TOTAL_COSTS']));
  set('EBITDA_PCT',      m => ratio(out['EBITDA'][m], out['GROSS_REVENUE_2'][m]));
  return out;
}

function ratio(a: number | null, b: number | null): number | null {
  return a == null || !b ? null : a / b;
}

/**
 * Colonne YTD de l'onglet : somme des mois, moyenne des mois remplis pour les FTE, EBITDA / Gross
 * Revenue 2 pour le %. Rien pour Bonds : l'onglet n'a pas de total sur cette ligne.
 */
export function yearValue(row: BudgetSheetRowDef, all: BudgetCells): number | null {
  if (row.code === 'BONDS') return null;
  if (row.kind === 'percent') return ratio(total(all['EBITDA']), total(all['GROSS_REVENUE_2']));
  const t = total(all[row.code]);
  if (row.kind !== 'count' || t == null) return t;
  return t / all[row.code].filter(v => v != null).length;
}

export function total(values: readonly (number | null)[] | undefined): number | null {
  const filled = (values ?? []).filter((v): v is number => v != null);
  return filled.length ? round3(filled.reduce((a, b) => a + b, 0)) : null;
}

export function hasWrongSign(row: BudgetSheetRowDef, value: number | null): boolean {
  if (value == null) return false;
  return row.sign === 'negative' ? value > 0 : row.sign === 'positive' ? value < 0 : false;
}
