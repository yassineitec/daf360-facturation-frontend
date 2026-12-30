import { Injectable, inject }        from '@angular/core';
import { HttpClient, HttpParams }    from '@angular/common/http';
import { Observable, catchError, map, of } from 'rxjs';
import { environment }               from '../../../environments/environment';
import {
  ClientListItemDto, ClientDetailDto, ClientDropdownItemDto,
  ClientStatsDto, CreateClientRequest, ClientFilter, PageResponse, ClientListSummaryDto,
} from './client.model';
import { PaysRefDto } from '../affaires/affaire.model';
import type { HistoryEntry } from '../../shared/history/history-table.component';

/** Valeur simple ou liste → valeurs non vides, en chaînes (paramètres répétés). */
function asList(v: string | number | readonly (string | number)[] | null | undefined): string[] {
  const arr = Array.isArray(v) ? v : v == null ? [] : [v];
  return arr.map(x => String(x)).filter(x => x !== '');
}

@Injectable({ providedIn: 'root' })
export class ClientService {
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  getClients(filter: ClientFilter): Observable<PageResponse<ClientListItemDto>> {
    let params = this.clientFilterParams(filter)
      .set('page', String(filter.page ?? 0))
      .set('size', String(filter.size ?? 20));
    if (filter.sort)              params = params.set('sort',      filter.sort);
    return this.http.get<PageResponse<ClientListItemDto>>(`${this.base}/clients`, { params });
  }

  /** Cartes KPI de la liste : mêmes filtres que {@link getClients}, sur tous les clients filtrés (pas la page). */
  getClientsSummary(filter: ClientFilter): Observable<ClientListSummaryDto> {
    return this.http.get<ClientListSummaryDto>(`${this.base}/clients/summary`,
      { params: this.clientFilterParams(filter) });
  }

  private clientFilterParams(filter: ClientFilter): HttpParams {
    // `paysId` = l'ENTITÉ qui facture (drapeaux de la barre, `178,63`) ; le serveur la borne
    // au périmètre du rôle. Absent = tout le périmètre.
    let params = new HttpParams();
    if (filter.paysId)           params = params.set('paysId',    String(filter.paysId));
    if (filter.search)            params = params.set('search',    filter.search);
    if (filter.isActive != null)  params = params.set('isActive',  String(filter.isActive));
    if (filter.isKycDone != null) params = params.set('isKycDone', String(filter.isKycDone));
    // Filtres à choix multiple : paramètres RÉPÉTÉS (jamais joints par une virgule).
    for (const v of asList(filter.sectorCode)) params = params.append('sectorCode', v);
    // `countryId` is the CLIENT's own country (an address field), not the entity pays.
    for (const v of asList(filter.countryId))  params = params.append('countryId', v);
    for (const v of asList(filter.currency))   params = params.append('currency', v);
    if (filter.hasActiveAffaires != null) {
      params = params.set('hasActiveAffaires', String(filter.hasActiveAffaires));
    }
    for (const v of asList(filter.clientType)) params = params.append('clientType', v);
    if (filter.displayCurrency)   params = params.set('displayCurrency', filter.displayCurrency);
    return params;
  }

  /** Ids `pays_ref` des pays d'ADRESSE présents chez les clients des entités `paysId`
   *  (drapeaux de la barre, `178,63` ; absent = tout le périmètre du rôle). */
  getClientCountryIds(paysId?: string | null): Observable<number[]> {
    let params = new HttpParams();
    if (paysId) params = params.set('paysId', paysId);
    return this.http.get<number[]>(`${this.base}/clients/countries`, { params });
  }

  getClient(id: number): Observable<ClientDetailDto> {
    return this.http.get<ClientDetailDto>(`${this.base}/clients/${id}`);
  }

  /** `currency` : devise d'affichage ; le serveur convertit comme le P&L (taux mensuels). */
  getClientStats(id: number, currency?: string): Observable<ClientStatsDto> {
    const params = currency ? new HttpParams().set('currency', currency) : undefined;
    return this.http.get<ClientStatsDto>(`${this.base}/clients/${id}/stats`, { params });
  }

  /** Historique de la fiche : client, KYC et contacts, du plus récent au plus ancien. */
  getClientHistory(id: number): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>(`${this.base}/clients/${id}/historique`);
  }

  getDropdown(paysId: number): Observable<ClientDropdownItemDto[]> {
    const params = new HttpParams().set('pays', String(paysId));
    return this.http.get<ClientDropdownItemDto[]>(`${this.base}/clients/dropdown`, { params }).pipe(
      catchError(() => of([] as ClientDropdownItemDto[])),
    );
  }

  createClient(dto: CreateClientRequest): Observable<ClientDetailDto> {
    return this.http.post<ClientDetailDto>(`${this.base}/clients`, dto);
  }

  updateClient(id: number, dto: Partial<CreateClientRequest>): Observable<ClientDetailDto> {
    return this.http.patch<ClientDetailDto>(`${this.base}/clients/${id}`, dto);
  }

  validateKyc(id: number): Observable<ClientDetailDto> {
    return this.http.post<ClientDetailDto>(`${this.base}/clients/${id}/validate-kyc`, {});
  }

  revokeKyc(id: number): Observable<ClientDetailDto> {
    return this.http.post<ClientDetailDto>(`${this.base}/clients/${id}/revoke-kyc`, {});
  }

  deactivate(id: number): Observable<void> {
    return this.http.post<void>(`${this.base}/clients/${id}/deactivate`, {});
  }

  reactivate(id: number): Observable<void> {
    return this.http.post<void>(`${this.base}/clients/${id}/reactivate`, {});
  }

  /**
   * Change l'entité ITEC du client (`PATCH /clients/{id}/pays`) — réservé à
   * FACT_SUPER_ADMIN. Le serveur génère un nouveau code client dans l'entité choisie et
   * vérifie le nom (unique par entité) et le secteur (paramétré par entité).
   */
  changeClientPays(id: number, paysId: number, sectorId: number | null): Observable<ClientDetailDto> {
    return this.http.patch<ClientDetailDto>(`${this.base}/clients/${id}/pays`, { paysId, sectorId });
  }

  /** Codes ISO des entités qui ont au moins un client (périmètre du rôle) — pour le sélecteur de pays. */
  getUsedPaysIsoCodes(): Observable<string[]> {
    return this.http.get<string[]>(`${this.base}/clients/pays-utilises`);
  }

  getPays(): Observable<PaysRefDto[]> {
    return this.http.get<PaysRefDto[]>(`${this.base}/ref/pays`).pipe(
      catchError(() => of([] as PaysRefDto[])),
    );
  }

  /**
   * Les pays où DAF360 détient réellement quelque chose (compte, client, affaire, valeur de
   * liste déjà paramétrée) — le sélecteur d'entité de l'administration. À ne pas confondre
   * avec `getPays()`, qui rend les 194 pays possibles pour une ADRESSE client (V75).
   */
  getPaysInUse(): Observable<PaysRefDto[]> {
    return this.http.get<PaysRefDto[]>(`${this.base}/ref/pays/in-use`).pipe(
      catchError(() => of([] as PaysRefDto[])),
    );
  }

  getMyPays(): Observable<number | null> {
    return this.http.get<{ paysId: number }>(`${this.base}/ref/me`).pipe(
      map(r => r.paysId),
      catchError(() => of(null)),
    );
  }
}
