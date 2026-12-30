import { Injectable, inject }          from '@angular/core';
import { HttpClient, HttpParams }       from '@angular/common/http';
import { Observable, catchError, map, of, shareReplay, tap } from 'rxjs';
import { fetchAllPages } from '../../shared/fetch-all-pages.util';

export interface EmployeeCostRates {
  cost: number | null;
  tauxIntercompany: number | null;
  tauxVente: number | null;
}
import { environment } from '../../../environments/environment';
import {
  AffaireListItem, AffaireDetail, RafDetailsDto, AffaireKpisDto,
  TsDto, TsRegieConsumption, UpdateAffaireRequest, ChangerStatutRequest,
  CreateTsRequest, UpdateTsRequest, TsHistoryEntry, AffaireHistoryEntry, ValiderTsRequest, AffaireFilter,
  ClientDto, UserRefDto, PaysRefDto, PageResponse, AffairesSummary,
  AffaireInvoiceItem, AffairePaymentItem,
  TmWorkedHoursLine, AffaireRessourceRef,
  AffaireRessourceManageDto, AddAffaireRessourceRequest, UpdateResourceRateRequest,
  AffaireWorkedHoursSummaryDto, AffaireChartsDto, AffaireChartsQuery, DeletedAffaireItem,
} from './affaire.model';

@Injectable({ providedIn: 'root' })
export class AffaireService {
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  // ── Affaires ─────────────────────────────────────────────────────────

  getAffaires(filter: AffaireFilter = {}): Observable<PageResponse<AffaireListItem>> {
    let params = new HttpParams()
      .set('page', String(filter.page ?? 0))
      .set('size', String(filter.size ?? 18));
    if (filter.paysId)   params = params.set('paysId',   String(filter.paysId));
    if (filter.search)   params = params.set('search',   filter.search);
    params = appendMultiFilters(params, filter);
    if (filter.dateDebutFrom) params = params.set('dateDebutFrom', filter.dateDebutFrom);
    if (filter.dateDebutTo)   params = params.set('dateDebutTo',   filter.dateDebutTo);
    if (filter.wipFrom)       params = params.set('wipFrom',       filter.wipFrom);
    if (filter.wipTo)         params = params.set('wipTo',         filter.wipTo);
    if (filter.sort)          params = params.set('sort',          filter.sort);

    return this.http.get<PageResponse<AffaireListItem>>(`${this.base}/affaires`, { params });
  }

  /**
   * Les agrégats des tuiles. Mêmes filtres que `getAffaires` — moins `page`/`size`,
   * qui n'ont pas de sens ici : le total porte sur l'ensemble, pas sur une tranche.
   */
  getAffairesSummary(filter: AffaireFilter = {}): Observable<AffairesSummary> {
    let params = new HttpParams();
    if (filter.paysId)   params = params.set('paysId',   String(filter.paysId));
    if (filter.search)   params = params.set('search',   filter.search);
    params = appendMultiFilters(params, filter);
    if (filter.dateDebutFrom) params = params.set('dateDebutFrom', filter.dateDebutFrom);
    if (filter.dateDebutTo)   params = params.set('dateDebutTo',   filter.dateDebutTo);
    if (filter.wipFrom)       params = params.set('wipFrom',       filter.wipFrom);
    if (filter.wipTo)         params = params.set('wipTo',         filter.wipTo);

    return this.http.get<AffairesSummary>(`${this.base}/affaires/summary`, { params });
  }

  getAffaire(id: number): Observable<AffaireDetail> {
    return this.http.get<AffaireDetail>(`${this.base}/affaires/${id}`);
  }

  /** One user by id, including a deactivated one -- unlike {@link getUsers}, a picker that
   *  only lists people currently selectable. Used to resolve a historical actor reference. */
  getUser(id: number): Observable<UserRefDto> {
    return this.http.get<UserRefDto>(`${this.base}/ref/users/${id}`);
  }

  getAffaireRaf(id: number): Observable<RafDetailsDto> {
    return this.http.get<RafDetailsDto>(`${this.base}/affaires/${id}/raf`);
  }

  getAffaireKpis(id: number): Observable<AffaireKpisDto> {
    return this.http.get<AffaireKpisDto>(`${this.base}/affaires/${id}/kpis`);
  }

