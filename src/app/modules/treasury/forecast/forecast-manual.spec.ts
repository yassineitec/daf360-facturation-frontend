import { cellKey, parseAmount, toEntries } from './forecast-manual';
import type { ManualEntry } from './forecast.model';

const e = (lineCode: string, month: number, amount: number | null, comment: string | null = null): ManualEntry =>
  ({ year: 2027, month, lineCode, amount, comment });

describe('parseAmount', () => {
  it('reads plain, spaced and comma numbers; empty or invalid = null', () => {
    expect(parseAmount('1250')).toBe(1250);
    expect(parseAmount('1 250,5')).toBe(1250.5);
    expect(parseAmount('-30.125')).toBe(-30.125);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('  ')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount(42)).toBe(42);
  });
});

describe('cellKey', () => {
  it('is line + AAAA-MM', () => {
    expect(cellKey('OUT_RENT', 2027, 1)).toBe('OUT_RENT|2027-01');
  });
});

describe('toEntries', () => {
  it('keeps the last value per key', () => {
    const out = toEntries([e('OUT_RENT', 1, 10), e('OUT_RENT', 2, 5), e('OUT_RENT', 1, 30)]);
    expect(out).toEqual([e('OUT_RENT', 1, 30), e('OUT_RENT', 2, 5)]);
  });

  it('sends null when a cell is cleared (deletion of an existing entry)', () => {
    const original = () => ({ amount: 30, comment: 'loyer' });
    const out = toEntries([e('OUT_RENT', 1, NaN)], original);
    expect(out).toEqual([e('OUT_RENT', 1, null, null)]);
  });

  it('drops edits that end equal to the saved value, and clears of empty cells', () => {
    const saved: Record<string, { amount: number | null; comment: string | null }> = {
      [cellKey('OUT_RENT', 2027, 1)]: { amount: 30, comment: 'loyer' },
    };
    const original = (x: ManualEntry) => saved[cellKey(x.lineCode, x.year, x.month)];
    const out = toEntries([
      e('OUT_RENT', 1, 99, 'loyer'), e('OUT_RENT', 1, 30, ' loyer '),   // revenu à la valeur enregistrée
      e('OUT_IT', 1, null),                                              // vidé alors que rien n'était saisi
      e('OUT_IT', 2, 12, '   '),                                         // commentaire blanc → null
    ], original);
    expect(out).toEqual([e('OUT_IT', 2, 12, null)]);
  });

  it('keeps a comment-only change on an existing entry', () => {
    const original = () => ({ amount: 30, comment: 'old' });
    expect(toEntries([e('OUT_RENT', 1, 30, 'new')], original)).toEqual([e('OUT_RENT', 1, 30, 'new')]);
  });
});
