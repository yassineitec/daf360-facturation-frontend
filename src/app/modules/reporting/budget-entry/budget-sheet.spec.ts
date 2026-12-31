import { BUDGET_SHEET_ROWS, emptyCells, hasWrongSign, withComputedRows, yearValue } from './budget-sheet';

const row = (code: string) => BUDGET_SHEET_ROWS.find(r => r.code === code)!;

describe('budget-sheet', () => {
  /** Janvier de l'onglet « Bud 26 EUR » du fichier de référence (colonne D). */
  const january = () => {
    const c = emptyCells();
    const set = (code: string, v: number) => { c[code][0] = v; };
    set('INVOICED', 185000); set('INTERCO_IN', 280000); set('INTERCO_OUT', -30000);
    set('MATERIAL_ENERGY', -5000); set('SUBCONTRACTORS', -70000);
    set('PROD_SALARY', -195040); set('NONPROD_SALARY', -16960); set('OTHER_COSTS', -95000);
    return c;
  };

  it('has the 35 rows of the sheet, in order, plus the two recharges', () => {
    expect(BUDGET_SHEET_ROWS.map(r => r.excelRow).filter(n => n <= 36)).toEqual(Array.from({ length: 35 }, (_, i) => i + 2));
  });

  it('gives the same results as the reference sheet', () => {
    const all = withComputedRows(january());
    expect(all['GROSS_REVENUE_1'][0]).toBe(185000);
    expect(all['GROSS_REVENUE_2'][0]).toBe(435000);
    expect(all['NET_REVENUE'][0]).toBe(360000);
    expect(all['SALARY'][0]).toBe(-212000);
    expect(all['HQ_COST'][0]).toBe(-21750);
    expect(all['TOTAL_COSTS'][0]).toBe(-328750);
    expect(all['EBITDA'][0]).toBe(31250);
    expect(all['EBITDA_PCT'][0]).toBeCloseTo(0.0718390804, 9);
  });

  it('counts the recharges in the salary and total costs', () => {
    const c = january();
    c['SALARY_RECHARGES'][0] = -1000; c['OTHER_COST_RECHARGES'][0] = 250;
    const all = withComputedRows(c);
    expect(all['SALARY'][0]).toBe(-213000);
    expect(all['TOTAL_COSTS'][0]).toBe(-329500);
    expect(all['EBITDA'][0]).toBe(30500);
  });

  it('sums the year, averages the FTEs over the filled months, and leaves Bonds without a total', () => {
    const c = january();
    c['INVOICED'][1] = 15000;
    c['AVG_FTE'][0] = 100; c['AVG_FTE'][1] = 110;
    c['BONDS'][0] = 5;
    const all = withComputedRows(c);
    expect(yearValue(row('INVOICED'), all)).toBe(200000);
    expect(yearValue(row('AVG_FTE'), all)).toBe(105);
    expect(yearValue(row('BONDS'), all)).toBeNull();
  });

  it('has no percentage without revenue', () => {
    const all = withComputedRows(emptyCells());
    expect(all['EBITDA_PCT'][0]).toBeNull();
    expect(Object.is(all['HQ_COST'][0], -0)).toBe(false);
  });

  it('refuses a positive cost and a negative incoming amount', () => {
    expect(hasWrongSign(row('RENT'), 10)).toBe(true);
    expect(hasWrongSign(row('INTERCO_IN'), -1)).toBe(true);
    expect(hasWrongSign(row('RENT'), 0)).toBe(false);
    expect(hasWrongSign(row('WIP'), -10)).toBe(false);
  });
});
