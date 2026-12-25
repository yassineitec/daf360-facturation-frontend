import { arcLength, donutArc, niceScale } from './forecast-format';

describe('niceScale', () => {
  it('rounds the max up to a nice step with ~4 intervals', () => {
    const s = niceScale(1_780_000);
    expect(s.step).toBe(500_000);
    expect(s.max).toBe(2_000_000);
    expect(s.min).toBe(0);
    expect(s.ticks).toEqual([0, 500_000, 1_000_000, 1_500_000, 2_000_000]);
  });

  it('extends below zero when the min is negative', () => {
    const s = niceScale(900_000, -150_000);
    expect(s.min).toBeLessThan(0);
    expect(s.ticks[0]).toBe(s.min);
    expect(s.ticks).toContain(0);
    expect(s.ticks[s.ticks.length - 1]).toBe(s.max);
    expect(s.max).toBeGreaterThanOrEqual(900_000);
  });

  it('handles small and empty ranges', () => {
    expect(niceScale(7).ticks).toEqual([0, 2, 4, 6, 8]);
    const z = niceScale(0);
    expect(z.max).toBeGreaterThan(z.min);
    expect(z.ticks.length).toBeGreaterThanOrEqual(2);
  });
});

describe('donutArc', () => {
  it('returns "arc circumference" for stroke-dasharray', () => {
    // 2π·46 = 289.03 ; 50 % = 144.51
    expect(donutArc(50, 46)).toBe('144.5 289');
    expect(donutArc(100, 46)).toBe('289 289');
    expect(donutArc(0, 46)).toBe('0 289');
  });

  it('clamps out-of-range percentages', () => {
    expect(donutArc(-5, 46)).toBe('0 289');
    expect(donutArc(140, 46)).toBe('289 289');
  });

  it('arcLength is the dash length used for the next segment offset', () => {
    expect(arcLength(78.5, 46)).toBeCloseTo(226.9, 1);
  });
});
