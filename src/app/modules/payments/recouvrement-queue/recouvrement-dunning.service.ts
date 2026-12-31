import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  CreateOverrideRequest, DunningActionResult, DunningDraft, DunningEventDetail, DunningOverrideRequestDto,
  DunningPreviewRequest, DunningQueueFilter, DunningQueueRow, LogDunningActionRequest, OverrideEligibilityDto,
  PageResponse, SendDunningRequest,
} from './recouvrement-dunning.model';

/**
 * File de relance du recouvrement (F.06 WP1F.1) — `/api/fact/recouvrement/dunning/**`.
 *
 * Le serveur borne tout au périmètre pays de l'appelant et à la règle de visibilité des
 * paliers (rôle du palier dans l'entité, propriétaire nominatif, ou vue complète avec
 * FACT_MANAGE_PAYMENT) : le front ne fait que transmettre les filtres.
 */
@Injectable({ providedIn: 'root' })
export class RecouvrementDunningService {
  private readonly base = `${environment.factApiUrl}/api/fact/recouvrement/dunning`;
  private readonly http = inject(HttpClient);

  /** Propositions PROPOSED visibles, triées par date de déclenchement (serveur). */
  queue(filter: DunningQueueFilter = {}): Observable<PageResponse<DunningQueueRow>> {
    let params = new HttpParams()
      .set('page', String(filter.page ?? 0))
      .set('size', String(filter.size ?? 20));
    params = withCommonFilters(params, filter);
    if (filter.step?.trim()) params = params.set('step', filter.step.trim());
    return this.http.get<PageResponse<DunningQueueRow>>(`${this.base}/queue`, { params });
  }

  /** Compteurs par palier (mêmes filtres que la file, sauf le palier). */
  counts(filter: Pick<DunningQueueFilter, 'paysId' | 'agingBucket'> = {}): Observable<Record<string, number>> {
    const params = withCommonFilters(new HttpParams(), filter);
    return this.http.get<Record<string, number>>(`${this.base}/queue/counts`, { params });
  }

  detail(eventId: number): Observable<DunningEventDetail> {
    return this.http.get<DunningEventDetail>(`${this.base}/${eventId}`);
  }

  /** Envoi du brouillon relu — clic humain uniquement ; le garde-fou serveur décide si un courriel part. */
  send(eventId: number, req: SendDunningRequest): Observable<DunningActionResult> {
    return this.http.post<DunningActionResult>(`${this.base}/${eventId}/send`, req);
  }

  /** Action menée hors plateforme (appel, réunion, courrier, autre) — notes obligatoires. */
  log(eventId: number, req: LogDunningActionRequest): Observable<DunningActionResult> {
    return this.http.post<DunningActionResult>(`${this.base}/${eventId}/log`, req);
  }

  /** Aperçu d'un brouillon (autre langue, ou texte édité) — rien n'est envoyé ni enregistré. */
  preview(req: DunningPreviewRequest): Observable<DunningDraft> {
    return this.http.post<DunningDraft>(`${this.base}/templates/preview`, req);
  }

  // ── Saut d'étape (F.06 phase 2, WP2.3) ────────────────────────────────────

  /** Le saut d'étape peut-il être demandé sur cette proposition (client sans réponse depuis N jours ouvrés) ? */
  overrideEligibility(eventId: number): Observable<OverrideEligibilityDto> {
    return this.http.get<OverrideEligibilityDto>(`${this.base}/${eventId}/override-eligibility`);
  }

  /** Demande de saut d'étape, adressée au Country Director (FACT_ACT_DUNNING). */
  requestOverride(eventId: number, req: CreateOverrideRequest): Observable<DunningOverrideRequestDto> {
    return this.http.post<DunningOverrideRequestDto>(`${this.base}/${eventId}/override-requests`, req);
  }
}

function withCommonFilters(params: HttpParams, filter: Pick<DunningQueueFilter, 'paysId' | 'agingBucket'>): HttpParams {
  // `paysId` = liste d'ids séparés par des virgules ; Spring la lit comme List<Long>.
  if (filter.paysId?.trim()) params = params.set('paysId', filter.paysId.trim());
  if (filter.agingBucket?.trim()) params = params.set('agingBucket', filter.agingBucket.trim());
  return params;
}
