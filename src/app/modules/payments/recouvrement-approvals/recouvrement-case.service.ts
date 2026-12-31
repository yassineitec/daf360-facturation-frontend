import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Observable, catchError, map, of } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  ApprovalDecisionRequest, ApprovalHistoryDto, ApprovalHistoryQuery, ApprovalInboxDto,
  ContentiousRequestDto, CreateContentiousRequest, CreateWriteOffRequest, DisputeCaseDto,
  DunningEventHistoryDto, OpenDisputeRequest, ReceivableSummaryDto, RecouvrementSettingsDto,
  SectionResult, WriteOffRequestDto,
} from './recouvrement-case.model';
import { approvalHistoryParams } from './recouvrement-approvals.logic';
import type { DunningOverrideRequestDto } from '../recouvrement-queue/recouvrement-dunning.model';

/**
 * Dossier de recouvrement d'une facture (F.06 WP1F.2 / WP1F.4) : litiges, demandes de contentieux
 * et de passage en perte, boîte d'approbation.
 *
 * Le serveur borne tout au périmètre pays de l'appelant (403) et applique les règles quatre yeux ;
 * le front ne fait que transmettre. Mêmes conventions HTTP que les autres services du remote
 * (base `factApiUrl`, intercepteurs pour le jeton et les cookies).
 */
@Injectable({ providedIn: 'root' })
export class RecouvrementCaseService {
  private readonly api  = `${environment.factApiUrl}/api/fact`;
  private readonly rec  = `${this.api}/recouvrement`;
  private readonly http = inject(HttpClient);

  // ── Litiges ────────────────────────────────────────────────────────────────

  /** Historique des litiges de la facture, le plus récent d'abord. */
  disputes(invoiceId: number): Observable<DisputeCaseDto[]> {
    return this.http.get<DisputeCaseDto[]>(`${this.api}/invoices/${invoiceId}/disputes`);
  }

  /** Ouverture — `disputedAmount` absent = tout le reste dû (serveur). */
  openDispute(invoiceId: number, req: OpenDisputeRequest): Observable<unknown> {
    const body: OpenDisputeRequest = { reason: req.reason };
    if (req.disputedAmount != null) body.disputedAmount = req.disputedAmount;
    return this.http.post(`${this.api}/invoices/${invoiceId}/dispute`, body);
  }

  /** Résolution — le champ attendu par `ResolveDisputeRequest` est `resolutionNotes`. */
  resolveDispute(invoiceId: number, resolutionNotes: string | null): Observable<unknown> {
    return this.http.post(`${this.api}/invoices/${invoiceId}/dispute/resolve`, { resolutionNotes });
  }

  // ── Contentieux ───────────────────────────────────────────────────────────

  contentiousHistory(invoiceId: number): Observable<ContentiousRequestDto[]> {
    return this.http.get<ContentiousRequestDto[]>(`${this.rec}/invoices/${invoiceId}/contentious-requests`);
  }

  requestContentious(invoiceId: number, req: CreateContentiousRequest): Observable<ContentiousRequestDto> {
    return this.http.post<ContentiousRequestDto>(`${this.rec}/invoices/${invoiceId}/contentious-requests`, req);
  }

  approveContentious(id: number, side: 'RH' | 'CD', note: string | null): Observable<ContentiousRequestDto> {
    const path = side === 'RH' ? 'approve-rh' : 'approve-cd';
    return this.http.post<ContentiousRequestDto>(`${this.rec}/contentious-requests/${id}/${path}`,
      { note } satisfies ApprovalDecisionRequest);
  }

  rejectContentious(id: number, note: string): Observable<ContentiousRequestDto> {
    return this.http.post<ContentiousRequestDto>(`${this.rec}/contentious-requests/${id}/reject`,
      { note } satisfies ApprovalDecisionRequest);
  }

  cancelContentious(id: number): Observable<ContentiousRequestDto> {
    return this.http.post<ContentiousRequestDto>(`${this.rec}/contentious-requests/${id}/cancel`, {});
  }

  // ── Perte ─────────────────────────────────────────────────────────────────

  writeOffHistory(invoiceId: number): Observable<WriteOffRequestDto[]> {
    return this.http.get<WriteOffRequestDto[]>(`${this.rec}/invoices/${invoiceId}/write-off-requests`);
  }

  requestWriteOff(invoiceId: number, req: CreateWriteOffRequest): Observable<WriteOffRequestDto> {
    return this.http.post<WriteOffRequestDto>(`${this.rec}/invoices/${invoiceId}/write-off-requests`, req);
  }

  approveWriteOff(id: number, note: string | null): Observable<WriteOffRequestDto> {
    return this.http.post<WriteOffRequestDto>(`${this.rec}/write-off-requests/${id}/approve`,
      { note } satisfies ApprovalDecisionRequest);
  }

  rejectWriteOff(id: number, note: string): Observable<WriteOffRequestDto> {
    return this.http.post<WriteOffRequestDto>(`${this.rec}/write-off-requests/${id}/reject`,
      { note } satisfies ApprovalDecisionRequest);
  }

