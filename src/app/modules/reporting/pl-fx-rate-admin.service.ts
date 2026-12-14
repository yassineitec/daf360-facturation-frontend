import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  FxApiRefreshResult, FxImportApplyRequest, FxImportPreviewDto, FxImportResultDto,
  ManualFxRateRequest, PlDailyExchangeRateDto, PlMonthlyExchangeRateDto, RatesUsedPanelRowDto,
} from './pl-fx-rate.model';

/** Thin wrapper over `/api/fact/admin/pl-fx-rates` — every call needs `FACT_MANAGE_FX_RATES`
 *  (gated server-side; Finance-Manager-only, distinct from `FACT_ADMIN_PL_CATALOGUE`).
 *  `withCredentials: true` is applied globally by `auth.interceptor.ts`. */
@Injectable({ providedIn: 'root' })
export class PlFxRateAdminService {
  private readonly base = `${environment.factApiUrl}/api/fact/admin/pl-fx-rates`;
  private readonly http = inject(HttpClient);

  listRates(currencyPair: string): Observable<PlMonthlyExchangeRateDto[]> {
    const params = new HttpParams().set('currencyPair', currencyPair);
    return this.http.get<PlMonthlyExchangeRateDto[]>(this.base, { params });
  }

  /** Cours du jour d'une paire (Historique), du plus récent au plus ancien. */
  listDailyRates(currencyPair: string): Observable<PlDailyExchangeRateDto[]> {
    const params = new HttpParams().set('currencyPair', currencyPair);
    return this.http.get<PlDailyExchangeRateDto[]>(`${this.base}/daily`, { params });
  }

  confirm(ids: number[]): Observable<PlMonthlyExchangeRateDto[]> {
    return this.http.post<PlMonthlyExchangeRateDto[]>(`${this.base}/confirm`, ids);
  }

  /** WP6(h) — the "rates used" panel for one closed period (app/API only, never the workbook). */
  ratesUsed(plPeriodId: number): Observable<RatesUsedPanelRowDto[]> {
    return this.http.get<RatesUsedPanelRowDto[]>(`${this.base}/used/${plPeriodId}`);
  }

  /** Every pair's rate for one month. */
  listRatesForMonth(year: number, month: number): Observable<PlMonthlyExchangeRateDto[]> {
    const params = new HttpParams().set('year', year).set('month', month);
    return this.http.get<PlMonthlyExchangeRateDto[]>(`${this.base}/month`, { params });
  }

  /** Manual entry/correction (refused server-side on a CONFIRMED month). */
  saveManual(req: ManualFxRateRequest): Observable<PlMonthlyExchangeRateDto> {
    return this.http.put<PlMonthlyExchangeRateDto>(this.base, req);
  }

  /** Parses the finance FX workbook and compares it with the table — writes nothing. */
  previewImport(file: File): Observable<FxImportPreviewDto> {
    const form = new FormData();
    form.append('file', file);
    return this.http.post<FxImportPreviewDto>(`${this.base}/import/preview`, form);
  }

  applyImport(req: FxImportApplyRequest): Observable<FxImportResultDto> {
    return this.http.post<FxImportResultDto>(`${this.base}/import/apply`, req);
  }

  /** Remplit les taux mensuels des mois terminés depuis l'API Forex. Un taux importé, saisi ou
   *  confirmé par une personne n'est remplacé que si `replaceManual`. Mois « YYYY-MM », bornes incluses. */
  refreshFromApi(fromMonth: string, toMonth: string): Observable<FxApiRefreshResult> {
    return this.http.post<FxApiRefreshResult>(`${this.base}/api-refresh`, { fromMonth, toMonth });
  }
}
