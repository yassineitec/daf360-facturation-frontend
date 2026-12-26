import { buildStatementTree, STATEMENT_LAYOUT } from './forecast-tree';
import { fmtAmount, fmtCompact, monthLabel } from './forecast-format';

const line = (code: string, section: string, group: string, values: number[]) =>
  ({ code, section, group, label: code, direction: 'IN', auto: true, order: 0, values,
     manual: values.map(() => null), comments: values.map(() => null) });

describe('buildStatementTree', () => {
  it('groups Excel lines under template groups, sums groups, hides empty IC entities', () => {
    const lines = [
      line('IN_INVOICES', 'IN_TP', 'TP_IN_INVOICES', [10, 20]),
      line('IN_WIP', 'IN_TP', 'TP_IN_WIP', [1, 2]),
      line('IN_IC:ARX_EGYPT', 'IN_IC', 'IC_IN', [5, 0]),
      line('IN_IC:SERS', 'IN_IC', 'IC_IN', [0, 0]),
    ];
    const tree = buildStatementTree(lines as any, 2, { showEmpty: false });
    const cashIn = tree.find(n => n.id === 'CASH_IN')!;
    expect(cashIn.values).toEqual([16, 22]);
    const tp = cashIn.children!.find(n => n.id === 'IN_TP')!;
    expect(tp.values).toEqual([11, 22]);
    const ic = cashIn.children!.find(n => n.id === 'IC_IN')!;
    expect(ic.children!.map(c => c.id)).toEqual(['IN_IC:ARX_EGYPT']);
  });

  it('keeps empty IC entities when showEmpty, and an entity with only a manual entry', () => {
    const sers = { ...line('IN_IC:SERS', 'IN_IC', 'IC_IN', [0, 0]), manual: [null, 0] };
    const lines = [line('IN_IC:ARX_EGYPT', 'IN_IC', 'IC_IN', [0, 0]), sers];
    const hidden = buildStatementTree(lines as any, 2, { showEmpty: false });
    expect(hidden[0].children![1].children!.map(c => c.id)).toEqual(['IN_IC:SERS']);
    const shown = buildStatementTree(lines as any, 2, { showEmpty: true });
    expect(shown[0].children![1].children!.length).toBe(2);
  });

  it('orders leaves by catalogue order and treats null values as 0', () => {
    const a = { ...line('IN_OTHER', 'IN_TP', 'TP_IN_OTHER', [1, 1]), order: 7 };
    const b = { ...line('IN_ADVANCE', 'IN_TP', 'TP_IN_OTHER', [null as any, 2]), order: 5 };
    const tree = buildStatementTree([a, b] as any, 2, { showEmpty: false });
    const other = tree[0].children![0].children!.find(n => n.id === 'TP_IN_OTHER')!;
    expect(other.children!.map(c => c.id)).toEqual(['IN_ADVANCE', 'IN_OTHER']);
    expect(other.values).toEqual([1, 3]);
    expect(other.children![0].manualMask).toEqual([false, false]);
  });

  it('layout lists every template group exactly once', () => {
    const ids = STATEMENT_LAYOUT.flatMap(s => s.groups.map(g => g.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('forecast-format', () => {
  const nbsp = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

  it('fmtAmount (whole) groups thousands, suffixes the symbol, optional sign', () => {
    const w = { whole: true };
    expect(nbsp(fmtAmount(1250000, 'EUR', w))).toBe('1 250 000 €');
    expect(nbsp(fmtAmount(680000, 'EUR', { ...w, sign: true }))).toBe('+680 000 €');
    expect(nbsp(fmtAmount(-150000, 'EUR', { ...w, sign: true }))).toBe('-150 000 €');
    expect(nbsp(fmtAmount(0, 'EUR', { ...w, sign: true }))).toBe('0 €');
    expect(nbsp(fmtAmount(1000, 'USD', w))).toBe('1 000 $US');
    expect(nbsp(fmtAmount(1000, 'TND', w))).toBe('1 000 TND');
    expect(fmtAmount(null, 'EUR')).toBe('—');
  });

  it('fmtAmount uses the currency decimals by default, like the displayCurrency pipe', () => {
    expect(nbsp(fmtAmount(1250.5, 'EUR'))).toBe('1 250,50 €');
    expect(nbsp(fmtAmount(1000, 'TND'))).toBe('1 000,000 TND');
    expect(nbsp(fmtAmount(-42, 'EUR', { approx: true }))).toBe('≈ -42,00 €');
    expect(nbsp(fmtAmount(1000, 'IHE', { whole: true }))).toBe('1 000 IHE');
  });

  it('fmtCompact abbreviates', () => {
    expect(fmtCompact(1250000)).toBe('1.25M');
    expect(fmtCompact(680000)).toBe('680k');
    expect(fmtCompact(-150000)).toBe('-150k');
    expect(fmtCompact(950)).toBe('950');
    expect(fmtCompact(null)).toBe('—');
  });

  it('monthLabel renders short upper-case month + year', () => {
    expect(monthLabel('2026-12', 'fr-FR')).toBe('DÉC 2026');
    expect(monthLabel('2027-01', 'en-GB')).toBe('JAN 2027');
    expect(monthLabel('2027-02', 'fr-FR')).toBe('FÉV 2027');
  });
});
