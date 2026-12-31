import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { AccountingExportKind, RecouvrementKpiDto } from './kpi.model';
import { exportPath } from './kpi.logic';

/**
 * Indicateurs et exports comptables du recouvrement (F.06 phase 2, WP2F.6) :
 * - `GET /api/fact/recouvrement/kpi` — FACT_VIEW_RECOUVREMENT_KPI ;
 * - `GET /api/fact/recouvrement/exports/{receipts|write-offs|provisions}.xlsx` — FACT_EXPORT_ACCOUNTING.
 *
 * UNE entité à la fois, toujours dans le périmètre pays de l'appelant (403 sinon) ; `paysId` absent =
 * l'entité de l'utilisateur. Les fichiers arrivent en `Blob` et passent par l'aide de téléchargement
 * commune (`ExportService.download` : nom du fichier, état du bouton, message du serveur en toast).
 */
@Injectable({ providedIn: 'root' })
export class RecouvrementReportsService {
  private readonly rec  = `${environment.factApiUrl}/api/fact/recouvrement`;
  private readonly http = inject(HttpClient);

  /** Indicateurs ; `from` / `to` (AAAA-MM-JJ) bornent seulement le taux de perte. */
  kpi(q: { paysId: number | null; currency?: string | null; from?: string | null; to?: string | null }): Observable<RecouvrementKpiDto> {
    let params = new HttpParams();
    if (q.paysId != null && q.paysId > 0) params = params.set('paysId', String(q.paysId));
    if (q.currency?.trim()) params = params.set('currency', q.currency.trim());
    if (q.from?.trim()) params = params.set('from', q.from.trim());
    if (q.to?.trim()) params = params.set('to', q.to.trim());
    return this.http.get<RecouvrementKpiDto>(`${this.rec}/kpi`, { params });
  }

  /** Un export comptable ; `params` vient de `exportParams` (kpi.logic). */
  exportFile(kind: AccountingExportKind, params: Record<string, string>): Observable<Blob> {
    return this.http.get(`${this.rec}/exports/${exportPath(kind)}`, { params, responseType: 'blob' });
  }
}
