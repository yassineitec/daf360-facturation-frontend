import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  SousTraitantDto, OSTDto, CoutSTDto, MarginDto,
  LinkableCostInvoiceDto, CostInvoiceOstLinkDto, OstCandidateDto,
  CreateSousTraitantRequest, CreateCoutSTRequest, OstListDto, StFiltreIndexDto,
} from './subcontracting.model';

@Injectable({ providedIn: 'root' })
export class SubcontractingService {
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  // ── Sous-traitants ─────────────────────────────────────────────────────

  /** `paysId` : un id finance, ou plusieurs (`178,63`) ; null = tout le périmètre du rôle.
   *  `includeInactive` : désactivés compris (liste avec filtre « Inactif », fiche d'un inactif). */
  listSousTraitants(paysId: number | string | null, includeInactive = false): Observable<SousTraitantDto[]> {
    let params = paysId ? new HttpParams().set('paysId', String(paysId)) : new HttpParams();
    if (includeInactive) params = params.set('includeInactive', 'true');
    return this.http.get<SousTraitantDto[]>(`${this.base}/sous-traitants`, { params });
  }

  /** Filtres Affaire / Période de facture de l'onglet Sous-traitants (mêmes drapeaux que la liste). */
  filtreIndex(paysId: number | string | null): Observable<StFiltreIndexDto[]> {
    const params = paysId ? new HttpParams().set('paysId', String(paysId)) : new HttpParams();
    return this.http.get<StFiltreIndexDto[]>(`${this.base}/sous-traitants/filtres`, { params });
  }

  // Affaire-scoped: pays is resolved server-side, so no pays param is sent and
  // the pays-isolation interceptor does not block the request (no 403).
  listSousTraitantsForAffaire(affaireId: number): Observable<SousTraitantDto[]> {
    return this.http.get<SousTraitantDto[]>(`${this.base}/affaires/${affaireId}/sous-traitants`);
  }

  createSousTraitant(req: CreateSousTraitantRequest): Observable<SousTraitantDto> {
    return this.http.post<SousTraitantDto>(`${this.base}/sous-traitants`, req);
  }

  updateSousTraitant(id: number, req: CreateSousTraitantRequest): Observable<SousTraitantDto> {
    return this.http.patch<SousTraitantDto>(`${this.base}/sous-traitants/${id}`, req);
  }

  deleteSousTraitant(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/sous-traitants/${id}`);
  }

  // ── Ordres ST ──────────────────────────────────────────────────────────

  /** `currency` : devise d'affichage des montants convertis (taux mensuels du P&L). */
  listOSTByAffaire(affaireId: number, currency?: string | null): Observable<OstListDto> {
    const params = currency ? new HttpParams().set('currency', currency) : undefined;
    return this.http.get<OstListDto>(`${this.base}/affaires/${affaireId}/ordres-st`, { params });
  }

  // ── Coûts ──────────────────────────────────────────────────────────────

  listCouts(ordreId: number): Observable<CoutSTDto[]> {
    return this.http.get<CoutSTDto[]>(`${this.base}/ordres-st/${ordreId}/couts`);
  }

  addCout(ordreId: number, req: CreateCoutSTRequest): Observable<CoutSTDto> {
    return this.http.post<CoutSTDto>(`${this.base}/ordres-st/${ordreId}/couts`, req);
  }

  // ── Lien factures fournisseurs (V145) ──────────────────────────────────

  /** Factures non rattachées de l'entité ; `tous` ignore le fournisseur associé au ST. */
  listLinkableInvoices(ordreId: number, tous: boolean): Observable<LinkableCostInvoiceDto[]> {
    return this.http.get<LinkableCostInvoiceDto[]>(`${this.base}/ordres-st/${ordreId}/factures-rattachables`, {
      params: new HttpParams().set('tous', String(tous)),
    });
  }

  addCoutFromInvoice(ordreId: number, costInvoiceId: number): Observable<CoutSTDto> {
    return this.http.post<CoutSTDto>(`${this.base}/ordres-st/${ordreId}/couts/depuis-facture`, { costInvoiceId });
  }

  /** null quand la facture n'est imputée à aucun OST (204). */
  getInvoiceOstLink(costInvoiceId: number): Observable<CostInvoiceOstLinkDto | null> {
    return this.http.get<CostInvoiceOstLinkDto | null>(`${this.base}/cost-invoices/${costInvoiceId}/ost-link`);
  }

  listOstCandidates(costInvoiceId: number): Observable<OstCandidateDto[]> {
    return this.http.get<OstCandidateDto[]>(`${this.base}/cost-invoices/${costInvoiceId}/ost-candidates`);
  }

  linkInvoiceToOst(costInvoiceId: number, ordreId: number): Observable<CoutSTDto> {
    return this.http.put<CoutSTDto>(`${this.base}/cost-invoices/${costInvoiceId}/ost-link`, { ordreId });
  }

  unlinkInvoice(costInvoiceId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/cost-invoices/${costInvoiceId}/ost-link`);
  }

  removeCout(ordreId: number, coutId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/ordres-st/${ordreId}/couts/${coutId}`);
  }

  // ── Margin + Export ────────────────────────────────────────────────────

  /** `currency` : devise d'affichage ; le serveur convertit chaque montant au taux de son mois. */
  getMargin(affaireId: number, currency?: string): Observable<MarginDto> {
    const params = currency ? new HttpParams().set('currency', currency) : undefined;
    return this.http.get<MarginDto>(`${this.base}/affaires/${affaireId}/marge`, { params });
  }

  exportAccounting(ordreId: number): Observable<Blob> {
    return this.http.get(`${this.base}/ordres-st/${ordreId}/export-accounting`, {
      responseType: 'blob',
    });
  }
}