  /** Les deux graphiques de la vue d'ensemble (WIP / paiements), agrégés côté serveur. */
  getAffaireCharts(id: number, q: AffaireChartsQuery): Observable<AffaireChartsDto> {
    let params = new HttpParams()
      .set('granularity', q.granularity)
      .set('includeTs', String(q.includeTs));
    if (q.from) params = params.set('from', q.from);
    if (q.to)   params = params.set('to',   q.to);
    return this.http.get<AffaireChartsDto>(`${this.base}/affaires/${id}/charts`, { params });
  }

  updateAffaire(id: number, dto: UpdateAffaireRequest): Observable<AffaireDetail> {
    return this.http.patch<AffaireDetail>(`${this.base}/affaires/${id}`, dto);
  }

  /**
   * Bascule l'entité PROPRIÉTAIRE de l'affaire — distincte de `updateAffaire` : réservée
   * à `FACT_SUPER_ADMIN` côté serveur, et protégée par une garde anti-collision de
   * référence (le serveur refuse si `(reference, nouveau pays)` existe déjà).
   */
  changeOwnerEntity(id: number, paysId: number,
                    opts: { renumber?: boolean; reference?: string | null } = {}): Observable<AffaireDetail> {
    return this.http.patch<AffaireDetail>(`${this.base}/affaires/${id}/owner-entity`, {
      paysId, renumber: opts.renumber ?? false, reference: opts.reference ?? null,
    });
  }

  /** Aperçu de la prochaine référence automatique d'une entité (AFF-EG-2026-0008) — non réservée. */
  nextReference(paysId: number): Observable<{ reference: string }> {
    return this.http.get<{ reference: string }>(`${this.base}/affaires/next-reference`, { params: { paysId } });
  }

  validerBudget(id: number): Observable<void> {
    return this.http.post<void>(`${this.base}/affaires/${id}/valider-budget`, {});
  }

  changerStatut(id: number, req: ChangerStatutRequest): Observable<void> {
    return this.http.post<void>(`${this.base}/affaires/${id}/changer-statut`, req);
  }

