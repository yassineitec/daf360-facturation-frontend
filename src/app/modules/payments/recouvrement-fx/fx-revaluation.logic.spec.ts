import {
  FX_MANAGE_PERMISSION, FX_NOTE_MAX, checkCloseNote, defaultFxPeriod, formatFxRate, fxActions, fxLineView, fxMonthRows,
  fxPairTotalView, fxPairTotalViews, fxRateStatusView, fxRefusal, fxRunFacts, fxRunOutcomeView, fxRunStatusView, isLocked,
  justEndedPeriod, missingPairsOf,
} from './fx-revaluation.logic';
import type { FxPairTotal, FxRevaluationLine, FxRevaluationRunDto } from './fx-revaluation.model';
import { formatNativeAmount } from '../recouvrement-format';

/** Règles de la vue « Réévaluation de change » (F.06 phase 3, WP3.5) — données fictives uniquement. */
const TODAY = new Date(2026, 11, 30); // 30 décembre 2026 → le mois qui vient de se terminer = 2026-11

const run = (over: Partial<FxRevaluationRunDto> = {}): FxRevaluationRunDto => ({
  id: 1, paysId: 900, period: '2026-11', asOfDate: '2026-11-30', status: 'OPEN', entityCurrency: 'SAR',
  reportingCurrencies: ['SAR', 'EUR'], receivableCount: 3, lineCount: 4, missingRateCount: 0, unconfirmedRateCount: 0,
  lastTrigger: 'MANUAL', computedAt: '2026-12-01T06:15:00Z', computedBy: 7, computedByName: 'Agent Test',
  lockedAt: null, lockedBy: null, lockedByName: null, lockReason: null, lockNote: null, plPeriodClosed: false, ...over,
});

const line = (over: Partial<FxRevaluationLine> = {}): FxRevaluationLine => ({
  id: 11, invoiceId: 501, invoiceNumber: 'FAC-TEST-0001', receivableStatus: 'OPEN', originalCurrency: 'USD',
  originalAmountDue: 1000, reportingCurrency: 'SAR', fromRate: 1.1, fromRateStatus: 'CONFIRMED', toRate: 4.4,
  toRateStatus: 'SOURCED', rateApplied: 4, rateStatus: 'SOURCED', revaluedAmount: 4000, missingRate: false,
  missingPairs: null, ...over,
});

const total = (over: Partial<FxPairTotal> = {}): FxPairTotal => ({
  originalCurrency: 'EUR', reportingCurrency: 'SAR', lineCount: 3, missingRateCount: 0, originalTotal: 1500,
  originalValuedTotal: 1500, revaluedTotal: 6000.5, rateApplied: 4.000333, rateStatus: 'CONFIRMED', ...over,
});

const t = (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key);

