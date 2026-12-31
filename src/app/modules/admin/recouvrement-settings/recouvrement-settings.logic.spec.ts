import {
  bucketCodes, bucketPreview, checkBounds, nextBoundSuggestion, normalizeLanguage, parseBound, parseThreshold,
} from './recouvrement-settings.logic';

/** Bornes d'ancienneté et aperçu des tranches (F.06 WP1F.6). */
describe('recouvrement settings logic', () => {
  it('parseBound accepts positive integers only', () => {
    expect(parseBound(30)).toBe(30);
    expect(parseBound(' 45 ')).toBe(45);
    expect(parseBound('0')).toBeNull();
    expect(parseBound(-5)).toBeNull();
    expect(parseBound('12.5')).toBeNull();
    expect(parseBound('')).toBeNull();
    expect(parseBound(null)).toBeNull();
  });

  it('checkBounds: required, positive, strictly increasing, CSV length', () => {
    expect(checkBounds([]).errorKey).toBe('ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUNDS_REQUIRED');
    expect(checkBounds([30, 'x'])).toMatchObject({ errorKey: 'ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUND_POSITIVE', index: 1 });
    expect(checkBounds([30, 30])).toMatchObject({ errorKey: 'ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUNDS_INCREASING', index: 1 });
    expect(checkBounds([60, 30]).index).toBe(1);
    expect(checkBounds([30, 60, 90, 180, 360])).toEqual({ errorKey: null, index: null, bounds: [30, 60, 90, 180, 360] });
    const many = Array.from({ length: 30 }, (_, i) => 1000 + i);
    expect(checkBounds(many).errorKey).toBe('ADMIN.RECOUVREMENT_SETTINGS.ERRORS.BOUNDS_TOO_MANY');
  });

  it('bucketCodes mirrors AgingBuckets.codes', () => {
    expect(bucketCodes([30, 60, 90, 180, 360])).toEqual(['NOT_DUE', '1-30', '31-60', '61-90', '91-180', '181-360', '361+']);
    expect(bucketCodes([45])).toEqual(['NOT_DUE', '1-45', '46+']);
  });

  it('bucketPreview labels in the screen language, empty when invalid', () => {
    const fr = bucketPreview([30, 60], 'fr');
    expect(fr.map(b => b.code)).toEqual(['NOT_DUE', '1-30', '31-60', '61+']);
    expect(fr[0].label).toBe('Non échue');
    expect(fr[1].label).toBe('1 à 30 j');
    expect(bucketPreview([30, 60], 'en')[0].label).toBe('Not due');
    expect(bucketPreview([60, 30], 'fr')).toEqual([]);
  });

  it('nextBoundSuggestion, parseThreshold, normalizeLanguage', () => {
    expect(nextBoundSuggestion([])).toBe(30);
    expect(nextBoundSuggestion([30, 90, 'x'])).toBe(120);
    expect(parseThreshold('5 000,50')).toBe(5000.5);
    expect(parseThreshold(0)).toBe(0);
    expect(parseThreshold(-1)).toBeNull();
    expect(parseThreshold('')).toBeNull();
    expect(normalizeLanguage(' en ')).toBe('EN');
    expect(normalizeLanguage('de')).toBeNull();
  });
});
