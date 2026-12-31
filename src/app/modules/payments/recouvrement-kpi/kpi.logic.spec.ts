import type { RecouvrementKpiDto } from './kpi.model';
import {
  KPI_SCREEN_PERMISSIONS, completeMonthsBetween, currentMonthRange, defaultKpiPeriod, exportFileName, exportParams,
  exportPath, exportRangeError, kpiDefinition, kpiFigures, kpiPeriodError, kpiRateHintKey, kpiRateText, kpiSections,
  previousMonthRange,
} from './kpi.logic';

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

/** Réponse fictive : une entité, montants arrondis, aucune donnée client. */
function kpi(over: Partial<RecouvrementKpiDto> = {}): RecouvrementKpiDto {
  return {
    paysId: 53, currency: 'EUR', fxApproximate: false, asOf: '2026-12-30', periodFrom: '2026-01-01', periodTo: '2026-12-30',
    aging: null,
    open: { count: 12, amount: 120000 },
    dispute: { count: 2, amount: 15000, rateByAmount: 12.5, rateByCount: 16.6667 },
    contentious: { count: 0, amount: 0, rateByAmount: 0, rateByCount: 0 },
    writeOff: { from: '2026-01-01', to: '2026-12-30', count: 1, partialCount: 1, amountWrittenOff: 500, invoicedCount: 40,
                amountInvoiced: 400000, rate: 0.125 },
    provision: { runId: 7, period: '2026-11', asOfDate: '2026-11-30', status: 'REVIEWED', runCurrency: 'EUR', total: 30000,
                 base: 120000, coverageRate: 25, lineCount: 12, pendingAccountantValidation: true, approximate: false,
                 reviewedBy: 9, reviewedByName: 'Utilisateur Fictif', reviewedAt: '2026-12-02T09:00:00Z' },
    definitions: [{ code: 'DISPUTE_RATE', labelFr: 'Taux de litige', labelEn: 'Dispute rate', definitionFr: 'déf FR', definitionEn: 'EN def' }],
    ...over,
  };
}