describe('fx revaluation logic — status and months', () => {
  it('status chip: OPEN, LOCKED, not computed, unknown code kept', () => {
    expect(fxRunStatusView('OPEN').key).toBe('RECOUVREMENT.FX.STATUS.OPEN');
    expect(fxRunStatusView('locked').key).toBe('RECOUVREMENT.FX.STATUS.LOCKED');
    expect(fxRunStatusView('LOCKED').icon).toBe('lock');
    expect(fxRunStatusView(null).key).toBe('RECOUVREMENT.FX.STATUS.NONE');
    expect(fxRunStatusView('ARCHIVED').key).toBe('');
    expect(isLocked(run({ status: 'LOCKED' }))).toBe(true);
    expect(isLocked(run())).toBe(false);
    expect(isLocked(null)).toBe(false);
  });

  it('month list: newest first, ended months only, the month just ended listed « non calculé » when missing', () => {
    expect(justEndedPeriod(TODAY)).toBe('2026-11');
    expect(justEndedPeriod(new Date(2027, 0, 5))).toBe('2026-12');
    const rows = fxMonthRows([run({ period: '2026-09' }), run({ period: '2026-10' }), run({ period: '2026-12' })], TODAY);
    expect(rows.map(r => r.period)).toEqual(['2026-11', '2026-10', '2026-09']);
    expect(rows[0].run).toBeNull();
    const withJustEnded = fxMonthRows([run({ period: '2026-10' }), run({ period: '2026-11' })], TODAY);
    expect(withJustEnded.map(r => r.period)).toEqual(['2026-11', '2026-10']);
    expect(withJustEnded[0].run?.period).toBe('2026-11');
    expect(fxMonthRows([], TODAY)).toEqual([{ period: '2026-11', run: null }]);
    expect(fxMonthRows(null, TODAY)).toEqual([{ period: '2026-11', run: null }]);
  });

  it('default month: an ended linked month, else the latest snapshot, else the month just ended', () => {
    const runs = [run({ period: '2026-10' }), run({ period: '2026-09' })];
    expect(defaultFxPeriod(runs, TODAY, '2026-09')).toBe('2026-09');
    expect(defaultFxPeriod(runs, TODAY, '2026-12')).toBe('2026-10');
    expect(defaultFxPeriod(runs, TODAY, 'garbage')).toBe('2026-10');
    expect(defaultFxPeriod(runs, TODAY)).toBe('2026-10');
    expect(defaultFxPeriod([], TODAY)).toBe('2026-11');
  });
});

describe('fx revaluation logic — run / close rules', () => {
  const manager = (c: string) => c === FX_MANAGE_PERMISSION;
  const reader = () => false;

  it('« Recalculer » on the month just ended, OPEN: enabled; « Clôturer le mois » offered without note', () => {
    const a = fxActions(run(), '2026-11', manager, TODAY);
    expect(a).toEqual({
      canManage: true, showRun: true, firstRun: false, runDisabled: false, runBlockedKey: null,
      showClose: true, closeNeedsNote: false, locked: false,
    });
  });

  it('LOCKED snapshot: run shown but disabled with the lock reason, close hidden', () => {
    const a = fxActions(run({ status: 'LOCKED' }), '2026-11', manager, TODAY);
    expect(a.showRun).toBe(true);
    expect(a.runDisabled).toBe(true);
    expect(a.runBlockedKey).toBe('RECOUVREMENT.FX.RUN_BLOCKED.LOCKED');
    expect(a.showClose).toBe(false);
    expect(a.locked).toBe(true);
  });

  it('older OPEN month: run disabled (only the month just ended is computable), close still possible', () => {
    const a = fxActions(run({ period: '2026-10' }), '2026-10', manager, TODAY);
    expect(a.runDisabled).toBe(true);
    expect(a.runBlockedKey).toBe('RECOUVREMENT.FX.RUN_BLOCKED.ONLY_JUST_ENDED');
    expect(a.showClose).toBe(true);
  });

  it('no snapshot yet: first computation of the month just ended, nothing to close', () => {
    const a = fxActions(null, '2026-11', manager, TODAY);
    expect(a.firstRun).toBe(true);
    expect(a.runDisabled).toBe(false);
    expect(a.showClose).toBe(false);
    expect(fxActions(null, '2026-12', manager, TODAY).runDisabled).toBe(true);
  });

  it('close requires a note when lines miss their rate', () => {
    expect(fxActions(run({ missingRateCount: 2 }), '2026-11', manager, TODAY).closeNeedsNote).toBe(true);
    expect(fxActions(run({ missingRateCount: 0 }), '2026-11', manager, TODAY).closeNeedsNote).toBe(false);
  });

  it('without FACT_MANAGE_RECOUVREMENT_SETTINGS: read only (no run, no close)', () => {
    const a = fxActions(run(), '2026-11', reader, TODAY);
    expect(a.canManage).toBe(false);
    expect(a.showRun).toBe(false);
    expect(a.showClose).toBe(false);
  });

  it('close note: required with missing rates, optional otherwise, trimmed, 500 characters at most', () => {
    expect(checkCloseNote('', 3)).toEqual({ errorKey: 'RECOUVREMENT.FX.CLOSE.ERRORS.NOTE_REQUIRED', note: null });
    expect(checkCloseNote('   ', 1).errorKey).toBe('RECOUVREMENT.FX.CLOSE.ERRORS.NOTE_REQUIRED');
    expect(checkCloseNote('  Taux SAR attendu, verrou fictif  ', 3)).toEqual({ errorKey: null, note: 'Taux SAR attendu, verrou fictif' });
    expect(checkCloseNote('', 0)).toEqual({ errorKey: null, note: null });
    expect(checkCloseNote(null, null)).toEqual({ errorKey: null, note: null });
    expect(checkCloseNote('x'.repeat(FX_NOTE_MAX), 1).errorKey).toBeNull();
    expect(checkCloseNote('x'.repeat(FX_NOTE_MAX + 1), 0).errorKey).toBe('RECOUVREMENT.FX.CLOSE.ERRORS.NOTE_MAX');
  });
});

