import type { UnmatchedAgingBucket, UnmatchedSummaryDto } from '../payment.model';
import {
  MIN_VISIBLE_BAR_PCT, UNMATCHED_AGING_CODES, agingRange, currencyBreakdown, showCurrencyBreakdown, unmatchedAgingView,
} from './unmatched-aging.logic';

/** Montants fictifs. */
const legacy = (over: Partial<UnmatchedSummaryDto> = {}): UnmatchedSummaryDto => ({
  totalUnmatchedAmount: 0, devise: 'EUR',
  bucket0_30: { count: 0, montant: 0 }, bucket31_60: { count: 0, montant: 0 },
  bucket61_90: { count: 0, montant: 0 }, bucket90plus: { count: 0, montant: 0 },
  ...over,
});

const bucket = (code: string, minDays: number, maxDays: number | null, count: number, montant: number,
                byCurrency: UnmatchedAgingBucket['byCurrency'] = []): UnmatchedAgingBucket =>
  ({ code, minDays, maxDays, count, montant, byCurrency });

const fineSummary = (): UnmatchedSummaryDto => legacy({
  totalUnmatchedAmount: 4600, devise: 'TND', asOf: '2026-12-30', totalCount: 8, oldestDays: 120, fxApproximate: true,
  agingBuckets: [
    bucket('90+', 91, null, 1, 300, [{ currency: 'TND', count: 1, amount: 300 }]),
    bucket('0-7', 0, 7, 4, 2000, [{ currency: 'TND', count: 4, amount: 2000 }]),
    bucket('8-30', 8, 30, 2, 1500, [{ currency: 'eur', count: 1, amount: 100 }, { currency: 'TND', count: 1, amount: 1170 }]),
    bucket('31-60', 31, 60, 0, 0),
    bucket('61-90', 61, 90, 1, 800, [{ currency: 'EUR', count: 1, amount: 250 }]),
  ],
});

describe('unmatched-aging.logic — ranges', () => {
  it('labels a bounded range and the open last range', () => {
    expect(agingRange(8, 30)).toEqual({ labelKey: 'PAYMENTS.RECON.AGING.RANGE', labelParams: { min: 8, max: 30 } });
    expect(agingRange(0, 7)).toEqual({ labelKey: 'PAYMENTS.RECON.AGING.RANGE', labelParams: { min: 0, max: 7 } });
    expect(agingRange(91, null)).toEqual({ labelKey: 'PAYMENTS.RECON.AGING.OPEN', labelParams: { after: 90 } });
    expect(agingRange(0, null)).toEqual({ labelKey: 'PAYMENTS.RECON.AGING.OPEN', labelParams: { after: 0 } });
  });
});

describe('unmatched-aging.logic — per-currency amounts', () => {
  it('groups by upper-case code, sorts, skips lines without currency', () => {
    expect(currencyBreakdown([
      { currency: 'tnd', count: 1, amount: 10 }, { currency: 'EUR', count: 2, amount: 5 },
      { currency: 'TND', count: 1, amount: 2.5 }, { currency: ' ', count: 9, amount: 9 }, null as never,
    ])).toEqual([{ currency: 'EUR', count: 2, amount: 5 }, { currency: 'TND', count: 2, amount: 12.5 }]);
    expect(currencyBreakdown(null)).toEqual([]);
  });

  it('shows the breakdown only when it adds something', () => {
    expect(showCurrencyBreakdown([{ currency: 'TND', count: 1, amount: 1 }], 'TND')).toBe(false);
    expect(showCurrencyBreakdown([{ currency: 'EUR', count: 1, amount: 1 }], 'tnd')).toBe(true);
    expect(showCurrencyBreakdown([{ currency: 'EUR', count: 1, amount: 1 }, { currency: 'TND', count: 1, amount: 1 }], 'TND')).toBe(true);
    expect(showCurrencyBreakdown([], 'TND')).toBe(false);
  });
});

