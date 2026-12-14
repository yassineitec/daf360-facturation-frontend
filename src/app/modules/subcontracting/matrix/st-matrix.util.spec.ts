import { matrixWarnings } from './st-matrix.util';

const t = (min: number, max: number | null, isActive = true) =>
  ({ id: null, paysId: 179, minAmountEur: min, maxAmountEur: max, isActive, roles: ['A'] });

describe('matrixWarnings', () => {
  it('aucun avertissement pour des tranches contiguës', () => {
    expect(matrixWarnings([t(0, 1000), t(1000.001, 4000), t(4000.001, null)])).toEqual([]);
  });
  it('signale un trou', () => {
    expect(matrixWarnings([t(0, 1000), t(2000, null)])).toEqual([{ kind: 'gap', from: 1000, to: 2000 }]);
  });
  it('signale un chevauchement', () => {
    expect(matrixWarnings([t(0, 1000), t(500, null)])).toEqual([{ kind: 'overlap', a: '0 – 1000', b: '500 – ∞' }]);
  });
  it('signale un trou initial si la première tranche ne commence pas à 0', () => {
    expect(matrixWarnings([t(100, null)])).toEqual([{ kind: 'gap', from: 0, to: 100 }]);
  });
  it('ignore les tranches inactives', () => {
    expect(matrixWarnings([t(0, 1000), t(500, 900, false), t(1000.001, null)])).toEqual([]);
  });
});