  deleteAffaire(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/affaires/${id}`);
  }

  restoreAffaire(id: number): Observable<unknown> {
    return this.http.post(`${this.base}/affaires/${id}/restore`, {});
  }

  /** Brouillons supprimés du périmètre (mêmes drapeaux que la liste). */
  getDeletedAffaires(paysId: string | null): Observable<DeletedAffaireItem[]> {
    let params = new HttpParams();
    if (paysId) params = params.set('paysId', paysId);
    return this.http.get<DeletedAffaireItem[]>(`${this.base}/affaires/deleted`, { params });
  }

  // ── Travaux supplémentaires ──────────────────────────────────────────

  getTS(affaireId: number): Observable<TsDto[]> {
    return this.http.get<TsDto[]>(`${this.base}/affaires/${affaireId}/ts`);
  }

  /** Heures et coût des TS en régie (timesheet) — à part de `getTS` : le timesheet peut être lent. */
  getTsRegieConsumption(affaireId: number): Observable<TsRegieConsumption[]> {
    return this.http.get<TsRegieConsumption[]>(`${this.base}/affaires/${affaireId}/ts/regie-consumption`);
  }

  getTsById(tsId: number): Observable<TsDto> {
    return this.http.get<TsDto>(`${this.base}/ts/${tsId}`);
  }

  createTS(affaireId: number, dto: CreateTsRequest): Observable<TsDto> {
    return this.http.post<TsDto>(`${this.base}/affaires/${affaireId}/ts`, dto);
  }

  updateTS(tsId: number, dto: UpdateTsRequest): Observable<TsDto> {
    return this.http.put<TsDto>(`${this.base}/ts/${tsId}`, dto);
  }

  /** « Annuler » : décision métier (statut ANNULE), le TS reste visible avec son historique. */
  annulerTS(tsId: number, motif: string | null): Observable<TsDto> {
    return this.http.post<TsDto>(`${this.base}/ts/${tsId}/annuler`, { motif });
  }

  /** « Supprimer » : suppression logique (is_deleted = 1), restaurable. */
  deleteTS(tsId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/ts/${tsId}`);
  }

  restoreTS(tsId: number): Observable<TsDto> {
    return this.http.post<TsDto>(`${this.base}/ts/${tsId}/restore`, {});
  }

  /** TS supprimés de l'affaire, avec `deletedAt` / `deletedBy`. */
  getDeletedTS(affaireId: number): Observable<TsDto[]> {
    return this.http.get<TsDto[]>(`${this.base}/affaires/${affaireId}/ts/deleted`);
  }

  getTsHistory(tsId: number): Observable<TsHistoryEntry[]> {
    return this.http.get<TsHistoryEntry[]>(`${this.base}/ts/${tsId}/historique`);
  }

  /** Historique de l'affaire (affaire_events), du plus récent au plus ancien. */
  getAffaireHistory(affaireId: number): Observable<AffaireHistoryEntry[]> {
    return this.http.get<AffaireHistoryEntry[]>(`${this.base}/affaires/${affaireId}/historique`);
  }

  validerTechnique(tsId: number, req: ValiderTsRequest): Observable<TsDto> {
    return this.http.post<TsDto>(`${this.base}/ts/${tsId}/valider-technique`, req);
  }

  validerCommerciale(tsId: number, req: ValiderTsRequest): Observable<TsDto> {
    return this.http.post<TsDto>(`${this.base}/ts/${tsId}/valider-commerciale`, req);
  }

  // ── Invoices & Payments (affaire-scoped) ─────────────────────────────

  /** TOUTES les factures de l'affaire (toutes les pages) : l'onglet Factures cherche, filtre,
   *  compte et exporte côté navigateur, et la fiche en tire ses totaux de paiement. */
  getAffaireInvoices(affaireId: number): Observable<AffaireInvoiceItem[]> {
    return fetchAllPages<AffaireInvoiceItem>((page, size) =>
      this.http.get<PageResponse<AffaireInvoiceItem>>(`${this.base}/invoices`, {
        params: new HttpParams()
          .set('affaireId', String(affaireId))
          .set('page', String(page))
          .set('size', String(size)),
      })).pipe(
      catchError(() => of([] as AffaireInvoiceItem[])),
    );
  }

  /** Suppression logique d'un brouillon (V129) : ses lignes repartent en attente DF, la
   * facture reste en archive, restaurable. */
  deleteDraftInvoice(invoiceId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/billing/df/invoices/${invoiceId}`);
  }

  /** Restauration : les lignes sont revalidées dans la même facture (refusé si elles ont
   * été traitées entre-temps). */
  restoreDraftInvoice(invoiceId: number): Observable<void> {
    return this.http.post<void>(`${this.base}/billing/df/invoices/${invoiceId}/restore`, {});
  }

  /** Brouillons supprimés de l'affaire, avec `deletedAt` / `deletedBy`. */
  getDeletedInvoices(affaireId: number): Observable<AffaireInvoiceItem[]> {
    const params = new HttpParams().set('affaireId', String(affaireId));
    return this.http.get<AffaireInvoiceItem[]>(`${this.base}/invoices/deleted`, { params }).pipe(
      catchError(() => of([] as AffaireInvoiceItem[])),
    );
  }

  getDeletedPayments(affaireId: number): Observable<AffairePaymentItem[]> {
    const params = new HttpParams().set('affaireId', String(affaireId));
    return this.http.get<AffairePaymentItem[]>(`${this.base}/payments/deleted`, { params }).pipe(
      catchError(() => of([] as AffairePaymentItem[])),
    );
  }

  deletePayment(paymentId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/payments/${paymentId}`);
  }

  restorePayment(paymentId: number): Observable<void> {
    return this.http.post<void>(`${this.base}/payments/${paymentId}/restore`, {});
  }

  getAffairePayments(affaireId: number): Observable<AffairePaymentItem[]> {
    const params = new HttpParams().set('affaireId', String(affaireId));
    return this.http.get<AffairePaymentItem[]>(`${this.base}/payments`, { params }).pipe(
      catchError(() => of([] as AffairePaymentItem[])),
    );
  }

  // ── Reference data ───────────────────────────────────────────────────

  /** TOUS les clients du périmètre (toutes les pages) — options des listes déroulantes, qui
   *  s'arrêtaient sinon aux 200 premiers. */
  getClients(): Observable<ClientDto[]> {
    return fetchAllPages<ClientDto>((page, size) =>
      this.http.get<PageResponse<ClientDto> | ClientDto[]>(`${this.base}/clients`, {
        params: new HttpParams().set('page', String(page)).set('size', String(size)),
      // Réponse non paginée (tableau) : tout est déjà là, les pages suivantes sont vides.
      }).pipe(map(res => ({ content: Array.isArray(res) ? (page === 0 ? res : []) : res.content })))).pipe(
      catchError(() => of([] as ClientDto[])),
    );
  }

  getUsers(): Observable<UserRefDto[]> {
    return this.http.get<UserRefDto[]>(`${this.base}/ref/users`).pipe(
      catchError(() => of([] as UserRefDto[])),
    );
  }

  getResponsableUsers(roleName: string): Observable<UserRefDto[]> {
    const params = new HttpParams().set('roleName', roleName);
    return this.http.get<UserRefDto[]>(`${this.base}/ref/users/by-role`, { params }).pipe(
      catchError(() => of([] as UserRefDto[])),
    );
  }

  getEmployeeCost(email: string, paysId: number): Observable<EmployeeCostRates | null> {
    const params = new HttpParams().set('email', email).set('paysId', String(paysId));
    return this.http.get<EmployeeCostRates>(`${this.base}/ref/employee-cost`, { params }).pipe(
      catchError(() => of(null)),
    );
  }

  getRessources(affaireId: number): Observable<AffaireRessourceRef[]> {
    return this.http.get<AffaireRessourceRef[]>(`${this.base}/affaires/${affaireId}/ressources`).pipe(
      catchError(() => of([])),
    );
  }

  getTmWorkedHours(affaireId: number, dateFrom: string, dateTo: string): Observable<TmWorkedHoursLine[]> {
    const params = new HttpParams().set('dateFrom', dateFrom).set('dateTo', dateTo);
    return this.http.get<TmWorkedHoursLine[]>(`${this.base}/affaires/${affaireId}/tm-worked-hours`, { params }).pipe(
      catchError(() => of([])),
    );
  }

  // ── Ressources — management tab (active + inactive, add / deactivate / edit rate) ────

  getAllRessources(affaireId: number): Observable<AffaireRessourceManageDto[]> {
    return this.http.get<AffaireRessourceManageDto[]>(`${this.base}/affaires/${affaireId}/ressources/all`).pipe(
      catchError(() => of([])),
    );
  }

  addRessource(affaireId: number, dto: AddAffaireRessourceRequest): Observable<AffaireRessourceManageDto> {
    return this.http.post<AffaireRessourceManageDto>(`${this.base}/affaires/${affaireId}/ressources`, dto);
  }

  deactivateRessource(affaireId: number, ressourceId: number): Observable<void> {
    return this.http.patch<void>(`${this.base}/affaires/${affaireId}/ressources/${ressourceId}/deactivate`, {});
  }

  /** Suppression logique (V128) — distincte de la désactivation : la ressource est masquée,
   * restaurable. */
  deleteRessource(affaireId: number, ressourceId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/affaires/${affaireId}/ressources/${ressourceId}`);
  }

  restoreRessource(affaireId: number, ressourceId: number): Observable<AffaireRessourceManageDto> {
    return this.http.post<AffaireRessourceManageDto>(
      `${this.base}/affaires/${affaireId}/ressources/${ressourceId}/restore`, {});
  }

  getDeletedRessources(affaireId: number): Observable<AffaireRessourceManageDto[]> {
    return this.http.get<AffaireRessourceManageDto[]>(`${this.base}/affaires/${affaireId}/ressources/deleted`).pipe(
      catchError(() => of([])),
    );
  }

  updateRessourceRate(affaireId: number, ressourceId: number, dto: UpdateResourceRateRequest): Observable<unknown> {
    return this.http.patch(`${this.base}/affaires/${affaireId}/ressources/${ressourceId}/rate`, dto);
  }

  getRessourcesWorkedHours(affaireId: number): Observable<AffaireWorkedHoursSummaryDto[]> {
    return this.http.get<AffaireWorkedHoursSummaryDto[]>(`${this.base}/affaires/${affaireId}/ressources/worked-hours`).pipe(
      catchError(() => of([])),
    );
  }

  /**
   * Référentiel des pays, mémorisé pour la session.
   *
   * Il est lu par l'assistant, la liste (une ligne sur deux affiche un pays) et la fiche
   * affaire : sans `shareReplay`, chaque écran — et chaque changement de page de la liste —
   * relancerait le même appel pour une table qui ne bouge pas. `catchError` est DANS le
   * pipe partagé pour qu'un échec ne fige pas un cache vide indéfiniment... voir plus bas.
   */
  private paysCache$?: Observable<PaysRefDto[]>;

  /** Codes ISO des pays qui ont au moins une affaire (périmètre du rôle) — pour le sélecteur de pays. */
  getUsedPaysIsoCodes(): Observable<string[]> {
    return this.http.get<string[]>(`${this.base}/affaires/pays-utilises`);
  }

  getPays(): Observable<PaysRefDto[]> {
    // Sur échec on ne mémorise rien : le prochain appelant retentera, au lieu de garder
    // une liste vide pour toute la session (les libellés de pays ne reviendraient jamais).
    this.paysCache$ ??= this.http.get<PaysRefDto[]>(`${this.base}/ref/pays`).pipe(
      catchError(() => { this.paysCache$ = undefined; return of([] as PaysRefDto[]); }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.paysCache$;
  }

  private arxEntitiesCache$?: Observable<PaysRefDto[]>;

  /** Only the real ARX legal entities -- feeds the wizard's owner entity picker. */
  getArxEntities(): Observable<PaysRefDto[]> {
    this.arxEntitiesCache$ ??= this.http.get<PaysRefDto[]>(`${this.base}/ref/pays/arx-entities`).pipe(
      catchError(() => { this.arxEntitiesCache$ = undefined; return of([] as PaysRefDto[]); }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.arxEntitiesCache$;
  }

  /**
   * Admin/entity-currency tab only — errors are NOT swallowed here (unlike
   * `getArxEntities()` above) so the admin screen can show a real failure message
   * instead of a silently-empty list, which would be confusing on a config screen.
   */
  /** Toutes les devises actives (liste CURRENCY, tous pays confondus, un code une fois)
   *  — choix de la devise d'une entité ARX. */
  getEntityCurrencies(): Observable<{ id: number; code: string; labelFr: string; labelEn: string }[]> {
    return this.http.get<{ id: number; code: string; labelFr: string; labelEn: string }[]>(
      `${this.base}/ref/pays/currencies`).pipe(catchError(() => of([])));
  }

  /** Fait d'un pays de `pays_ref` une entité ARX, avec sa devise par défaut. */
  addArxEntity(paysId: number, currencyValueId: number): Observable<PaysRefDto> {
    return this.http.post<PaysRefDto>(`${this.base}/ref/pays/arx-entities`, { paysId, currencyValueId }).pipe(
      tap(() => { this.arxEntitiesCache$ = undefined; }),
    );
  }

  updateEntityDevise(id: number, currencyValueId: number): Observable<PaysRefDto> {
    return this.http.patch<PaysRefDto>(`${this.base}/ref/pays/${id}/devise`, { currencyValueId }).pipe(
      tap(() => {
        // Only affects FUTURE getArxEntities() callers, who'll trigger a fresh HTTP
        // request instead of reusing the shared cache: this covers the realistic case
        // (reopening the wizard after an admin edit), not a component that stayed
        // mounted and already holds the old, one-shot-emitted array — shareReplay
        // doesn't push a new value to past subscribers just because the cache was
        // cleared.
        this.arxEntitiesCache$ = undefined;
      }),
    );
  }
}

/**
 * Filtres à choix multiple de la liste : une valeur ou une liste, envoyées en paramètres
 * RÉPÉTÉS (`statut=A&statut=B`) — jamais jointes par une virgule. Vides ignorés.
 */
function appendMultiFilters(params: HttpParams, filter: AffaireFilter): HttpParams {
  const add = (name: string, v: string | number | (string | number)[] | null | undefined) => {
    for (const x of Array.isArray(v) ? v : [v]) {
      if (x === null || x === undefined || x === '' || x === 0) continue;
      params = params.append(name, String(x));
    }
  };
  add('statut',        filter.statut);
  add('clientId',      filter.clientId);
  add('responsableId', filter.responsableId);
  add('billingMode',   filter.billingMode);
  add('clientType',    filter.clientType);
  return params;
}
