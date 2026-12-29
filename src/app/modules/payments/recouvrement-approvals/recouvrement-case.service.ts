import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Observable, catchError, map, of } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  ApprovalDecisionRequest, ApprovalInboxDto, ContentiousRequestDto, CreateContentiousRequest,
  CreateWriteOffRequest, DisputeCaseDto, OpenDisputeRequest, RecouvrementSettingsDto, SectionResult,
  WriteOffRequestDto,
} from './recouvrement-case.model';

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