describe('fx revaluation logic — lines, missing rates, totals', () => {
  it('a valued line shows the rate used, its status and the revalued amount', () => {
    const v = fxLineView(line(), 'fr');
    expect(v.invoice).toBe('FAC-TEST-0001');
    expect(v.original).toBe(formatNativeAmount(1000, 'USD', 'fr'));
    expect(v.rate).toBe(formatFxRate(4, 'fr'));
    expect(v.rateStatus?.key).toBe('RECOUVREMENT.FX.RATE_STATUS.SOURCED');
    expect(v.rateStatus?.confirmed).toBe(false);
    expect(v.revalued).toBe(formatNativeAmount(4000, 'SAR', 'fr'));
    expect(v.missing).toBe(false);
    expect(v.missingPairs).toEqual([]);
  });

  it('MISSING_RATE: « taux manquant » with no value — never a rate nor a revalued amount, even if one leaks', () => {
    const v = fxLineView(line({ missingRate: true, rateApplied: null, rateStatus: null, revaluedAmount: null,
                                missingPairs: 'SAR/EUR,USD/EUR' }), 'fr');
    expect(v.missing).toBe(true);
    expect(v.rate).toBeNull();
    expect(v.rateStatus).toBeNull();
    expect(v.revalued).toBeNull();
    expect(v.missingPairs).toEqual(['SAR/EUR', 'USD/EUR']);
    expect(v.original).toBe(formatNativeAmount(1000, 'USD', 'fr'));
    // Défensif : le drapeau l'emporte sur une valeur arrivée par erreur.
    const leak = fxLineView(line({ missingRate: true, revaluedAmount: 123, rateApplied: 2 }), 'fr');
    expect(leak.revalued).toBeNull();
    expect(leak.rate).toBeNull();
    // Sans taux appliqué, pas de valeur non plus.
    expect(fxLineView(line({ rateApplied: null }), 'en').revalued).toBeNull();
  });

  it('a line without invoice number keeps its id; currencies upper-cased', () => {
    const v = fxLineView(line({ invoiceNumber: null, originalCurrency: 'usd', reportingCurrency: 'eur' }), 'en');
    expect(v.invoice).toBe('#501');
    expect(v.originalCurrency).toBe('USD');
    expect(v.reportingCurrency).toBe('EUR');
    expect(missingPairsOf(' SAR/EUR , ')).toEqual(['SAR/EUR']);
    expect(missingPairsOf(null)).toEqual([]);
  });

  it('pair totals: original vs revalued in each currency, the month rate and its status', () => {
    const v = fxPairTotalView(total(), 'fr');
    expect(v.key).toBe('EUR>SAR');
    expect(v.original).toBe(formatNativeAmount(1500, 'EUR', 'fr'));
    expect(v.originalValued).toBe(formatNativeAmount(1500, 'EUR', 'fr'));
    expect(v.revalued).toBe(formatNativeAmount(6000.5, 'SAR', 'fr'));
    expect(v.rate).toBe(formatFxRate(4.000333, 'fr'));
    expect(v.rateStatus?.confirmed).toBe(true);
    expect(v.valuedCount).toBe(3);
    expect(v.allMissing).toBe(false);
    expect(v.partlyMissing).toBe(false);
  });

  it('pair totals: a pair without any rate shows no revalued total (not « 0 »), no rate', () => {
    const v = fxPairTotalView(total({ missingRateCount: 3, originalValuedTotal: 0, revaluedTotal: 0, rateApplied: null,
                                       rateStatus: null }), 'fr');
    expect(v.allMissing).toBe(true);
    expect(v.revalued).toBeNull();
    expect(v.originalValued).toBeNull();
    expect(v.rate).toBeNull();
    expect(v.rateStatus).toBeNull();
    expect(v.original).toBe(formatNativeAmount(1500, 'EUR', 'fr'));
  });

  it('pair totals: partly valued pairs are flagged; duplicates dropped; null amounts read as zero', () => {
    const v = fxPairTotalView(total({ lineCount: 4, missingRateCount: 1, originalValuedTotal: 1200 }), 'en');
    expect(v.partlyMissing).toBe(true);
    expect(v.valuedCount).toBe(3);
    expect(v.originalValued).toBe(formatNativeAmount(1200, 'EUR', 'en'));
    const list = fxPairTotalViews([total(), total(), total({ originalCurrency: 'USD', reportingCurrency: 'EUR' })], 'en');
    expect(list.map(x => x.key)).toEqual(['EUR>SAR', 'USD>EUR']);
    expect(fxPairTotalView(total({ originalTotal: null }), 'en').original).toBe(formatNativeAmount(0, 'EUR', 'en'));
    expect(fxPairTotalViews(null, 'fr')).toEqual([]);
  });

  it('rate status and rate formatting', () => {
    expect(fxRateStatusView('CONFIRMED')).toEqual({ key: 'RECOUVREMENT.FX.RATE_STATUS.CONFIRMED', code: 'CONFIRMED',
                                                   chip: 'bg-success/10 text-success', confirmed: true });
    expect(fxRateStatusView('review')?.chip).toContain('danger');
    expect(fxRateStatusView('SOMETHING_NEW')).toEqual(expect.objectContaining({ key: null, code: 'SOMETHING_NEW', confirmed: false }));
    expect(fxRateStatusView(null)).toBeNull();
    expect(formatFxRate(4.0123456789, 'en')).toBe('4.012346');
    expect(formatFxRate(1, 'en')).toBe('1.0000');
    expect(formatFxRate(null, 'fr')).toBe('—');
  });
});

