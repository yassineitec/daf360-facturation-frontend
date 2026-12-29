import { agingReceivableBadge, asReceivableFilter, bucketLabel, receivableFilterOptions, receivableStatusCounts, toAgingSegments, trancheOptions } from './aging-distribution.logic';
import type { AgingDistribution } from '../payment.model';

/** Distribution par tranche (F.06 WP1F.5) — données fictives uniquement. */
const dto: AgingDistribution = {
  paysId: 1, devise: 'EUR', fxApproximate: true, bounds: [30, 60],
  buckets: [
    { code: 'NOT_DUE', labelFr: 'Non échue', labelEn: 'Not due', minDays: null, maxDays: null, count: 2, amount: 500 },
    { code: '1-30',    labelFr: '1 à 30 j',  labelEn: '1–30 d',  minDays: 1,    maxDays: 30,   count: 1, amount: 250 },
    { code: '31-60',   labelFr: '31 à 60 j', labelEn: '31–60 d', minDays: 31,   maxDays: 60,   count: 0, amount: 0 },
    { code: '61+',     labelFr: null,        labelEn: null,      minDays: 61,   maxDays: null, count: 3, amount: 250 },
  ],
  statusCounts: { OPEN: 3, PARTIALLY_PAID: 2, DISPUTED: 0, CONTENTIOUS: 1, WRITTEN_OFF: 0 },
  totalCount: 6, totalAmount: 1000,
};

describe('aging-distribution.logic', () => {
  it('keeps the entity order, empty buckets included, with amount shares', () => {
    const segs = toAgingSegments(dto, 'fr');
    expect(segs.map(s => s.code)).toEqual(['NOT_DUE', '1-30', '31-60', '61+']);
    expect(segs.map(s => s.pct)).toEqual([50, 25, 0, 25]);
    expect(segs[0].tone).toBe('bg-teal/60');
    // La plus ancienne au plus foncé, la première échue au plus clair.
    expect(segs[1].tone).toBe('bg-danger/25');
    expect(segs[3].tone).toBe('bg-danger');
  });

  it('labels in the screen language, falls back on the code', () => {
    expect(bucketLabel(dto.buckets[1], 'en')).toBe('1–30 d');
    expect(bucketLabel(dto.buckets[3], 'fr')).toBe('Plus de 60 j');
    expect(bucketLabel(dto.buckets[3], 'en')).toBe('Over 60 d');
  });

  it('handles an empty or missing distribution', () => {
    expect(toAgingSegments(null, 'fr')).toEqual([]);
    expect(toAgingSegments({ ...dto, buckets: dto.buckets.map(b => ({ ...b, amount: 0 })) }, 'fr').every(s => s.pct === 0)).toBe(true);
  });

  it('offers the entity bucket codes as tranche options', () => {
    const legacy = (c: string) => `L:${c}`;
    expect(trancheOptions(dto, 'fr', legacy).map(o => o.value)).toEqual(['NOT_DUE', '1-30', '31-60', '61+']);
    // Sans distribution : les anciens codes.
    expect(trancheOptions(null, 'fr', legacy).map(o => o.value)).toEqual(['NOT_DUE', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS']);
    // Ancien code restauré : toujours proposé.
    const opts = trancheOptions(dto, 'fr', legacy, 'D90_PLUS');
    expect(opts[opts.length - 1]).toEqual({ value: 'D90_PLUS', label: 'L:D90_PLUS' });
    expect(trancheOptions(dto, 'fr', legacy, '1-30')).toHaveLength(4);
  });

  it('lists receivable statuses with a count, in fixed order', () => {
    expect(receivableStatusCounts(dto)).toEqual([
      { status: 'OPEN', count: 3 }, { status: 'PARTIALLY_PAID', count: 2 }, { status: 'CONTENTIOUS', count: 1 },
    ]);
    expect(receivableStatusCounts(null)).toEqual([]);
  });
});

describe('aging-distribution.logic — statut de la créance (balance âgée)', () => {
  it('accepts only the five open receivable statuses as filter values', () => {
    expect(asReceivableFilter('DISPUTED')).toBe('DISPUTED');
    expect(asReceivableFilter(' written_off ')).toBe('WRITTEN_OFF');
    expect(asReceivableFilter('PAID')).toBeNull();
    expect(asReceivableFilter('')).toBeNull();
    expect(asReceivableFilter(null)).toBeNull();
  });

  it('lists the filter options in the fixed order with F2 labels', () => {
    expect(receivableFilterOptions(k => k)).toEqual([
      { value: 'OPEN',           label: 'RECOUVREMENT.RECEIVABLE.OPEN' },
      { value: 'PARTIALLY_PAID', label: 'RECOUVREMENT.RECEIVABLE.PARTIALLY_PAID' },
      { value: 'DISPUTED',       label: 'RECOUVREMENT.RECEIVABLE.DISPUTED' },
      { value: 'CONTENTIOUS',    label: 'RECOUVREMENT.RECEIVABLE.CONTENTIOUS' },
      { value: 'WRITTEN_OFF',    label: 'RECOUVREMENT.RECEIVABLE.WRITTEN_OFF' },
    ]);
  });

  it('badges the row status with the F2 palette, nothing when absent', () => {
    expect(agingReceivableBadge('DISPUTED')).toEqual({ labelKey: 'RECOUVREMENT.RECEIVABLE.DISPUTED', variant: 'danger', icon: 'report' });
    expect(agingReceivableBadge('CONTENTIOUS')?.variant).toBe('secondary');
    expect(agingReceivableBadge('OPEN')?.variant).toBe('teal');
    expect(agingReceivableBadge(null)).toBeNull();
    expect(agingReceivableBadge('')).toBeNull();
    expect(agingReceivableBadge('SOMETHING_NEW')).toEqual({ labelKey: 'RECOUVREMENT.RECEIVABLE.SOMETHING_NEW', variant: 'neutral', icon: 'label' });
  });
});
