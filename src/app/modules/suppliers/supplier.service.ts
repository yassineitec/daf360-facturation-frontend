import type { HistoryEntry } from '../../shared/history/history-table.component';
import { Injectable, inject }          from '@angular/core';
import { HttpClient, HttpParams }        from '@angular/common/http';
import { Observable, map, catchError, of } from 'rxjs';
import { environment }                   from '../../../environments/environment';
import { fetchAllPages }                 from '../../shared/fetch-all-pages.util';
import {
  SupplierDto, SupplierStatsDto, CreateSupplierRequest, PageResponse, SupplierStatusFilter,
  SupplierExtraFilter,
} from './supplier.model';

@Injectable({ providedIn: 'root' })
export class SupplierService {
  private readonly base = `${environment.factApiUrl}/api/fact/suppliers`;
  private readonly http = inject(HttpClient);

  /** Paginated search — uses GET /search?paysId=&q=&status=&typeId=&hasIban=&hasTva=&page=&size= */
  getSuppliers(params: SupplierExtraFilter & {
    /** Ids finance (`178,63`, drapeaux de la barre) ; null = tout le périmètre du rôle. */
    paysId: number | string | null;
    search?: string;
    /**
     * `ACTIVE` (défaut serveur), `INACTIVE` ou `ALL`. Omis = actifs seuls, ce que
     * faisait cet endpoint avant d'accepter le paramètre.
     */
    status?: SupplierStatusFilter;
    page?: number;
    size?: number;
    /** `colonne,asc|desc` — clé de colonne du tableau, traduite côté serveur (SupplierService.SORT_COLUMNS). */
    sort?: string | null;
  }): Observable<PageResponse<SupplierDto>> {
    let p = new HttpParams()
      .set('page', String(params.page ?? 0))
      .set('size', String(params.size ?? 20));
    if (params.paysId) p = p.set('paysId', String(params.paysId));
    if (params.search) p = p.set('q', params.search);
    // `ACTIVE` n'est pas envoyé : c'est déjà le défaut serveur, et une requête sans
    // filtre est ce que les autres appelants émettent.
    if (params.status && params.status !== 'ACTIVE') p = p.set('status', params.status);
    p = this.withExtraFilter(p, params);
    if (params.sort) p = p.set('sort', params.sort);
    return this.http.get<PageResponse<SupplierDto>>(`${this.base}/search`, { params: p });
  }

  /**
   * Statistiques de la liste affichée — complétude bancaire, complétude fiscale, couverture
   * géographique —, comptées côté client sur TOUTES les pages de `GET /search`, avec la MÊME
   * recherche, le même statut et les mêmes filtres type / IBAN / TVA que la liste. Avant,
   * elles lisaient `GET /?paysId=` (actifs seuls, sans recherche) et ne suivaient ni la
   * recherche ni le statut.
   */
  getStats(paysId: number | string | null, filter: SupplierExtraFilter = {},
           search?: string, status?: SupplierStatusFilter): Observable<SupplierStatsDto> {
    return fetchAllPages<SupplierDto>((page, size) =>
      this.getSuppliers({ ...filter, paysId, search: search?.trim() || undefined, status, page, size })).pipe(
      map(list => ({
        total:     list.length,
        withIban:  list.filter(s => !!s.iban).length,
        withTva:   list.filter(s => !!s.numeroTva).length,
        countries: new Set(list.map(s => s.paysId).filter(Boolean)).size,
      })),
      catchError(() => of({ total: 0, withIban: 0, withTva: 0, countries: 0 } as SupplierStatsDto)),
    );
  }

  /** Type / IBAN / TVA, communs à `/search` et à `GET /?paysId=` (tuiles). */
  private withExtraFilter(p: HttpParams, f: SupplierExtraFilter): HttpParams {
    // Types cochés : paramètres RÉPÉTÉS (jamais joints par une virgule).
    for (const id of f.typeId == null ? [] : Array.isArray(f.typeId) ? f.typeId : [f.typeId]) {
      p = p.append('typeId', String(id));
    }
    if (f.hasIban != null) p = p.set('hasIban', String(f.hasIban));
    if (f.hasTva != null)  p = p.set('hasTva',  String(f.hasTva));
    return p;
  }

  getSupplier(id: number): Observable<SupplierDto> {
    return this.http.get<SupplierDto>(`${this.base}/${id}`);
  }

  /** Fil « Activité » de la fiche : création, modifications (IBAN compris), désactivation. */
  getSupplierHistory(id: number): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>(`${this.base}/${id}/historique`);
  }

  create(dto: CreateSupplierRequest): Observable<SupplierDto> {
    return this.http.post<SupplierDto>(this.base, dto);
  }

  update(id: number, dto: Partial<CreateSupplierRequest>): Observable<SupplierDto> {
    return this.http.patch<SupplierDto>(`${this.base}/${id}`, dto);
  }

  /**
   * Change le pays du fournisseur (`PATCH /{id}/pays`) — réservé à FACT_SUPER_ADMIN.
   * Le serveur génère un nouveau code dans la séquence du pays choisi et vérifie que la
   * catégorie existe dans ce pays.
   */
  changePays(id: number, paysId: number, typeId: number | null): Observable<SupplierDto> {
    return this.http.patch<SupplierDto>(`${this.base}/${id}/pays`, { paysId, typeId });
  }

  /**
   * Désactivation (`DELETE /{id}` → `isActive = false`).
   *
   * Il n'y a **pas** de réactivation : aucun endpoint ne remet `isActive` à vrai, et de
   * toute façon ni la liste ni la recherche ne renvoient les inactifs, donc un
   * fournisseur désactivé sort du référentiel visible. L'ancienne fiche proposait un
   * bouton « Réactiver » qui ne pouvait jamais s'afficher ni fonctionner.
   */
  deactivate(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }
}
