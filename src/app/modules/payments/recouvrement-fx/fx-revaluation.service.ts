import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type {
  FxCloseResponse, FxLinesQuery, FxRevaluationLinesDto, FxRevaluationRunDto, FxRunResponse,
} from './fx-revaluation.model';

/** Plafond du serveur (`FxRevaluationService.MAX_PAGE_SIZE`). */
export const FX_MAX_PAGE_SIZE = 200;

/**
 * Instantanés de réévaluation de change (F.06 phase 3, WP3.3) — `/api/fact/recouvrement/fx-revaluation`.
 *
 * Lecture FACT_VIEW_FX_SNAPSHOT ; calcul et verrou FACT_MANAGE_RECOUVREMENT_SETTINGS ; toujours dans le
 * périmètre pays de l'appelant (403 sinon). `paysId` absent = l'entité de l'utilisateur (serveur). Mêmes
 * conventions HTTP que les autres services du remote (base `factApiUrl`, l'intercepteur ajoute le jeton et
 * `withCredentials`). Le front ne fait que transmettre : le serveur juge (mois terminé, mois qui vient de
 * se terminer, verrou, note obligatoire s'il manque des taux).
 */
@Injectable({ providedIn: 'root' })
export class FxRevaluationService {
  private readonly base = `${environment.factApiUrl}/api/fact/recouvrement/fx-revaluation`;
  private readonly http = inject(HttpClient);

  /** Les mois de l'entité, le plus récent d'abord. */
  runs(paysId: number | null): Observable<FxRevaluationRunDto[]> {
    return this.http.get<FxRevaluationRunDto[]>(`${this.base}/runs`, { params: paysParams(paysId) });
  }

  /** Un mois : en-tête, totaux par paire (tout l'instantané), page de lignes. 404 sans instantané. */
  lines(q: FxLinesQuery): Observable<FxRevaluationLinesDto> {
    let params = paysParams(q.paysId)
      .set('page', String(Math.max(0, Math.floor(q.page ?? 0))))
      .set('size', String(Math.min(FX_MAX_PAGE_SIZE, Math.max(1, Math.floor(q.size ?? 50)))));
    if (q.period?.trim()) params = params.set('period', q.period.trim());
    if (q.reportingCurrency?.trim()) params = params.set('reportingCurrency', q.reportingCurrency.trim().toUpperCase());
    return this.http.get<FxRevaluationLinesDto>(`${this.base}/lines`, { params });
  }

  /** (Re)calcul d'un mois `AAAA-MM` (défaut serveur : le mois qui vient de se terminer). 409 si verrouillé. */
  run(paysId: number | null, period: string | null): Observable<FxRunResponse> {
    let params = paysParams(paysId);
    if (period?.trim()) params = params.set('period', period.trim());
    return this.http.post<FxRunResponse>(`${this.base}/run`, null, { params });
  }

  /** Verrou explicite du mois (note obligatoire côté serveur s'il manque des taux). 409 si déjà verrouillé. */
  close(paysId: number | null, period: string, note: string | null): Observable<FxCloseResponse> {
    const params = paysParams(paysId).set('period', period);
    return this.http.post<FxCloseResponse>(`${this.base}/close`, { note }, { params });
  }
}

function paysParams(paysId: number | null | undefined): HttpParams {
  return paysId != null && paysId > 0 ? new HttpParams().set('paysId', String(paysId)) : new HttpParams();
}
