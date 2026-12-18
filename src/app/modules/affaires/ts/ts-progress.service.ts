import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { EmailPreviewDto } from '../wip/wip.model';
import { TsProgressSummaryDto, TsRegieWipLine, TsRegieWipPreview, TsTauxDto } from './ts-progress.model';
import { RegieSelectionBody, RegieTimesheetCollaborators, RegieTimesheetEntries } from '../wip/regie-timesheet.model';

/** `montantSaisi` is set only in "Montant" mode — mirrors WipTauxSubmitBody (wip.service.ts)
 * exactly. */
export interface TsTauxSubmitBody {
  periodDateFrom: string;
  periodDateTo: string;
  tauxSaisi: number;
  commentaire?: string | null;
  montantSaisi?: number | null;
  emailSubject?: string | null;
  emailBody?: string | null;
}

/** TS's own incremental WIP declaration loop — calls the TsProgressBillingController
 * endpoints directly, mirroring WipService's AV methods exactly (scoped by tsId instead of
 * affaireId). */
@Injectable({ providedIn: 'root' })
export class TsProgressService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.factApiUrl}/api/fact/billing/ts-taux`;
  private readonly opts = { withCredentials: true };

  getSummaryForAffaire(affaireId: number): Observable<TsProgressSummaryDto[]> {
    return this.http.get<TsProgressSummaryDto[]>(`${this.base}/affaire/${affaireId}/summary`, this.opts);
  }

  getTauxHistory(tsId: number): Observable<TsTauxDto[]> {
    return this.http.get<TsTauxDto[]>(`${this.base}/${tsId}/taux`, this.opts);
  }

  submitTaux(tsId: number, body: TsTauxSubmitBody): Observable<TsTauxDto> {
    return this.http.post<TsTauxDto>(`${this.base}/${tsId}/taux`, body, this.opts);
  }

  updateTaux(tauxId: number, body: TsTauxSubmitBody): Observable<TsTauxDto> {
    return this.http.put<TsTauxDto>(`${this.base}/taux/${tauxId}`, body, this.opts);
  }

  /** Suppression logique (is_deleted) ; la ligne de facturation liée est annulée. */
  deleteTaux(tauxId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/taux/${tauxId}`, this.opts);
  }

  /** Restauration : une déclaration EN_ATTENTE retrouve une ligne « en attente client ». */
  restoreTaux(tauxId: number): Observable<TsTauxDto> {
    return this.http.post<TsTauxDto>(`${this.base}/taux/${tauxId}/restore`, {}, this.opts);
  }

  /** Déclarations supprimées d'un TS, avec `deletedAt` / `deletedBy`. */
  getDeletedTauxHistory(tsId: number): Observable<TsTauxDto[]> {
    return this.http.get<TsTauxDto[]>(`${this.base}/${tsId}/taux/deleted`, this.opts);
  }

  /** Read-only: the exact client email submitTaux()/updateTaux() would send for this body,
   * without persisting or sending anything — lets the TS WIP tab show a review-and-confirm
   * popup before the user triggers the real submit. */
  previewTauxEmail(tsId: number, body: TsTauxSubmitBody, excludeTauxId?: number | null): Observable<EmailPreviewDto> {
    // excludeTauxId : la déclaration en cours de modification, hors cumul engagé (2026-12-18).
    const params: Record<string, string> = excludeTauxId ? { excludeTauxId: String(excludeTauxId) } : {};
    return this.http.post<EmailPreviewDto>(`${this.base}/${tsId}/taux/preview-email`, body,
      { ...this.opts, params });
  }

  /** Records what the client actually confirmed — moves the linked line from
   * EN_ATTENTE_CLIENT to EN_ATTENTE_DF, where the shared DF approval queue picks it up
   * unchanged. */
  enterClientAmount(tsId: number, tauxId: number, clientApprovedAmount: number): Observable<unknown> {
    return this.http.patch(
      `${this.base}/${tsId}/taux/${tauxId}/client-amount`,
      { clientApprovedAmount }, this.opts);
  }

  // ── TS en régie (TsRegieWipController) — les heures du timesheet au taux du TS ──

  private readonly regieBase = `${environment.factApiUrl}/api/fact/billing/ts-regie`;

  /** Collaborateurs configurés du TS ayant pointé sur l'affaire parente (module timesheet). */
  regieCollaborators(tsId: number, dateFrom: string, dateTo: string): Observable<RegieTimesheetCollaborators> {
    return this.http.get<RegieTimesheetCollaborators>(`${this.regieBase}/${tsId}/timesheet/collaborators`,
      { ...this.opts, params: { dateFrom, dateTo } });
  }

  /** Entrées timesheet (documents, WBS, heures) d'un collaborateur du TS. */
  regieEntries(tsId: number, userId: number, dateFrom: string, dateTo: string): Observable<RegieTimesheetEntries> {
    return this.http.get<RegieTimesheetEntries>(`${this.regieBase}/${tsId}/timesheet/hours`,
      { ...this.opts, params: { userId, dateFrom, dateTo } });
  }

  /** Calcul sur les entrées choisies (relues côté serveur). */
  regiePreview(tsId: number, body: RegieSelectionBody): Observable<TsRegieWipPreview> {
    return this.http.post<TsRegieWipPreview>(`${this.regieBase}/${tsId}/preview`, body, this.opts);
  }

  regieLines(tsId: number): Observable<TsRegieWipLine[]> {
    return this.http.get<TsRegieWipLine[]>(`${this.regieBase}/${tsId}/lines`, this.opts);
  }

  regiePreviewEmail(tsId: number, body: RegieSelectionBody): Observable<EmailPreviewDto> {
    return this.http.post<EmailPreviewDto>(`${this.regieBase}/${tsId}/validate/preview-email`, body, this.opts);
  }

  regieValidate(tsId: number, body: RegieSelectionBody): Observable<TsRegieWipLine> {
    return this.http.post<TsRegieWipLine>(`${this.regieBase}/${tsId}/validate`, body, this.opts);
  }

  regieClientAmount(tsId: number, lineId: number, clientApprovedAmount: number): Observable<TsRegieWipLine> {
    return this.http.patch<TsRegieWipLine>(`${this.regieBase}/${tsId}/lines/${lineId}/client-amount`,
      { clientApprovedAmount }, this.opts);
  }

  regieCancel(tsId: number, lineId: number): Observable<TsRegieWipLine> {
    return this.http.post<TsRegieWipLine>(`${this.regieBase}/${tsId}/lines/${lineId}/cancel`, null, this.opts);
  }

  /** Résumé / Détails / Heures par semaine des heures CHOISIES — même classeur que l'affaire. */
  regieExport(affaireId: number, tsId: number, body: RegieSelectionBody, lang: string): Observable<Blob> {
    return this.http.post(`${environment.factApiUrl}/api/fact/affaires/${affaireId}/wip/export/ts-regie/${tsId}/tm.xlsx`,
      body, { params: { lang }, responseType: 'blob', withCredentials: true });
  }
}
