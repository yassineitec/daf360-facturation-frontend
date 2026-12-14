import { forfaitAmount, linesAmount, monthToPeriode, periodeToMonth } from './subcontracting.model';

describe('aperçus de situation', () => {
  it('forfait : budget × % arrondi à 3 décimales', () => {
    expect(forfaitAmount(3500, 12.5)).toBe(437.5);
    expect(forfaitAmount(1000, 33.3333)).toBe(333.333);
    expect(forfaitAmount(1000, null)).toBe(0);
  });

  it('lignes : somme des quantités × tarifs, quantité vide = 0', () => {
    expect(linesAmount([{ quantite: 2.5, tarif: 400 }, { quantite: 3, tarif: 45.5 }, { quantite: null, tarif: 600 }]))
      .toBe(1136.5);
  });

  it('mois ↔ période', () => {
    expect(monthToPeriode('2026-11')).toBe('2026-11-01');
    expect(periodeToMonth('2026-11-01')).toBe('2026-11');
  });
});
