import { describe, it, expect } from 'vitest';
import { evaluate, recalc, GridRow, GridCell } from './template-formula';

const L = (m: Record<string, number | null>) => (a: string) => (a in m ? m[a] : null);

describe('evaluate', () => {
  it('SUM over range with blank', () => {
    expect(evaluate('=SUM(G11:G13)', L({ G11: 1, G13: 3 }))).toBe(4);
  });
  it('IFERROR div by zero', () => {
    expect(evaluate('IFERROR(G1/G2,0)', L({ G1: 5, G2: 0 }))).toBe(0);
    expect(evaluate('IFERROR(G1/G2,0)', L({ G1: 6, G2: 3 }))).toBe(2);
  });
  it('nested ROUND(SUM*0.05,2)', () => {
    expect(evaluate('ROUND(SUM(A1:A2)*0.05,2)', L({ A1: 10.1, A2: 20 }))).toBe(1.51);
    expect(evaluate('ROUND(-2.5,0)', L({}))).toBe(-3);
    expect(evaluate('ROUND(1.005,2)', L({}))).toBe(1.01);
  });
  it('unary minus and ABS', () => {
    expect(evaluate('-G1+ABS(G2)', L({ G1: 4, G2: -10 }))).toBe(6);
  });
  it('precedence and parens, $ refs', () => {
    expect(evaluate('2+3*(1+$a$1)', L({ A1: 1 }))).toBe(8);
  });
  it('AVERAGE ignores blanks; empty is error', () => {
    expect(evaluate('AVERAGE(A1:A3)', L({ A1: 2, A3: 4 }))).toBe(3);
    expect(evaluate('AVERAGE(A1:A3)', L({}))).toBeNull();
    expect(evaluate('IFERROR(AVERAGE(A1:A3),7)', L({}))).toBe(7);
  });
  it('EBITDA (HT) rows: HT adjustment as a numeric literal (spec 2026-12-29)', () => {
    const g = L({ E29: 100, E38: -60, E40: 27.5, E24: 150 });
    expect(evaluate('=E29+E38-12.5', g)).toBeCloseTo(27.5, 9);
    expect(evaluate('=E29+E38+12.5', g)).toBeCloseTo(52.5, 9);
    expect(evaluate('=E29+E38+-12.5', g)).toBeCloseTo(27.5, 9);
    expect(evaluate('=IFERROR(E40/(E24-100),0)', g)).toBeCloseTo(0.55, 9);
    expect(evaluate('=IFERROR(E40/(E24+-150),0)', g)).toBe(0);
    expect(evaluate('=IFERROR(E40/(E24+50.25),0)', g)).toBeCloseTo(27.5 / 200.25, 9);
  });
  it('unsupported -> null', () => {
    expect(evaluate('VLOOKUP(A1,B1:C2,2)', L({}))).toBeNull();
    expect(evaluate('Sheet2!A1', L({}))).toBeNull();
    expect(evaluate('IFERROR(Sheet2!A1,0)', L({}))).toBeNull();
    expect(evaluate('A1>1', L({}))).toBeNull();
  });
});

describe('recalc', () => {
  const cell = (address: string, value: number | null, formula: string | null = null, editable = !formula): GridCell =>
    ({ address, value, formula, editable });
  const row = (n: number, c: GridCell): GridRow => ({ excelRow: n, label: '', bold: false, months: [c], ytd: null });
  const rows = [
    row(11, cell('G11', 10)), row(12, cell('G12', 20)), row(13, cell('G13', null)),
    row(15, cell('G15', 30, 'SUM(G11:G13)')),
    row(18, cell('G18', 5)),
    row(20, cell('G20', 25, 'G15-G18')),
    row(21, cell('G21', 9, 'VLOOKUP(A1,B1:C2,2)')),
  ];
  it('chains and reports uncomputed', () => {
    const r = recalc(rows, {}, { G11: 110 });
    expect(r.values.get('G15')).toBe(130);
    expect(r.values.get('G20')).toBe(125);
    expect(r.values.get('G21')).toBe(9);
    expect([...r.uncomputed]).toEqual(['G21']);
    expect(rows[0].months[0].value).toBe(10);
  });
  it('refs + blank edit', () => {
    const r = recalc(rows, { G18: 1 }, { G12: null });
    expect(r.values.get('G15')).toBe(10);
  });
});
