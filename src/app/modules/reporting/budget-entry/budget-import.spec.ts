import { BudgetImportDto } from '../pl-reporting.model';
import { TypedCells, applyImport, emptyTyped } from './budget-import';

const file = (cells: [string, number, number | null, number | null][], currency = 'EUR'): BudgetImportDto => ({
  currency, ignored: 0, countryChecked: true, errors: [],
  cells: cells.map(([rowCode, month, amount, amountEur]) => ({ rowCode, month, amount, amountEur })),
});

/** Facturé janvier : 400 TND (100 EUR) ; Loyers mars : -50 EUR. */
const grid = (): TypedCells => {
  const t = emptyTyped();
  t['INVOICED'][0] = { amount: 400, currency: 'TND', eur: 100 };
  t['RENT'][2] = { amount: -50, currency: 'EUR', eur: -50 };
  return t;
};

describe('budget-import', () => {
  it('counts new, changed and emptied cells, and touches nothing else', () => {
    const now = grid();
    const { cells, summary } = applyImport(now, now, file([['INVOICED', 1, 500, 125], ['INVOICED', 2, 10, 2.5], ['RENT', 3, null, null]], 'TND'));
    expect(summary).toEqual({ added: 1, changed: 1, emptied: 1 });
    expect(cells['INVOICED'][0]).toEqual({ amount: 500, currency: 'TND', eur: 125 });
    expect(cells['RENT'][2]).toBeNull();
    expect(now['INVOICED'][0]?.amount).toBe(400);
  });

  it('keeps the typed amount when the file has the same one in another currency', () => {
    const now = grid();
    const { cells, summary } = applyImport(now, now, file([['INVOICED', 1, 100.01, 100.01], ['RENT', 4, 0, 0]]));
    expect(summary).toEqual({ added: 0, changed: 0, emptied: 0 });
    expect(cells['INVOICED'][0]).toBe(now['INVOICED'][0]);
    expect(cells['RENT'][3]).toBeNull();
  });

  it('sees a one-cent change in the same currency', () => {
    const now = grid();
    expect(applyImport(now, now, file([['INVOICED', 1, 400.01, 100]], 'TND')).summary.changed).toBe(1);
  });

  it('is no longer a change when the file brings back the saved amount', () => {
    const saved = grid(), now = grid();
    now['RENT'][2] = { amount: -80, currency: 'EUR', eur: -80 };
    const { cells } = applyImport(now, saved, file([['RENT', 3, -50, -50]]));
    expect(cells['RENT'][2]).toBe(saved['RENT'][2]);
  });

  it('never gives a currency to FTE', () => {
    const { cells } = applyImport(emptyTyped(), emptyTyped(), file([['AVG_FTE', 1, 12, 12]], 'TND'));
    expect(cells['AVG_FTE'][0]).toEqual({ amount: 12, currency: 'EUR', eur: 12 });
  });
});
