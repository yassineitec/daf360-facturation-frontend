import type { McrSnapshotDto } from './mcr.model';
import { isoOfDate } from '../recouvrement-plans/payment-plan.logic';
import {
  MCR_AXIS_LABELS, MCR_TREND_MAX_DAYS, daysBetween, mcrCardActions, defaultTrendRange, deltaIcon, deltaToneClass, formatRatio,
  formatRatioDelta, isAboveLine, isoWeek, mcrChartVariant, mcrDelta, mcrDriftBadge, mcrDriftState, mcrEntityIds,
  mcrFocusFromParams, mcrTrendBars, thresholdChanged, trendRangeError, trendRangeIncluding,
} from './mcr.logic';

/** Instantané fictif : seuls les champs utiles au test changent. */
function snap(snapshotDate: string, ratio: number | null, extra: Partial<McrSnapshotDto> = {}): McrSnapshotDto {
  return {
    snapshotDate, currency: 'EUR', receivables: 1000, intercompanyReceivables: 100, wip: 200, intercompanyWip: 0,
    avgGr1: 400, missingCash: 1100, ratio, ratioSpec: 1.5, plReferenceMonth: '2026-11', approximate: false,
    driftThreshold: 3, aboveThreshold: false, ...extra,
  };
}

/** Clé + paramètres, pour vérifier ce qui part à la traduction. */
const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key);
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('mcr logic', () => {
  it('formats the ratio with 2 decimals and signed deltas with a typographic minus', () => {
    expect(formatRatio(2.345678, 'fr')).toBe('2,35');
    expect(formatRatio(2.345678, 'en')).toBe('2.35');
    expect(formatRatio(null, 'fr')).toBe('—');
    expect(formatRatioDelta(0.25, 'fr')).toBe('+0,25');
    expect(formatRatioDelta(-0.1, 'en')).toBe('\u22120.10');
    expect(formatRatioDelta(0.001, 'fr')).toBe('0,00');
    expect(formatRatioDelta(null, 'fr')).toBe('—');
    expect(plain(formatRatio(1234.5, 'fr'))).toBe('1 234,50');
  });

  it('mcrDelta compares the current ratio with an EARLIER snapshot only', () => {
    const current = snap('2026-12-30', 3.2);
    expect(mcrDelta(current, snap('2026-12-23', 2.95))).toEqual({ value: 0.25, direction: 'up', previous: snap('2026-12-23', 2.95) });
    expect(mcrDelta(current, snap('2026-11-30', 3.5)).direction).toBe('down');
    expect(mcrDelta(current, snap('2026-12-23', 3.198)).direction).toBe('flat');
    // Pas de calcul depuis : le serveur renvoie le courant lui-même — pas une comparaison.
    expect(mcrDelta(current, snap('2026-12-30', 3.2))).toEqual({ value: null, direction: null, previous: null });
    expect(mcrDelta(current, null)).toEqual({ value: null, direction: null, previous: null });
    expect(mcrDelta(null, snap('2026-12-23', 1))).toEqual({ value: null, direction: null, previous: null });
    // Ratio manquant : l'instantané existe mais l'écart n'est pas calculable.
    expect(mcrDelta(current, snap('2026-12-23', null))).toMatchObject({ value: null, direction: null });
  });

  it('a rising MCR is unfavourable (red), a falling one favourable (green)', () => {
    expect(deltaToneClass('up')).toBe('text-danger');
    expect(deltaToneClass('down')).toBe('text-success');
    expect(deltaToneClass('flat')).toBe('text-on-surface-variant');
    expect(deltaToneClass(null)).toBe('text-on-surface-variant');
    expect(deltaIcon('up')).toBe('trending_up');
    expect(deltaIcon(null)).toBe('');
  });

  it('drift state follows the server flag, then threshold and GR1', () => {
    expect(mcrDriftState(null)).toBe('none');
    expect(mcrDriftState(snap('2026-12-30', 3.4, { aboveThreshold: true }))).toBe('above');
    expect(mcrDriftState(snap('2026-12-30', 3.4, { driftThreshold: null }))).toBe('off');
    expect(mcrDriftState(snap('2026-12-30', 0, { avgGr1: 0 }))).toBe('no-gr1');
    expect(mcrDriftState(snap('2026-12-30', 2.1))).toBe('below');
    expect(mcrDriftBadge('above')).toMatchObject({ key: 'RECOUVREMENT.MCR.DRIFT.ABOVE', chip: 'bg-danger/10 text-danger' });
    expect(mcrDriftBadge('below')?.chip).toContain('success');
    expect(mcrDriftBadge('none')).toBeNull();
  });

  it('thresholdChanged spots a settings change since the computation', () => {
    expect(thresholdChanged(snap('2026-12-30', 2), 3)).toBe(false);
    expect(thresholdChanged(snap('2026-12-30', 2), 4)).toBe(true);
    expect(thresholdChanged(snap('2026-12-30', 2), null)).toBe(true);
    expect(thresholdChanged(snap('2026-12-30', 2, { driftThreshold: null }), null)).toBe(false);
    expect(thresholdChanged(null, 3)).toBe(false);
  });

  it('isAboveLine: strictly above a defined threshold, never with a zero GR1', () => {
    expect(isAboveLine({ ratio: 3.01, avgGr1: 10 }, 3)).toBe(true);
    expect(isAboveLine({ ratio: 3, avgGr1: 10 }, 3)).toBe(false);
    expect(isAboveLine({ ratio: 5, avgGr1: 0 }, 3)).toBe(false);
    expect(isAboveLine({ ratio: 5, avgGr1: 10 }, null)).toBe(false);
  });

  it('trend period: 90 days by default, validated like the server (order, 800 days)', () => {
    expect(defaultTrendRange(new Date(2026, 11, 30))).toEqual({ from: '2026-10-01', to: '2026-12-30' });
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(trendRangeError('2026-10-01', '2026-12-30')).toBeNull();
    expect(trendRangeError('2026-12-31', '2026-12-30')).toBe('RECOUVREMENT.MCR.ERRORS.RANGE_ORDER');
    expect(trendRangeError('2024-01-01', '2026-12-30')).toBe('RECOUVREMENT.MCR.ERRORS.RANGE_MAX');
    expect(trendRangeError('2026-02-30', '2026-12-30')).toBe('RECOUVREMENT.MCR.ERRORS.DATE_INVALID');
    expect(trendRangeError('', '2026-12-30')).toBe('RECOUVREMENT.MCR.ERRORS.DATE_INVALID');
  });

  it('trendRangeIncluding widens the period to an alert day, with a week of context, at most 800 days', () => {
    const base = { from: '2026-10-01', to: '2026-12-30' };
    expect(trendRangeIncluding(base, '2026-11-15')).toEqual(base);
    expect(trendRangeIncluding(base, '2026-08-10')).toEqual({ from: '2026-08-03', to: '2026-12-30' });
    const far = trendRangeIncluding(base, '2023-01-01');
    expect(daysBetween(far.from, far.to)).toBe(MCR_TREND_MAX_DAYS);
    expect(trendRangeIncluding(base, 'pas une date')).toEqual(base);
  });

  it('mcrTrendBars sorts, highlights bars above the CURRENT threshold, clamps at 0, keeps the true value', () => {
    const bars = mcrTrendBars([
      snap('2026-12-30', 3.4),
      snap('2026-12-28', -0.2),
      snap('2026-12-29', 2.5, { approximate: true }),
      snap('2026-12-27', 9, { avgGr1: 0 }),
    ], 3, 'DAILY', 'fr', t);
    expect(bars.map(b => b.id)).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']);
    expect(bars.map(b => b.highlight)).toEqual([false, false, false, true]);
    expect(bars[1].value).toBe(0);
    expect(bars[1].valueLabel).toBe('-0,20');
    expect(bars[3].tooltipLines).toContain('RECOUVREMENT.MCR.DRIFT.ABOVE');
    expect(bars[2].tooltipLines).toContain('RECOUVREMENT.MCR.APPROXIMATE_SHORT');
    expect(bars[3].tooltipLines[1]).toBe('RECOUVREMENT.MCR.TREND.RATIO {"value":"3,40"}');
    expect(mcrChartVariant(bars)).toBe('danger');
    expect(mcrChartVariant(mcrTrendBars([snap('2026-12-30', 1)], 3, 'DAILY', 'fr', t))).toBe('teal');
    expect(mcrTrendBars([snap('2026-12-30', 5)], null, 'DAILY', 'fr', t)[0].highlight).toBe(false);
  });

  it('mcrTrendBars writes at most a few axis dates, always the latest; weekly tooltips name the ISO week', () => {
    const points: McrSnapshotDto[] = [];
    for (let i = 0; i < 90; i++) points.push(snap(isoOfDate(new Date(2026, 9, 2 + i)), 1));
    const bars = mcrTrendBars(points, 3, 'DAILY', 'fr', t);
    expect(bars.length).toBe(90);
    const labelled = bars.filter(b => b.label);
    expect(labelled.length).toBeLessThanOrEqual(MCR_AXIS_LABELS + 1);
    expect(bars[bars.length - 1].label).not.toBe('');
    const weekly = mcrTrendBars([snap('2026-12-30', 1)], 3, 'WEEKLY', 'en', t);
    expect(weekly[0].tooltipLines[0]).toContain('RECOUVREMENT.MCR.TREND.WEEK_OF');
    expect(weekly[0].tooltipLines[0]).toContain('"week":53');
    expect(weekly[0].label).toBe('30/12');
  });

  it('isoWeek follows ISO 8601', () => {
    expect(isoWeek('2026-01-01')).toBe(1);
    expect(isoWeek('2026-12-30')).toBe(53);
    expect(isoWeek('2027-01-04')).toBe(1);
    expect(isoWeek('2025-12-29')).toBe(1);
  });

  it('mcrEntityIds: one flag = no picker, several flags = checked ARX entities, none = bar scope', () => {
    const arx = [53, 63, 178];
    expect(mcrEntityIds(arx, '178', [53, 178])).toEqual([]);
    expect(mcrEntityIds(arx, '63,178,999', [53, 178])).toEqual([63, 178]);
    expect(mcrEntityIds(arx, undefined, [53, 178])).toEqual([53, 178]);
    expect(mcrEntityIds(arx, '', null)).toEqual([53, 63, 178]);
  });

  it('mcrFocusFromParams reads the deep-link date and entity, ignoring garbage', () => {
    expect(mcrFocusFromParams('2026-12-30', '178')).toEqual({ date: '2026-12-30', paysId: 178 });
    expect(mcrFocusFromParams('2026-13-01', '178')).toEqual({ date: null, paysId: 178 });
    expect(mcrFocusFromParams(null, 'x')).toBeNull();
  });

  it('mcrCardActions: compute / recompute only with FACT_MANAGE_RECOUVREMENT_SETTINGS, a waiting note otherwise', () => {
    const admin = (c: string) => c === 'FACT_MANAGE_RECOUVREMENT_SETTINGS';
    const reader = (c: string) => c === 'FACT_VIEW_RECOUVREMENT_KPI';
    expect(mcrCardActions(admin, false)).toEqual({ computeNow: true, recompute: false, waitHint: false });
    expect(mcrCardActions(admin, true)).toEqual({ computeNow: false, recompute: true, waitHint: false });
    expect(mcrCardActions(reader, false)).toEqual({ computeNow: false, recompute: false, waitHint: true });
    expect(mcrCardActions(reader, true)).toEqual({ computeNow: false, recompute: false, waitHint: false });
  });
});