describe('fx revaluation logic — header facts, outcomes and refusals', () => {
  it('facts: computed by a user or by the monthly run, locked manually or at the P&L close, note, currencies', () => {
    const open = fxRunFacts(run(), 'en', t);
    expect(open.computed).toContain('RECOUVREMENT.FX.COMPUTED_AT');
    expect(open.computed).toContain('Agent Test');
    expect(open.locked).toBe('');
    expect(open.currencies).toContain('"entity":"SAR"');
    expect(open.currencies).toContain('"reporting":"SAR, EUR"');
    expect(open.asOf).toContain('RECOUVREMENT.FX.AS_OF');

    const monthly = fxRunFacts(run({ lastTrigger: 'MONTHLY', computedBy: null, computedByName: null }), 'fr', t);
    expect(monthly.computed).toContain('RECOUVREMENT.FX.COMPUTED_AT_MONTHLY');

    const manual = fxRunFacts(run({ status: 'LOCKED', lockReason: 'MANUAL', lockedAt: '2026-12-02T10:00:00Z', lockedBy: 9,
                                    lockedByName: null, lockNote: ' Note fictive ' }), 'fr', t);
    expect(manual.locked).toContain('RECOUVREMENT.FX.LOCKED_MANUAL');
    expect(manual.locked).toContain('#9');
    expect(manual.note).toBe('Note fictive');

    const pl = fxRunFacts(run({ status: 'LOCKED', lockReason: 'PL_PERIOD_CLOSED', lockedAt: '2026-12-03T10:00:00Z' }), 'fr', t);
    expect(pl.locked).toContain('RECOUVREMENT.FX.LOCKED_PL');
    expect(fxRunFacts(run({ plPeriodClosed: true }), 'fr', t).plClosedOpen).toBe(true);
    expect(fxRunFacts(run({ plPeriodClosed: true, status: 'LOCKED' }), 'fr', t).plClosedOpen).toBe(false);
  });

  it('run outcomes map to a tone and a localized text', () => {
    expect(fxRunOutcomeView('COMPUTED')).toEqual({ tone: 'success', key: 'RECOUVREMENT.FX.OUTCOME.COMPUTED' });
    expect(fxRunOutcomeView('COMPUTED_AND_LOCKED').tone).toBe('info');
    expect(fxRunOutcomeView('LOCKED_WITHOUT_RECOMPUTE').tone).toBe('warning');
    expect(fxRunOutcomeView('ALREADY_LOCKED').key).toBe('RECOUVREMENT.FX.OUTCOME.ALREADY_LOCKED');
    expect(fxRunOutcomeView('NEW_OUTCOME').key).toBe('RECOUVREMENT.FX.OUTCOME.OTHER');
  });

  it('refusals: 409 shows the server message (run / close bodies carry `message`) and reloads', () => {
    const r409 = fxRefusal({ status: 409, error: { outcome: 'ALREADY_LOCKED', message: 'Cet instantané est verrouillé.' } }, 'fallback');
    expect(r409).toEqual({ titleKey: 'RECOUVREMENT.FX.OUTCOME.ALREADY_LOCKED', detail: 'Cet instantané est verrouillé.', refresh: true });
    const lockedAsIs = fxRefusal({ status: 409, error: { outcome: 'LOCKED_WITHOUT_RECOMPUTE', message: 'Verrouillé tel quel.' } }, 'f');
    expect(lockedAsIs.titleKey).toBe('RECOUVREMENT.FX.OUTCOME.LOCKED_WITHOUT_RECOMPUTE');
    const closeConflict = fxRefusal({ status: 409, error: { message: 'Cet instantané est déjà verrouillé.' } }, 'f');
    expect(closeConflict).toEqual({ titleKey: 'RECOUVREMENT.FX.REFUSAL.LOCKED', detail: 'Cet instantané est déjà verrouillé.', refresh: true });
  });

  it('refusals: 422 / 403 / 404 show ProblemDetail.detail; unknown errors the fallback', () => {
    const rule = fxRefusal({ status: 422, error: { detail: '2 ligne(s) sans taux du mois.', rule: 'RG_FX_REVALUATION' } }, 'f');
    expect(rule).toEqual({ titleKey: 'RECOUVREMENT.FX.REFUSAL.RULE', detail: '2 ligne(s) sans taux du mois.', refresh: false });
    expect(fxRefusal({ status: 403, error: { detail: 'Access denied' } }, 'f').titleKey).toBe('RECOUVREMENT.FX.REFUSAL.FORBIDDEN');
    expect(fxRefusal({ status: 404, error: { detail: 'Aucun instantané.' } }, 'f')).toEqual(
      { titleKey: 'RECOUVREMENT.FX.REFUSAL.NOT_FOUND', detail: 'Aucun instantané.', refresh: true });
    expect(fxRefusal({ status: 0 }, 'Le calcul a échoué.')).toEqual(
      { titleKey: 'RECOUVREMENT.FX.REFUSAL.ERROR', detail: 'Le calcul a échoué.', refresh: false });
  });
});
