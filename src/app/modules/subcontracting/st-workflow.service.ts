import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  DecisionTourRequest, OstDetailDto, ReponseTourRequest, SaveSousTraitanceRequest,
  StApprovalTierDto, StPendingApprovalDto, UpdateOffreRequest,
} from './subcontracting.model';

/** Cycle de vie d'une sous-traitance (chantier 1) et matrice de validation. */
@Injectable({ providedIn: 'root' })
export class StWorkflowService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.factApiUrl}/api/fact`;

  detail(id: number): Observable<OstDetailDto> { return this.http.get<OstDetailDto>(`${this.base}/ordres-st/${id}`); }
  create(affaireId: number, req: SaveSousTraitanceRequest): Observable<OstDetailDto> {
    return this.http.post<OstDetailDto>(`${this.base}/affaires/${affaireId}/ordres-st`, req);
  }
  update(id: number, req: SaveSousTraitanceRequest): Observable<OstDetailDto> {
    return this.http.put<OstDetailDto>(`${this.base}/ordres-st/${id}`, req);
  }
  /** Change le contact designe (tout statut sauf CLOTUREE/REFUSEE) ; null = aucun. */
  changeContact(id: number, contactId: number | null): Observable<OstDetailDto> {
    return this.http.put<OstDetailDto>(`${this.base}/ordres-st/${id}/contact`, { contactId });
  }
  remove(id: number): Observable<void> { return this.http.delete<void>(`${this.base}/ordres-st/${id}`); }
  approve(id: number, stepId: number, commentaire?: string | null): Observable<OstDetailDto> {
    return this.http.post<OstDetailDto>(`${this.base}/ordres-st/${id}/etapes/${stepId}/valider`, { commentaire: commentaire ?? null });
  }
  /** Refus d'une étape. Phase NEGOCIATION : `nouveauMontant` (contre-proposition d'ARX) obligatoire,
   *  motif facultatif ; autres phases : motif obligatoire. */
  reject(id: number, stepId: number, commentaire: string | null, nouveauMontant?: number | null): Observable<OstDetailDto> {
    return this.http.post<OstDetailDto>(`${this.base}/ordres-st/${id}/etapes/${stepId}/refuser`,
      { commentaire, nouveauMontant: nouveauMontant ?? null });
  }
  /** Demande du sous-traitant (premier montant) : ouvre le tour 1, seulement s'il n'existe aucun tour. */
  openFirstRequest(id: number, req: UpdateOffreRequest): Observable<OstDetailDto> {
    return this.http.post<OstDetailDto>(`${this.base}/ordres-st/${id}/tours`, req);
  }
  /** Modifie la proposition du tour en cours (tant que l'autre partie n'a pas répondu). */
  updateOffer(id: number, tourId: number, req: UpdateOffreRequest): Observable<OstDetailDto> {
    return this.http.put<OstDetailDto>(`${this.base}/ordres-st/${id}/tours/${tourId}/offre`, req);
  }
  /** Saisit la réponse de l'autre partie à la proposition du tour. */
  respond(id: number, tourId: number, req: ReponseTourRequest): Observable<OstDetailDto> {
    return this.http.post<OstDetailDto>(`${this.base}/ordres-st/${id}/tours/${tourId}/reponse`, req);
  }
  /** Suite donnée à une contre-proposition : ACCEPTE / REFUSE, ou RELANCE (relancePar + nouvelle offre). */
  decide(id: number, tourId: number, req: DecisionTourRequest): Observable<OstDetailDto> {
    return this.http.post<OstDetailDto>(`${this.base}/ordres-st/${id}/tours/${tourId}/decision`, req);
  }
  attachContract(id: number, description: string, file: File): Observable<OstDetailDto> {
    const fd = new FormData();
    fd.append('description', description);
    fd.append('file', file);
    return this.http.post<OstDetailDto>(`${this.base}/ordres-st/${id}/contrat`, fd);
  }
  contractUrl(id: number): string { return `${this.base}/ordres-st/${id}/contrat`; }
  downloadContract(id: number): Observable<Blob> {
    return this.http.get(this.contractUrl(id), { responseType: 'blob' });
  }
  /** Contrat en attente → active sans contrat (le contrat se joint ensuite). */
  activateWithoutContract(id: number): Observable<OstDetailDto> {
    return this.http.post<OstDetailDto>(`${this.base}/ordres-st/${id}/activer`, {});
  }
  changeStatus(id: number, action: 'suspendre' | 'reactiver' | 'cloturer'): Observable<OstDetailDto> {
    return this.http.post<OstDetailDto>(`${this.base}/ordres-st/${id}/${action}`, {});
  }
  pending(): Observable<StPendingApprovalDto[]> {
    return this.http.get<StPendingApprovalDto[]>(`${this.base}/ordres-st/a-valider`);
  }

  listTiers(paysId: number): Observable<StApprovalTierDto[]> {
    return this.http.get<StApprovalTierDto[]>(`${this.base}/st-approval-tiers`, { params: new HttpParams().set('paysId', paysId) });
  }
  roles(): Observable<string[]> { return this.http.get<string[]>(`${this.base}/st-approval-tiers/roles`); }
  saveTier(t: StApprovalTierDto): Observable<StApprovalTierDto> {
    const body = { paysId: t.paysId, minAmountEur: t.minAmountEur, maxAmountEur: t.maxAmountEur, isActive: t.isActive, roles: t.roles };
    return t.id ? this.http.put<StApprovalTierDto>(`${this.base}/st-approval-tiers/${t.id}`, body)
                : this.http.post<StApprovalTierDto>(`${this.base}/st-approval-tiers`, body);
  }
  deleteTier(id: number): Observable<void> { return this.http.delete<void>(`${this.base}/st-approval-tiers/${id}`); }

  /** Message d'erreur affichable : clé i18n `SUBCONTRACTING.WF.ERR.<rule>` si connue, sinon le détail serveur. */
  static errorKey(err: unknown): { key: string | null; detail: string } {
    const e = err as { error?: { rule?: string; detail?: string }; message?: string };
    return { key: e?.error?.rule ? `SUBCONTRACTING.WF.ERR.${e.error.rule}` : null,
             detail: e?.error?.detail ?? e?.message ?? '' };
  }
}
