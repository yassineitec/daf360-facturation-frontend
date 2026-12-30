import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ClosePeriodRequest, CreatePlPeriodRequest, ExportMonthDto, PlPeriodCategoryAmountsDto, PlPeriodDto, WorkbookVersion } from './pl-reporting.model';

/**
 * Thin wrapper over `GET/POST /api/fact/pl-periods` — period GETs need `FACT_VIEW_COST`,
 * create/close/submit/approve need `FACT_MANAGE_COST` (enforced server-side).
 */
@Injectable({ providedIn: 'root' })
export class PlPeriodService {
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  getPeriods(paysId: number): Observable<PlPeriodDto[]> {
    const params = new HttpParams().set('paysId', String(paysId));
    return this.http.get<PlPeriodDto[]>(`${this.base}/pl-periods`, { params });
  }

  /** Every month of `year` with its amounts per catalogue code (P&L page donut + category filter). */
  getCategoryAmounts(paysId: number, year: number): Observable<PlPeriodCategoryAmountsDto[]> {
    const params = new HttpParams().set('paysId', String(paysId)).set('year', String(year));
    return this.http.get<PlPeriodCategoryAmountsDto[]>(`${this.base}/pl-periods/category-amounts`, { params });
  }

  getPeriod(id: number): Observable<PlPeriodDto> {
    return this.http.get<PlPeriodDto>(`${this.base}/pl-periods/${id}`);
  }

  createPeriod(dto: CreatePlPeriodRequest): Observable<PlPeriodDto> {
    return this.http.post<PlPeriodDto>(`${this.base}/pl-periods`, dto);
  }

  closePeriod(id: number, req: ClosePeriodRequest): Observable<PlPeriodDto> {
    return this.http.post<PlPeriodDto>(`${this.base}/pl-periods/${id}/close`, req);
  }

  submitPeriod(id: number): Observable<PlPeriodDto> {
    return this.http.post<PlPeriodDto>(`${this.base}/pl-periods/${id}/submit`, {});
  }

  approvePeriod(id: number): Observable<PlPeriodDto> {
    return this.http.post<PlPeriodDto>(`${this.base}/pl-periods/${id}/approve`, {});
  }

  /** P&L Complete follow-up (WP10 review item #1) -- sets Template row 4's "Average FTE"
   *  manual input. Unlike close/submit/approve, the backend endpoint has no status gate: it
   *  works on an OPEN period (set during close) or an already-CLOSED/SUBMITTED/APPROVED one
   *  (corrected later) equally, and the export reads `PlPeriod.averageFte` live, not from any
   *  frozen snapshot -- so a correction made after close takes effect on the very next export.
   *  `FACT_MANAGE_COST`, same permission as close/submit/approve. */
  setAverageFte(id: number, averageFte: number | null): Observable<PlPeriodDto> {
    return this.http.put<PlPeriodDto>(`${this.base}/pl-periods/${id}/average-fte`, averageFte);
  }

  /** Template row 5 "Order Intake" -- 100% manual (no computation from affaires), same
   *  no-status-gate / `FACT_MANAGE_COST` rules as `setAverageFte`; `null` clears it. */
  setOrderIntake(id: number, orderIntake: number | null): Observable<PlPeriodDto> {
    return this.http.put<PlPeriodDto>(`${this.base}/pl-periods/${id}/order-intake`, orderIntake);
  }

  /** Template row 22 "Normalization" -- signed manual input, part of Gross Revenue 2 (so of Net
   *  Revenue, HQ Group Cost and EBITDA); same no-status-gate / `FACT_MANAGE_COST` rules as
   *  `setOrderIntake`; `null` clears it. On a closed period the backend moves the stored GR2 /
   *  EBITDA by the change, so the returned period carries the updated figures. */
  setNormalization(id: number, normalization: number | null): Observable<PlPeriodDto> {
    return this.http.put<PlPeriodDto>(`${this.base}/pl-periods/${id}/normalization`, normalization);
  }

  /** Template row 44 "Extraordinary Costs" -- manual input entered as a positive cost (shown
   *  negated); below EBITDA, so no stored period figure moves; same `FACT_MANAGE_COST` rules as
   *  `setNormalization`; `null` clears it. */
  setExtraordinaryCosts(id: number, extraordinaryCosts: number | null): Observable<PlPeriodDto> {
    return this.http.put<PlPeriodDto>(`${this.base}/pl-periods/${id}/extraordinary-costs`, extraordinaryCosts);
  }

  /** Template row 45 "Extraordinary Revenue" -- manual input entered as a positive revenue;
   *  below EBITDA; `null` clears it. */
  setExtraordinaryRevenue(id: number, extraordinaryRevenue: number | null): Observable<PlPeriodDto> {
    return this.http.put<PlPeriodDto>(`${this.base}/pl-periods/${id}/extraordinary-revenue`, extraordinaryRevenue);
  }

  /**
   * Full 7-tab Excel workbook export (Template, Receivables, Missing Cash, Order Intake,
   * Pipeline, Bud {year} EUR, Bud {year} CHF), keyed by `PlPeriod.id` -- distinct from
   * `PlReportService.exportXlsx()`, the already-existing 1-sheet technical export keyed by
   * `PlReport.id`. `FACT_VIEW_PL_REPORT`. `version` = 'system' (default, no query param --
   * unchanged behaviour) or 'custom' (« Excel personnalisé »: saved Template overrides applied).
   */
  /** « Exporter Excel » of the P&L page (2026-12-29): one file, the Template of every month from
   *  `fromMonth` to `toMonth` (one sheet each), then « Infos générales ». `FACT_VIEW_PL_REPORT`. */
  /** `customMonths`: the months exported with their custom values, the others in system values. */
  exportYear(paysId: number, year: number, fromMonth: number, toMonth: number, customMonths: number[]): Observable<Blob> {
    const params = new HttpParams().set('paysId', String(paysId)).set('year', String(year))
      .set('fromMonth', String(fromMonth)).set('toMonth', String(toMonth))
      .set('version', 'mixed').set('customMonths', customMonths.join(','));
    return this.http.get(`${this.base}/pl-periods/export-year`, { responseType: 'blob', withCredentials: true, params });
  }

  /** The months `exportYear` will carry, with their number of custom values. */
  exportYearMonths(paysId: number, year: number, fromMonth: number, toMonth: number): Observable<ExportMonthDto[]> {
    const params = new HttpParams().set('paysId', String(paysId)).set('year', String(year))
      .set('fromMonth', String(fromMonth)).set('toMonth', String(toMonth));
    return this.http.get<ExportMonthDto[]>(`${this.base}/pl-periods/export-year/months`, { params });
  }

  exportWorkbook(periodId: number, version: WorkbookVersion = 'system'): Observable<Blob> {
    const params = version === 'custom' ? new HttpParams().set('version', 'custom') : undefined;
    return this.http.get(`${this.base}/pl-periods/${periodId}/export-workbook`,
      { responseType: 'blob', withCredentials: true, params });
  }
}
