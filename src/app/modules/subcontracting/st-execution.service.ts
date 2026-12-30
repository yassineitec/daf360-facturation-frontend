import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  PayStSituationRequest, SaveStAvenantRequest, SaveStSituationRequest, SaveStTarifLigneRequest, StAvenantDto,
  StBudgetDto, StFactureDto, StPendingSituationDto, StSituationDto, StSyntheseDetailDto, StSyntheseDto, StTarifLigneDto,
  ValidateStSituationRequest,
} from './subcontracting.model';

/** Exécution d'une sous-traitance (chantier 2) — paramétrage, situations, facture, paiement,
 *  budget, avenants — et synthèse des sous-traitants (chantier 3). */
@Injectable({ providedIn: 'root' })
export class StExecutionService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.factApiUrl}/api/fact`;

  // ── Paramétrage ──────────────────────────────────────────────────────────
  tarifs(ordreId: number): Observable<StTarifLigneDto[]> {
    return this.http.get<StTarifLigneDto[]>(`${this.base}/ordres-st/${ordreId}/tarifs`);
  }
  createTarif(ordreId: number, req: SaveStTarifLigneRequest): Observable<StTarifLigneDto> {
    return this.http.post<StTarifLigneDto>(`${this.base}/ordres-st/${ordreId}/tarifs`, req);
  }
  updateTarif(ordreId: number, ligneId: number, req: SaveStTarifLigneRequest): Observable<StTarifLigneDto> {
    return this.http.put<StTarifLigneDto>(`${this.base}/ordres-st/${ordreId}/tarifs/${ligneId}`, req);
  }
  /** Supprimée si inutilisée, désactivée sinon : le serveur renvoie la ligne. */
  deleteTarif(ordreId: number, ligneId: number): Observable<StTarifLigneDto> {
    return this.http.delete<StTarifLigneDto>(`${this.base}/ordres-st/${ordreId}/tarifs/${ligneId}`);
  }

  // ── Situations ───────────────────────────────────────────────────────────
  /** Situations soumises de toutes les sous-traitances du périmètre (FACT_MANAGE_ST). */
  pendingSituations(): Observable<StPendingSituationDto[]> {
    return this.http.get<StPendingSituationDto[]>(`${this.base}/situations-st/a-valider`);
  }
  situations(ordreId: number): Observable<StSituationDto[]> {
    return this.http.get<StSituationDto[]>(`${this.base}/ordres-st/${ordreId}/situations`);
  }
  createSituation(ordreId: number, req: SaveStSituationRequest): Observable<StSituationDto> {
    return this.http.post<StSituationDto>(`${this.base}/ordres-st/${ordreId}/situations`, req);
  }
  updateSituation(sid: number, req: SaveStSituationRequest): Observable<StSituationDto> {
    return this.http.put<StSituationDto>(`${this.base}/situations-st/${sid}`, req);
  }
  deleteSituation(sid: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/situations-st/${sid}`);
  }
  submitSituation(sid: number): Observable<StSituationDto> {
    return this.http.post<StSituationDto>(`${this.base}/situations-st/${sid}/soumettre`, {});
  }
  validateSituation(sid: number, req: ValidateStSituationRequest): Observable<StSituationDto> {
    return this.http.post<StSituationDto>(`${this.base}/situations-st/${sid}/valider`, req);
  }
  refuseSituation(sid: number, motif: string): Observable<StSituationDto> {
    return this.http.post<StSituationDto>(`${this.base}/situations-st/${sid}/refuser`, { motif });
  }
  correctSituation(sid: number): Observable<StSituationDto> {
    return this.http.post<StSituationDto>(`${this.base}/situations-st/${sid}/corriger`, {});
  }
  paySituation(sid: number, req: PayStSituationRequest): Observable<StSituationDto> {
    return this.http.post<StSituationDto>(`${this.base}/situations-st/${sid}/payer`, req);
  }
  attachInvoice(sid: number, numero: string, date: string, montant: number | null, file: File): Observable<StSituationDto> {
    const fd = new FormData();
    fd.append('numero', numero);
    fd.append('date', date);
    if (montant != null) fd.append('montant', String(montant));
    fd.append('file', file);
    return this.http.post<StSituationDto>(`${this.base}/situations-st/${sid}/facture`, fd);
  }
  downloadInvoice(sid: number): Observable<Blob> {
    return this.http.get(`${this.base}/situations-st/${sid}/facture`, { responseType: 'blob' });
  }

  // ── Budget et avenants ───────────────────────────────────────────────────
  budget(ordreId: number): Observable<StBudgetDto> {
    return this.http.get<StBudgetDto>(`${this.base}/ordres-st/${ordreId}/budget`);
  }
  avenants(ordreId: number): Observable<StAvenantDto[]> {
    return this.http.get<StAvenantDto[]>(`${this.base}/ordres-st/${ordreId}/avenants`);
  }
  createAvenant(ordreId: number, req: SaveStAvenantRequest): Observable<StAvenantDto> {
    return this.http.post<StAvenantDto>(`${this.base}/ordres-st/${ordreId}/avenants`, req);
  }
  updateAvenant(aid: number, req: SaveStAvenantRequest): Observable<StAvenantDto> {
    return this.http.put<StAvenantDto>(`${this.base}/avenants-st/${aid}`, req);
  }
  deleteAvenant(aid: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/avenants-st/${aid}`);
  }
  submitAvenant(aid: number): Observable<StAvenantDto> {
    return this.http.post<StAvenantDto>(`${this.base}/avenants-st/${aid}/soumettre`, {});
  }

  // ── Synthèse (chantier 3) ────────────────────────────────────────────────
  /** `paysList` : drapeaux de la barre (`178,63`) ; null = périmètre du rôle. */
  synthese(paysList: string | null, currency: string): Observable<StSyntheseDto> {
    let params = new HttpParams().set('currency', currency);
    if (paysList) params = params.set('paysId', paysList);
    return this.http.get<StSyntheseDto>(`${this.base}/sous-traitants/synthese`, { params });
  }
  /** Onglet « Factures » de la fiche : factures déposées sur les situations du sous-traitant. */
  factures(sousTraitantId: number, currency: string): Observable<StFactureDto[]> {
    return this.http.get<StFactureDto[]>(`${this.base}/sous-traitants/${sousTraitantId}/factures`,
      { params: new HttpParams().set('currency', currency) });
  }
  syntheseDetail(sousTraitantId: number, currency: string): Observable<StSyntheseDetailDto> {
    return this.http.get<StSyntheseDetailDto>(`${this.base}/sous-traitants/${sousTraitantId}/synthese`,
      { params: new HttpParams().set('currency', currency) });
  }
}