describe('unmatched-aging.logic — bucket rendering', () => {
  it('renders the 5 buckets in screen order with their tone, whatever the server order', () => {
    const v = unmatchedAgingView(fineSummary())!;
    expect(UNMATCHED_AGING_CODES).toEqual(['0-7', '8-30', '31-60', '61-90', '90+']);
    expect(v.kind).toBe('fine');
    expect(v.rows.map(r => r.code)).toEqual(['0-7', '8-30', '31-60', '61-90', '90+']);
    expect(v.rows.map(r => r.tone)).toEqual(['fresh', 'recent', 'watch', 'late', 'critical']);
    expect(v.rows[4].labelParams).toEqual({ after: 90 });
  });

  it('sizes the bars on the share of lines, with a minimum visible width, zero for an empty bucket', () => {
    const v = unmatchedAgingView(fineSummary())!;
    expect(v.rows.map(r => r.sharePct)).toEqual([50, 25, 0, 12.5, 12.5]);
    expect(v.rows.map(r => r.barPct)).toEqual([50, 25, 0, 12.5, 12.5]);
    const many = unmatchedAgingView(legacy({ agingBuckets: [bucket('0-7', 0, 7, 199, 1), bucket('90+', 91, null, 1, 1)] }))!;
    expect(many.rows[1].sharePct).toBe(0.5);
    expect(many.rows[1].barPct).toBe(MIN_VISIBLE_BAR_PCT);
  });

  it('keeps converted totals, per-currency details when useful, the count, oldest age and date', () => {
    const v = unmatchedAgingView(fineSummary())!;
    expect(v.devise).toBe('TND');
    expect(v.totalAmount).toBe(4600);
    expect(v.totalCount).toBe(8);
    expect(v.oldestDays).toBe(120);
    expect(v.asOf).toBe('2026-12-30');
    expect(v.fxApproximate).toBe(true);
    expect(v.rows[1].amount).toBe(1500);
    expect(v.rows[1].currencies.map(c => c.currency)).toEqual(['EUR', 'TND']);
    expect(v.rows.map(r => r.showCurrencies)).toEqual([false, true, false, true, false]);
  });

  it('places a bucket unknown to the screen after the known ones, neutral', () => {
    const v = unmatchedAgingView(legacy({ agingBuckets: [bucket('181+', 181, null, 1, 5), bucket('0-7', 0, 7, 1, 5)] }))!;
    expect(v.rows.map(r => r.code)).toEqual(['0-7', '181+']);
    expect(v.rows[1].tone).toBe('neutral');
    expect(v.rows[1].labelParams).toEqual({ after: 180 });
  });

  it('shows no oldest age and empty bars when nothing is unmatched', () => {
    const v = unmatchedAgingView(legacy({ totalCount: 0, oldestDays: null, agingBuckets: [bucket('0-7', 0, 7, 0, 0)] }))!;
    expect(v.totalCount).toBe(0);
    expect(v.oldestDays).toBeNull();
    expect(v.rows[0].barPct).toBe(0);
  });

  it('falls back to the 4 historical buckets on an older server', () => {
    const v = unmatchedAgingView(legacy({
      totalUnmatchedAmount: 900, devise: 'eur',
      bucket0_30: { count: 2, montant: 400 }, bucket31_60: { count: 1, montant: 300 },
      bucket61_90: { count: 0, montant: 0 }, bucket90plus: { count: 1, montant: 200 },
    }))!;
    expect(v.kind).toBe('legacy');
    expect(v.rows.map(r => r.code)).toEqual(['0-30', '31-60', '61-90', '90+']);
    expect(v.rows.map(r => r.labelParams)).toEqual([{ min: 0, max: 30 }, { min: 31, max: 60 }, { min: 61, max: 90 }, { after: 90 }]);
    expect(v.rows.map(r => r.count)).toEqual([2, 1, 0, 1]);
    expect(v.totalCount).toBe(4);
    expect(v.oldestDays).toBeNull();
    expect(v.asOf).toBeNull();
    expect(v.devise).toBe('EUR');
    expect(v.rows.every(r => !r.showCurrencies)).toBe(true);
  });

  it('returns nothing without a summary', () => {
    expect(unmatchedAgingView(null)).toBeNull();
  });
});
