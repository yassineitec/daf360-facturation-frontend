import {
  HISTORY_PAGE_SIZE, approvalHistoryParams, historyKind, historyRangeInvalid, inboxPaysParam, isoDate, keepInScope, pageCount,
  parsePaysList,
} from './recouvrement-approvals.logic';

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

describe('approval history paging params', () => {
  it('sends page/size always, other filters only when set', () => {
    expect(approvalHistoryParams({})).toEqual({ page: '0', size: String(HISTORY_PAGE_SIZE) });
    expect(approvalHistoryParams({ paysId: 178, from: '2026-11-01', to: '2026-12-31', page: 2, size: 50 }))
      .toEqual({ page: '2', size: '50', paysId: '178', from: '2026-11-01', to: '2026-12-31' });
  });

  it('clamps page and size, drops invalid pays and dates', () => {
    expect(approvalHistoryParams({ page: -3, size: 0, paysId: 0, from: 'nope', to: '' }))
      .toEqual({ page: '0', size: '1' });
    expect(approvalHistoryParams({ size: 1000 }).size).toBe('100');
    expect(approvalHistoryParams({ from: '2026-12-01T10:00:00Z' }).from).toBe('2026-12-01');
  });

  it('isoDate / historyRangeInvalid / pageCount', () => {
    expect(isoDate('2026-01-05')).toBe('2026-01-05');
    expect(isoDate(null)).toBeNull();
    expect(historyRangeInvalid('2026-12-10', '2026-12-01')).toBe(true);
    expect(historyRangeInvalid('2026-12-01', '2026-12-01')).toBe(false);
    expect(historyRangeInvalid('', '2026-12-01')).toBe(false);
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(41, 20)).toBe(3);
  });
});

/** Lignes de l'historique des décisions — charges utiles fictives. */
describe('approval history kinds', () => {
  it('maps CONTENTIOUS / WRITE_OFF / OVERRIDE to their card, only with their payload', () => {
    expect(historyKind({ type: 'CONTENTIOUS', contentious: {} })).toBe('contentious');
    expect(historyKind({ type: 'WRITE_OFF', writeOff: {} })).toBe('writeOff');
    expect(historyKind({ type: 'OVERRIDE', override: { id: 1 } })).toBe('override');
    expect(historyKind({ type: 'OVERRIDE', override: null })).toBeNull();
    expect(historyKind({ type: 'CONTENTIOUS', contentious: null })).toBeNull();
    expect(historyKind({ type: 'SOMETHING_ELSE' })).toBeNull();
  });
});
