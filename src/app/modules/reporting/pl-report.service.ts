import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  ClosePeriodRequest, CreatePlPeriodRequest, PlReportDetailDto, PlReportDto, PlTemplateViewDto,
  ReopenReportRequest, RequestAmendmentRequest, TemplateGridDto, TemplateOverrideChange,
  TemplateOverrideHistoryEntry, PlReportActivityEntry, RestoreVersionResult,
} from './pl-reporting.model';

/**
 * Thin wrapper over `/api/fact/pl-reports` — the F.08 report workflow
 * (draft → submit → CD-endorse → group-accept, plus request-amendment/reopen).
 * Permissions are enforced server-side (`FACT_VIEW_PL_REPORT`/`FACT_MANAGE_PL_REPORT`/
 * `FACT_ENDORSE_PL_REPORT`/`FACT_ACCEPT_PL_REPORT`, see each method below).
 */
@Injectable({ providedIn: 'root' })
export class PlReportService {
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  /** `FACT_VIEW_PL_REPORT`. */
  getReports(paysId: number): Observable<PlReportDto[]> {
    const params = new HttpParams().set('paysId', String(paysId));
    return this.http.get<PlReportDto[]>(`${this.base}/pl-reports`, { params });
  }

  /** `FACT_VIEW_PL_REPORT`. */
  getReport(id: number): Observable<PlReportDetailDto> {
    return this.http.get<PlReportDetailDto>(`${this.base}/pl-reports/${id}`);
  }

  /** `FACT_VIEW_PL_REPORT` — the workbook Template sheet's figures for this report's month. */
  getTemplate(id: number): Observable<PlTemplateViewDto> {
    return this.http.get<PlTemplateViewDto>(`${this.base}/pl-reports/${id}/template`);
  }

  /** « Excel personnalisé » grid: system values of every month up to the report month + the
   *  saved overrides (applied client-side). */
  getTemplateGrid(id: number): Observable<TemplateGridDto> {
    return this.http.get<TemplateGridDto>(`${this.base}/pl-reports/${id}/template-grid`);
  }

  /** Saves overrides of closed months (`value: null` = revert to system); returns the new grid.
   *  Business-rule violations come back as HTTP 422 `{ detail, rule }`. */
  saveTemplateOverrides(id: number, changes: TemplateOverrideChange[]): Observable<TemplateGridDto> {
    return this.http.put<TemplateGridDto>(`${this.base}/pl-reports/${id}/template-overrides`, { changes });
  }

  /** Every change of one cell (month × Template row of the report's year), newest first. */
  getTemplateOverrideHistory(id: number, month: number, excelRow: number): Observable<TemplateOverrideHistoryEntry[]> {
    return this.http.get<TemplateOverrideHistoryEntry[]>(
      `${this.base}/pl-reports/${id}/template-overrides/history`, { params: { month, excelRow } });
  }

  /** The « Activité » timeline: values, status changes, commentaries, downloads -- newest first. */
  getActivity(id: number): Observable<PlReportActivityEntry[]> {
    return this.http.get<PlReportActivityEntry[]>(`${this.base}/pl-reports/${id}/activity`);
  }

  /** Generates a new DRAFT report from a CLOSED period. `FACT_MANAGE_PL_REPORT`. */
  /** Règle 2026-12-28 : « Nouvelle période » crée le mois et génère son rapport d'un coup. */
  createFromMonth(req: CreatePlPeriodRequest & { inputs?: ClosePeriodRequest }): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/from-month`, req);
  }

  /** « Clôturer la période » depuis la page du rapport : clôture + brouillon refait sur les chiffres figés. */
  closePeriod(reportId: number, req: ClosePeriodRequest): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${reportId}/close-period`, req);
  }

  /** « Actualiser » les chiffres provisoires d'un brouillon dont le mois n'est pas clôturé. */
  refreshProvisional(reportId: number): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${reportId}/refresh-provisional`, {});
  }

  /** Excel d'UNE version, depuis ses propres chiffres : valeurs système ou personnalisées. */
  exportVersion(reportId: number, values: 'system' | 'custom'): Observable<Blob> {
    return this.http.get(`${this.base}/pl-reports/${reportId}/export-version.xlsx`,
      { responseType: 'blob', withCredentials: true, params: new HttpParams().set('values', values) });
  }

  generateFromPeriod(periodId: number): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/from-period/${periodId}`, {});
  }

  /** `FACT_MANAGE_PL_REPORT`. */
  submit(id: number): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${id}/submit`, {});
  }

  /** CD endorsement. `FACT_ENDORSE_PL_REPORT`. */
  endorse(id: number): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${id}/endorse`, {});
  }

  /** Final group acceptance. `FACT_ACCEPT_PL_REPORT`. */
  accept(id: number): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${id}/accept`, {});
  }

  /** `FACT_ACCEPT_PL_REPORT` OR `FACT_ENDORSE_PL_REPORT`. */
  requestAmendment(id: number, dto: RequestAmendmentRequest): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${id}/request-amendment`, dto);
  }

  /** Only valid on a GROUP_ACCEPTED report. `FACT_ACCEPT_PL_REPORT`. */
  reopen(id: number, dto: ReopenReportRequest): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${id}/reopen`, dto);
  }

  /** « Nouvelle version » d'un rapport encore dans le circuit : le mois est recalculé, N+1 en brouillon. */
  newVersion(id: number, reason: string): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${id}/new-version`, { reason });
  }

  /** « Restaurer cette version » : N+1 reprend les chiffres de la version `sourceId`. */
  restoreVersion(id: number, sourceId: number): Observable<RestoreVersionResult> {
    return this.http.post<RestoreVersionResult>(`${this.base}/pl-reports/${id}/restore-version/${sourceId}`, {});
  }

  archive(id: number): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${id}/archive`, {});
  }

  unarchive(id: number): Observable<PlReportDto> {
    return this.http.post<PlReportDto>(`${this.base}/pl-reports/${id}/unarchive`, {});
  }

  /** V176 : suppression logique d'UNE version. Renvoie la version courante du mois après coup, ou null s'il n'en reste aucune. */
  deleteVersion(id: number): Observable<PlReportDto | null> {
    return this.http.delete<PlReportDto | null>(`${this.base}/pl-reports/${id}`);
  }

  /** V176 : suppression logique du rapport complet du mois (toutes ses versions). */
  deleteReport(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/pl-reports/${id}/all-versions`);
  }
}