describe('kpi logic', () => {
  it('sections follow the permissions: KPI and exports independently; the route accepts either', () => {
    expect(kpiSections(c => c === 'FACT_VIEW_RECOUVREMENT_KPI')).toEqual({ kpi: true, exports: false });
    expect(kpiSections(c => c === 'FACT_EXPORT_ACCOUNTING')).toEqual({ kpi: false, exports: true });
    expect(kpiSections(() => false)).toEqual({ kpi: false, exports: false });
    expect(KPI_SCREEN_PERMISSIONS).toEqual(['FACT_VIEW_RECOUVREMENT_KPI', 'FACT_EXPORT_ACCOUNTING']);
  });

  it('KPI period: 12 rolling months by default, at most 36 complete months (server rule)', () => {
    expect(defaultKpiPeriod(new Date(2026, 11, 30))).toEqual({ from: '2026-01-01', to: '2026-12-30' });
    expect(completeMonthsBetween('2024-01-31', '2024-02-29')).toBe(0);
    expect(completeMonthsBetween('2024-01-01', '2027-01-01')).toBe(36);
    expect(kpiPeriodError('2024-01-01', '2026-12-31')).toBeNull();
    expect(kpiPeriodError('2023-12-01', '2026-12-31')).toBe('RECOUVREMENT.KPI.ERRORS.RANGE_MAX');
    expect(kpiPeriodError('2026-12-31', '2026-01-01')).toBe('RECOUVREMENT.KPI.ERRORS.RANGE_ORDER');
    expect(kpiPeriodError('2026-01-01', '')).toBe('RECOUVREMENT.KPI.ERRORS.DATE_INVALID');
  });

  it('export periods: current / previous month, 731 days for receipts and write-offs, 36 months for provisions', () => {
    expect(currentMonthRange(new Date(2026, 11, 30))).toEqual({ from: '2026-12-01', to: '2026-12-30' });
    expect(previousMonthRange(new Date(2026, 2, 15))).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(exportRangeError('receipts', '2025-01-01', '2026-12-31')).toBeNull();
    expect(exportRangeError('writeOffs', '2024-12-01', '2026-12-31')).toBe('RECOUVREMENT.KPI.ERRORS.EXPORT_MAX_DAYS');
    expect(exportRangeError('provisions', '2024-01-15', '2026-12-01')).toBeNull();
    expect(exportRangeError('provisions', '2023-12-31', '2026-12-01')).toBe('RECOUVREMENT.KPI.ERRORS.EXPORT_MAX_PERIODS');
    expect(exportRangeError('receipts', '2026-12-02', '2026-12-01')).toBe('RECOUVREMENT.KPI.ERRORS.RANGE_ORDER');
  });

  it('export params: days for receipts (+ channel) and write-offs, months for provisions, always the language', () => {
    const r = { paysId: 53, from: '2026-11-01', to: '2026-11-30', channel: 'CHEQUE', lang: 'en' as const };
    expect(exportParams('receipts', r)).toEqual({ lang: 'en', paysId: '53', from: '2026-11-01', to: '2026-11-30', channel: 'CHEQUE' });
    expect(exportParams('writeOffs', r)).toEqual({ lang: 'en', paysId: '53', from: '2026-11-01', to: '2026-11-30' });
    expect(exportParams('provisions', { ...r, to: '2026-12-15' })).toEqual({ lang: 'en', paysId: '53', from: '2026-11', to: '2026-12' });
    expect(exportParams('receipts', { ...r, channel: ' ', paysId: null })).toEqual({ lang: 'en', from: '2026-11-01', to: '2026-11-30' });
    expect(exportPath('writeOffs')).toBe('write-offs.xlsx');
  });

  it('export file names follow the export language', () => {
    expect(exportFileName('receipts', 'fr', 'tn', '2026-12-01', '2026-12-30')).toBe('Encaissements_TN_2026-12-01_2026-12-30.xlsx');
    expect(exportFileName('writeOffs', 'en', 'EG', '2026-12-01', '2026-12-30')).toBe('WriteOffs_EG_2026-12-01_2026-12-30.xlsx');
    expect(exportFileName('provisions', 'fr', 'TN', '2026-11-01', '2026-11-01')).toBe('Provisions_TN_2026-11.xlsx');
    expect(exportFileName('provisions', 'en', null, '2026-10-01', '2026-11-30')).toBe('Provisions_2026-10_2026-11.xlsx');
  });

  it('null rates read as "—" with a "no base" hint', () => {
    expect(plain(kpiRateText(12.5, 'fr'))).toBe('12,5 %');
    expect(kpiRateText(null, 'fr')).toBe('—');
    expect(kpiRateHintKey(null)).toBe('RECOUVREMENT.KPI.NO_BASE');
    expect(kpiRateHintKey(0)).toBeNull();
  });

  it('kpiFigures formats amounts in the KPI currency, rates in percent, the latest provision', () => {
    const f = kpiFigures(kpi(), 'fr');
    expect(plain(f.open.amount)).toBe('120 000,00 €');
    expect(f.open.count).toBe(12);
    expect(plain(f.dispute.byAmount)).toBe('12,5 %');
    expect(plain(f.dispute.byCount)).toBe('16,6667 %');
    expect(f.contentious.noBase).toBe(false);
    expect(plain(f.writeOff.rate)).toBe('0,125 %');
    expect(f.writeOff.partialCount).toBe(1);
    expect(f.provision).toMatchObject({ coverage: '25 %', period: 'Novembre 2026', reviewedBy: 'Utilisateur Fictif',
                                        pendingValidation: true, lines: 12 });
    expect(f.provision?.status.key).toBe('RECOUVREMENT.PROVISIONS.STATUS.REVIEWED');
  });

  it('kpiFigures: approximate FX prefixes amounts, missing blocks read as zero / no base, no provision = null', () => {
    const f = kpiFigures(kpi({ fxApproximate: true, dispute: null, writeOff: null, provision: null, open: null }), 'en');
    expect(plain(f.open.amount)).toBe('≈ €0.00');
    expect(f.dispute.byAmount).toBe('—');
    expect(f.dispute.noBase).toBe(true);
    expect(f.writeOff.rate).toBe('—');
    expect(f.writeOff.period).toBe('');
    expect(f.provision).toBeNull();
    const nullRate = kpiFigures(kpi({ writeOff: { from: '2026-01-01', to: '2026-12-30', count: 0, partialCount: 0,
      amountWrittenOff: 0, invoicedCount: 0, amountInvoiced: 0, rate: null } }), 'fr');
    expect(nullRate.writeOff.noBase).toBe(true);
  });

  it('kpiDefinition picks the label and text in the screen language', () => {
    expect(kpiDefinition(kpi().definitions, 'DISPUTE_RATE', 'en')).toEqual({ label: 'Dispute rate', definition: 'EN def' });
    expect(kpiDefinition(kpi().definitions, 'DISPUTE_RATE', 'fr')).toEqual({ label: 'Taux de litige', definition: 'déf FR' });
    expect(kpiDefinition(kpi().definitions, 'UNKNOWN', 'fr')).toBeNull();
  });
});
