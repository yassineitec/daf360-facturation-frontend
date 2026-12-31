import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  CreateProvisionRateChangeRequest, ProvisionRateChangeRequestDto, ProvisionRatesDto, ProvisionRunDto,
  ProvisionRunResult, ProvisionSnapshotDto, ProvisionSnapshotQuery,
} from './provision.model';

/**
 * Provisions des créances (F.06 phase 2, WP2F.2) — `/api/fact/recouvrement/provisions/**`.
 *
 * Le serveur borne tout au périmètre pays de l'appelant (403), contrôle les permissions de chaque
 * geste (`ProvisionController`) et la règle des quatre yeux sur les demandes de taux ; le front ne
 * fait que transmettre. `paysId` absent = l'entité de l'utilisateur (serveur). Mêmes conventions
 * HTTP que les autres services du remote (base `factApiUrl`, intercepteur pour le jeton et les
 * cookies — `withCredentials`).
 *
 * Pas d'export ici : le backend B1 n'en expose pas (les exports comptables arrivent avec B4 → FB2).
 */
@Injectable({ providedIn: 'root' })
export class ProvisionService {
  private readonly base = `${environment.factApiUrl}/api/fact/recouvrement/provisions`;
  private readonly http = inject(HttpClient);

  // ── Taux ──────────────────────────────────────────────────────────────────

  /** Taux en vigueur de l'entité (valeurs DEC5 si elle n'en a pas), et la demande en attente. */
  rates(paysId: number | null): Observable<ProvisionRatesDto> {
    return this.http.get<ProvisionRatesDto>(`${this.base}/rates`, { params: paysParams(paysId) });
  }

  /** Demande de changement — rien n'est appliqué avant l'approbation du Country Director. */
  requestChange(paysId: number, req: CreateProvisionRateChangeRequest): Observable<ProvisionRateChangeRequestDto> {
    return this.http.put<ProvisionRateChangeRequestDto>(`${this.base}/rates/${paysId}`, req);
  }

  /** Historique des demandes de l'entité, la plus récente d'abord ; `status` facultatif. */
  rateRequests(paysId: number | null, status?: string | null): Observable<ProvisionRateChangeRequestDto[]> {
    let params = paysParams(paysId);
    if (status?.trim()) params = params.set('status', status.trim());
    return this.http.get<ProvisionRateChangeRequestDto[]>(`${this.base}/rate-requests`, { params });
  }

  approveRequest(id: number, note: string | null): Observable<ProvisionRateChangeRequestDto> {
    return this.http.post<ProvisionRateChangeRequestDto>(`${this.base}/rate-requests/${id}/approve`, { note });
  }

  /** Refus : note obligatoire (serveur). */
  rejectRequest(id: number, note: string): Observable<ProvisionRateChangeRequestDto> {
    return this.http.post<ProvisionRateChangeRequestDto>(`${this.base}/rate-requests/${id}/reject`, { note });
  }

  /** Annulation par le demandeur, tant que la demande est en attente. */
  cancelRequest(id: number): Observable<ProvisionRateChangeRequestDto> {
    return this.http.post<ProvisionRateChangeRequestDto>(`${this.base}/rate-requests/${id}/cancel`, {});
  }

  // ── Propositions ──────────────────────────────────────────────────────────

  /** (Re)calcul d'une période `AAAA-MM` (défaut serveur : mois en cours). 409 si la période est revue. */
  run(paysId: number | null, period: string | null): Observable<ProvisionRunResult> {
    let params = paysParams(paysId);
    if (period?.trim()) params = params.set('period', period.trim());
    return this.http.post<ProvisionRunResult>(`${this.base}/run`, null, { params });
  }

  /** Les propositions de l'entité, la période la plus récente d'abord. */
  periods(paysId: number | null): Observable<ProvisionRunDto[]> {
    return this.http.get<ProvisionRunDto[]>(`${this.base}/periods`, { params: paysParams(paysId) });
  }

  /** Une proposition : en-tête, totaux par tranche, page de lignes. 404 si la période n'a pas de proposition. */
  snapshot(q: ProvisionSnapshotQuery): Observable<ProvisionSnapshotDto> {
    let params = paysParams(q.paysId ?? null)
      .set('page', String(Math.max(0, Math.floor(q.page ?? 0))))
      .set('size', String(Math.min(200, Math.max(1, Math.floor(q.size ?? 50)))));
    if (q.period?.trim()) params = params.set('period', q.period.trim());
    if (q.bucket?.trim()) params = params.set('bucket', q.bucket.trim());
    return this.http.get<ProvisionSnapshotDto>(`${this.base}/snapshot`, { params });
  }

  /** Revue de la période entière (note facultative) : la proposition passe REVIEWED et se fige. */
  review(paysId: number | null, period: string, note: string | null): Observable<ProvisionRunDto> {
    const params = paysParams(paysId).set('period', period);
    return this.http.post<ProvisionRunDto>(`${this.base}/review`, { note }, { params });
  }
}

function paysParams(paysId: number | null | undefined): HttpParams {
  return paysId != null && paysId > 0 ? new HttpParams().set('paysId', String(paysId)) : new HttpParams();
}
