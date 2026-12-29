import { inboxPaysParam, keepInScope, parsePaysList } from './recouvrement-approvals.logic';

/** Périmètre pays de la boîte d'approbation — ids fictifs. */
describe('approval inbox scope', () => {
  it('parsePaysList reads the header flag list', () => {
    expect(parsePaysList('178,63')).toEqual([178, 63]);
    expect(parsePaysList(' 178 ')).toEqual([178]);
    expect(parsePaysList('')).toEqual([]);
    expect(parsePaysList(null)).toEqual([]);
    expect(parsePaysList('x,0,-2,5')).toEqual([5]);
  });

  it('inboxPaysParam sends a single id, nothing otherwise', () => {
    expect(inboxPaysParam('178')).toBe(178);
    expect(inboxPaysParam('178,63')).toBeNull();
    expect(inboxPaysParam(undefined)).toBeNull();
  });

  it('keepInScope filters client-side only with several flags', () => {
    const rows = [{ id: 1, paysId: 178 }, { id: 2, paysId: 63 }, { id: 3, paysId: 9 }, { id: 4, paysId: null }];
    expect(keepInScope(rows, '178,63').map(r => r.id)).toEqual([1, 2, 4]);
    expect(keepInScope(rows, '178').map(r => r.id)).toEqual([1, 2, 3, 4]);   // filtré par le serveur
    expect(keepInScope(rows, null).map(r => r.id)).toEqual([1, 2, 3, 4]);
  });
});
