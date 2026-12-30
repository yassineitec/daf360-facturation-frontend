import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type {
  McrGranularity, McrOverviewDto, McrSettingsDto, McrSnapshotDto, McrWipComparisonDto, UpdateMcrSettingsRequest,
} from './mcr.model';

/**
 * Missing Cash Ratio (F.06 phase 2, WP2F.1 / WP2F.5) — `/api/fact/recouvrement/mcr` et
 * `/settings/{paysId}/mcr`.
 *
 * Lecture : FACT_VIEW_RECOUVREMENT_KPI ; recalcul et paramètres : FACT_MANAGE_RECOUVREMENT_SETTINGS ;
 * toujours dans le périmètre pays de l'appelant (403 sinon). `paysId` absent = l'entité de
 * l'utilisateur (serveur). Mêmes conventions HTTP que les autres services du remote (base
 * `factApiUrl`, l'intercepteur ajoute le jeton et `withCredentials`).
 */
@Injectable({ providedIn: 'root' })
export class McrService {
  private readonly rec  = `${environment.factApiUrl}/api/fact/recouvrement`;
  private readonly http = inject(HttpClient);

  /** Courant, une semaine avant, un mois avant, et le seuil actuel. */
  overview(paysId: number | null): Observable<McrOverviewDto> {
    return this.http.get<McrOverviewDto>(`${this.rec}/mcr`, { params: paysParams(paysId) });
  }

  /** Série `from..to` (AAAA-MM-JJ, 800 jours au plus), chaque jour ou le dernier instantané de chaque semaine ISO. */
  trend(paysId: number | null, from: string, to: string, granularity: McrGranularity): Observable<McrSnapshotDto[]> {
    const params = paysParams(paysId).set('from', from).set('to', to).set('granularity', granularity);
    return this.http.get<McrSnapshotDto[]>(`${this.rec}/mcr/trend`, { params });
  }

  /** Recalcule (remplace) l'instantané du jour de l'entité. */
  run(paysId: number | null): Observable<McrSnapshotDto> {
    return this.http.post<McrSnapshotDto>(`${this.rec}/mcr/run`, null, { params: paysParams(paysId) });
  }

  settings(paysId: number): Observable<McrSettingsDto> {
    return this.http.get<McrSettingsDto>(`${this.rec}/settings/${paysId}/mcr`);
  }

  /** Remplacement complet, validé (et audité) par le serveur. */
  updateSettings(paysId: number, req: UpdateMcrSettingsRequest): Observable<McrSettingsDto> {
    return this.http.put<McrSettingsDto>(`${this.rec}/settings/${paysId}/mcr`, req);
  }

  /**
   * Comparaison des sources du WIP (F.06 phase 3, WP3.4) selon les paramètres enregistrés de l'entité :
   * WIP du P&L (intérimaire) vs outil PM (statut + données manquantes). Lecture seule ; l'historique MCR
   * n'est jamais recalculé.
   */
  wipComparison(paysId: number | null): Observable<McrWipComparisonDto> {
    return this.http.get<McrWipComparisonDto>(`${this.rec}/mcr/wip-comparison`, { params: paysParams(paysId) });
  }
}

function paysParams(paysId: number | null | undefined): HttpParams {
  return paysId != null && paysId > 0 ? new HttpParams().set('paysId', String(paysId)) : new HttpParams();
}
