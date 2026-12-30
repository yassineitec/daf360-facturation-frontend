import {
  MCR_WIP_DEFAULT, MCR_WIP_SOURCES, normalizeWipSource, wipComparisonView, wipFallbackWarning, wipSourceView,
} from './mcr-wip.logic';
import type { McrWipComparisonDto, McrWipSourceComparison } from './mcr.model';
import { formatNativeAmount } from '../recouvrement-format';

/** Source du WIP du MCR (F.06 phase 3, WP3.5) — données fictives uniquement. */
const pl = (over: Partial<McrWipSourceComparison> = {}): McrWipSourceComparison => ({
  source: 'PL_INTERIM', available: true, status: 'AVAILABLE', wip: 1000, intercompanyWip: 200, wipAfterFactor: 1500,
  intercompanyWipAfterFactor: 300, missingData: [], ...over,
});

const pmUnavailable = (over: Partial<McrWipSourceComparison> = {}): McrWipSourceComparison => ({
  source: 'PM_TOOL', available: false, status: 'UNAVAILABLE', wip: null, intercompanyWip: null, wipAfterFactor: null,
  intercompanyWipAfterFactor: null,
  missingData: [
    { code: 'NO_PROGRESS_OR_EARNED_VALUE', labelFr: 'Aucun avancement (texte fictif).', labelEn: 'No progress (fake text).' },
    { code: 'NO_DATED_HISTORY', labelFr: 'Pas d’historique daté (texte fictif).', labelEn: null },
    { code: 'NO_AFFAIRE_KEY', labelFr: null, labelEn: null },
  ],
  ...over,
});

const comparison = (over: Partial<McrWipComparisonDto> = {}): McrWipComparisonDto => ({
  paysId: 900, asOf: '2026-12-30', currency: 'tnd', plReferenceMonth: '2026-11', wipFactor: 1.5,
  selectedSource: 'PM_TOOL', effectiveSource: 'PL_INTERIM', fallback: true, plInterim: pl(), pmTool: pmUnavailable(), ...over,
});

describe('mcr WIP source logic', () => {
  it('two sources, PL_INTERIM by default; unknown or blank values read as the default (server rule)', () => {
    expect(MCR_WIP_SOURCES).toEqual(['PL_INTERIM', 'PM_TOOL']);
    expect(MCR_WIP_DEFAULT).toBe('PL_INTERIM');
    expect(normalizeWipSource('pm_tool')).toBe('PM_TOOL');
    expect(normalizeWipSource(' PL_INTERIM ')).toBe('PL_INTERIM');
    expect(normalizeWipSource('ERP')).toBe('PL_INTERIM');
    expect(normalizeWipSource(null)).toBe('PL_INTERIM');
    expect(normalizeWipSource(undefined)).toBe('PL_INTERIM');
  });

  it('labels: « WIP du P&L (intérimaire) » / « WIP de l’outil PM » keys with their hints', () => {
    expect(wipSourceView('PL_INTERIM')).toEqual({
      source: 'PL_INTERIM', key: 'RECOUVREMENT.MCR.WIP.SOURCE.PL_INTERIM',
      hintKey: 'RECOUVREMENT.MCR.WIP.SOURCE_HINT.PL_INTERIM', icon: 'table_chart',
    });
    expect(wipSourceView('PM_TOOL').key).toBe('RECOUVREMENT.MCR.WIP.SOURCE.PM_TOOL');
    expect(wipSourceView('PM_TOOL').hintKey).toBe('RECOUVREMENT.MCR.WIP.SOURCE_HINT.PM_TOOL');
    expect(wipSourceView('UNKNOWN').source).toBe('PL_INTERIM');
  });

  it('fallback warning as soon as PM_TOOL is chosen, unless the server says the PM tool is available', () => {
    expect(wipFallbackWarning('PM_TOOL', null)).toBe(true);
    expect(wipFallbackWarning('PM_TOOL', comparison())).toBe(true);
    expect(wipFallbackWarning('PM_TOOL', comparison({ pmTool: pl({ source: 'PM_TOOL' }) }))).toBe(false);
    expect(wipFallbackWarning('PL_INTERIM', comparison())).toBe(false);
    expect(wipFallbackWarning(null, null)).toBe(false);
  });

  it('comparison: PM tool UNAVAILABLE with its missing data (FR labels, other language then code as fallback)', () => {
    const v = wipComparisonView(comparison(), 'fr');
    expect(v.selected.source).toBe('PM_TOOL');
    expect(v.effective.source).toBe('PL_INTERIM');
    expect(v.fallback).toBe(true);
    expect(v.pmTool.available).toBe(false);
    expect(v.pmTool.statusKey).toBe('RECOUVREMENT.MCR.WIP.STATUS.UNAVAILABLE');
    expect(v.pmTool.wip).toBeNull();
    expect(v.pmTool.wipAfter).toBeNull();
    expect(v.pmTool.missing).toEqual([
      { code: 'NO_PROGRESS_OR_EARNED_VALUE', label: 'Aucun avancement (texte fictif).' },
      { code: 'NO_DATED_HISTORY', label: 'Pas d’historique daté (texte fictif).' },
      { code: 'NO_AFFAIRE_KEY', label: 'NO_AFFAIRE_KEY' },
    ]);
    const en = wipComparisonView(comparison(), 'en');
    expect(en.pmTool.missing.map(m => m.label)).toEqual([
      'No progress (fake text).', 'Pas d’historique daté (texte fictif).', 'NO_AFFAIRE_KEY',
    ]);
  });

  it('comparison: P&L interim value raw and after factor in the entity currency, reference month, factor', () => {
    const v = wipComparisonView(comparison(), 'fr');
    expect(v.currency).toBe('TND');
    expect(v.plInterim.available).toBe(true);
    expect(v.plInterim.statusKey).toBe('RECOUVREMENT.MCR.WIP.STATUS.AVAILABLE');
    expect(v.plInterim.wip).toBe(formatNativeAmount(1000, 'TND', 'fr'));
    expect(v.plInterim.intercompany).toBe(formatNativeAmount(200, 'TND', 'fr'));
    expect(v.plInterim.wipAfter).toBe(formatNativeAmount(1500, 'TND', 'fr'));
    expect(v.plInterim.intercompanyAfter).toBe(formatNativeAmount(300, 'TND', 'fr'));
    expect(v.plInterim.missing).toEqual([]);
    expect(v.referenceMonth).toBe('Novembre 2026');
    expect(v.factor).toBe('1,5');
    expect(wipComparisonView(comparison(), 'en').factor).toBe('1.5');
  });

  it('comparison: no closed P&L month, no fallback, an unavailable source never shows a value', () => {
    const v = wipComparisonView(comparison({
      plReferenceMonth: null, selectedSource: 'PL_INTERIM', effectiveSource: 'PL_INTERIM', fallback: false,
      pmTool: pmUnavailable({ wip: 999, wipAfterFactor: 999 }), wipFactor: null,
    }), 'en');
    expect(v.referenceMonth).toBeNull();
    expect(v.fallback).toBe(false);
    expect(v.factor).toBe('—');
    expect(v.pmTool.wip).toBeNull();
    expect(v.pmTool.wipAfter).toBeNull();
    const empty = wipComparisonView(comparison({ plInterim: null, pmTool: null }), 'fr');
    expect(empty.plInterim.available).toBe(false);
    expect(empty.pmTool.missing).toEqual([]);
  });
});