  cancelWriteOff(id: number): Observable<WriteOffRequestDto> {
    return this.http.post<WriteOffRequestDto>(`${this.rec}/write-off-requests/${id}/cancel`, {});
  }

  // ── Boîte d'approbation ───────────────────────────────────────────────────

  /** Demandes PENDING sur lesquelles l'appelant peut agir ; `paysId` absent = son périmètre. */
  inbox(paysId?: number | null): Observable<ApprovalInboxDto> {
    let params = new HttpParams();
    if (paysId != null) params = params.set('paysId', String(paysId));
    return this.http.get<ApprovalInboxDto>(`${this.rec}/approvals/inbox`, { params });
  }

  /**
   * Décisions passées (APPROVED / REJECTED / CANCELLED), la plus récente d'abord, paginées serveur.
   * Contentieux avec une permission d'approbation de contentieux, pertes avec FACT_APPROVE_WRITE_OFF,
   * les deux avec FACT_MANAGE_PAYMENT (filtrage serveur).
   */
  approvalHistory(q: ApprovalHistoryQuery = {}): Observable<ApprovalHistoryDto> {
    return this.http.get<ApprovalHistoryDto>(`${this.rec}/approvals/history`,
      { params: new HttpParams({ fromObject: approvalHistoryParams(q) }) });
  }

  // ── Fiche : créance et chronologie de relance ─────────────────────────────

  /** La créance de la facture (statut, reste dû, tranche) ; 404 quand il n'y en a pas. */
  receivable(invoiceId: number): Observable<ReceivableSummaryDto> {
    return this.http.get<ReceivableSummaryDto>(`${this.rec}/invoices/${invoiceId}/receivable`);
  }

  /** Tous les événements de relance de la facture, quel que soit leur statut, le plus récent d'abord. */
  dunningEvents(invoiceId: number): Observable<DunningEventHistoryDto[]> {
    return this.http.get<DunningEventHistoryDto[]>(`${this.rec}/invoices/${invoiceId}/dunning-events`);
  }

  // ── Saut d'étape (F.06 phase 2, WP2.3) ────────────────────────────────────

  /** Demandes de saut d'étape de la facture, la plus récente d'abord. */
  overrideHistory(invoiceId: number): Observable<DunningOverrideRequestDto[]> {
    return this.http.get<DunningOverrideRequestDto[]>(`${this.rec}/invoices/${invoiceId}/override-requests`);
  }

  /** Approbation (FACT_APPROVE_DUNNING_OVERRIDE, jamais le demandeur) : l'étape est sautée, la suivante proposée. */
  approveOverride(id: number, note: string | null): Observable<DunningOverrideRequestDto> {
    return this.http.post<DunningOverrideRequestDto>(`${this.rec}/override-requests/${id}/approve`,
      { note } satisfies ApprovalDecisionRequest);
  }

  /** Refus : note obligatoire ; le palier reste. */
  rejectOverride(id: number, note: string): Observable<DunningOverrideRequestDto> {
    return this.http.post<DunningOverrideRequestDto>(`${this.rec}/override-requests/${id}/reject`,
      { note } satisfies ApprovalDecisionRequest);
  }

  /** Annulation par le demandeur, tant que la demande est en attente. */
  cancelOverride(id: number): Observable<DunningOverrideRequestDto> {
    return this.http.post<DunningOverrideRequestDto>(`${this.rec}/override-requests/${id}/cancel`, {});
  }

  // ── Paramètres (bornes d'ancienneté) ──────────────────────────────────────

  settings(paysId: number): Observable<RecouvrementSettingsDto> {
    return this.http.get<RecouvrementSettingsDto>(`${this.rec}/settings`,
      { params: new HttpParams().set('paysId', String(paysId)) });
  }
}

/**
 * Lecture d'une section de fiche qui ne doit jamais casser la page : 403 → `forbidden`
 * (section masquée + note), autre erreur → `failed`, et dans les deux cas `fallback` en données.
 */
export function asSection<T>(source: Observable<T>, fallback: T): Observable<SectionResult<T>> {
  return source.pipe(
    map(data => ({ data, forbidden: false, failed: false })),
    catchError((err: unknown) => of({
      data: fallback,
      forbidden: err instanceof HttpErrorResponse && err.status === 403,
      failed: !(err instanceof HttpErrorResponse && err.status === 403),
    })),
  );
}

/**
 * Comme `asSection`, mais un 404 n'est pas une erreur : la ressource n'existe pas (créance absente)
 * et `data` vaut `null` — l'écran retombe alors sur son propre calcul.
 */
export function asOptionalSection<T>(source: Observable<T>): Observable<SectionResult<T | null>> {
  return source.pipe(
    map(data => ({ data: data ?? null, forbidden: false, failed: false })),
    catchError((err: unknown) => {
      const status = err instanceof HttpErrorResponse ? err.status : 0;
      return of({ data: null, forbidden: status === 403, failed: status !== 403 && status !== 404 });
    }),
  );
}
