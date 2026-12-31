import { Injectable, inject }          from '@angular/core';
import { HttpClient, HttpParams }       from '@angular/common/http';
import { Observable, catchError, map, of } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  InvoiceListItem, InvoiceDetail, ReminderDto, InvoicePaymentDto,
  CreateDraftRequest, UpdateDraftRequest, ApproveDecisionRequest,
  RecordPaymentRequest, RecordPaymentResponse, DisputeRequest, CreditNoteRequest,
  InvoiceFilter, PageResponse, PendingCarryForwardDto,
  InvoiceListSummary, InvoiceAffaireGroup,
} from './invoice.model';
import { AffaireListItem, AffaireDetail } from '../affaires/affaire.model';
import type { HistoryEntry } from '../../shared/history/history-table.component';

@Injectable({ providedIn: 'root' })
export class InvoiceService {
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  // ── Invoice CRUD ──────────────────────────────────────────────────────────

  getInvoices(filter: InvoiceFilter = {}): Observable<PageResponse<InvoiceListItem>> {
    let params = this.filterParams(filter)
      .set('page', String(filter.page ?? 0))
      .set('size', String(filter.size ?? 20));
    if (filter.sort)      params = params.set('sort',      filter.sort);
    return this.http.get<PageResponse<InvoiceListItem>>(`${this.base}/invoices`, { params });
  }

  /** Tuiles KPI : mêmes filtres que la liste, sur toutes les factures filtrées. */
  /** `currency` : devise d'affichage ; le serveur convertit comme le P&L (taux mensuels). */
  getInvoiceSummary(filter: InvoiceFilter = {}, currency?: string): Observable<InvoiceListSummary> {
    const params = this.filterParams(filter);
    return this.http.get<InvoiceListSummary>(`${this.base}/invoices/summary`,
      { params: currency ? params.set('currency', currency) : params });
  }

  /** Vue « Par affaire » : mêmes filtres que la liste, une entrée par affaire. */
  getInvoicesByAffaire(filter: InvoiceFilter = {}): Observable<InvoiceAffaireGroup[]> {
    return this.http.get<InvoiceAffaireGroup[]>(`${this.base}/invoices/by-affaire`, { params: this.filterParams(filter) });
  }

  /** Les filtres de l'écran en paramètres (sans pagination ni tri). */
  private filterParams(filter: InvoiceFilter): HttpParams {
    let params = new HttpParams();
    if (filter.paysId)    params = params.set('paysId',    String(filter.paysId));
    // Choix multiples : paramètres RÉPÉTÉS (jamais joints par virgule — un libellé peut en contenir).
    const appendAll = (name: string, v: string | number | (string | number)[] | null | undefined) => {
      for (const x of Array.isArray(v) ? v : [v]) {
        if (x !== null && x !== undefined && x !== '' && x !== 0) params = params.append(name, String(x));
      }
    };
    appendAll('statut',     filter.statut);
    appendAll('affaireId',  filter.affaireId);
    appendAll('clientId',   filter.clientId);
    appendAll('clientType', filter.clientType);
    if (filter.from)      params = params.set('from',      filter.from);
    if (filter.to)        params = params.set('to',        filter.to);
    if (filter.dueFrom)   params = params.set('dueFrom',   filter.dueFrom);
    if (filter.dueTo)     params = params.set('dueTo',     filter.dueTo);
    if (filter.minTtc != null) params = params.set('minTtc', String(filter.minTtc));
    if (filter.maxTtc != null) params = params.set('maxTtc', String(filter.maxTtc));
    if (filter.overdueOnly)    params = params.set('overdueOnly', 'true');
    if (filter.search)    params = params.set('search',    filter.search);
    return params;
  }

  getInvoice(id: number): Observable<InvoiceDetail> {
    return this.http.get<InvoiceDetail>(`${this.base}/invoices/${id}`);
  }

  createDraft(dto: CreateDraftRequest): Observable<InvoiceDetail> {
    return this.http.post<InvoiceDetail>(`${this.base}/invoices`, dto);
  }

  updateDraft(id: number, dto: UpdateDraftRequest): Observable<InvoiceDetail> {
    return this.http.patch<InvoiceDetail>(`${this.base}/invoices/${id}`, dto);
  }

  /** Edits an EMITTED/SENT invoice (zero payments recorded) — same payload shape as
   * updateDraft, same invoice number, PDF regenerated server-side. */
  amendEmittedInvoice(id: number, dto: UpdateDraftRequest): Observable<InvoiceDetail> {
    return this.http.post<InvoiceDetail>(`${this.base}/invoices/${id}/amend`, dto);
  }

  // ── Lifecycle actions ──────────────────────────────────────────────────────

  submit(id: number): Observable<void> {
    return this.http.post<void>(`${this.base}/invoices/${id}/submit`, {});
  }

  approve(id: number, dto: ApproveDecisionRequest): Observable<void> {
    return this.http.post<void>(`${this.base}/invoices/${id}/approve`, dto);
  }

  /** `emissionDate` (`yyyy-MM-dd`) : date saisie dans la modale ; absente → aujourd'hui côté API. */
  emit(id: number, emissionDate?: string): Observable<void> {
    return this.http.post<void>(`${this.base}/invoices/${id}/emit`, emissionDate ? { emissionDate } : {});
  }

  markSent(id: number): Observable<void> {
    return this.http.post<void>(`${this.base}/invoices/${id}/send`, {});
  }

  /** Modification d'un paiement (2026-12-11) — PUT /payments/{id}. */
  updatePayment(paymentId: number, dto: RecordPaymentRequest): Observable<void> {
    return this.http.put<void>(`${this.base}/payments/${paymentId}`, dto);
  }

  recordPayment(id: number, dto: RecordPaymentRequest): Observable<RecordPaymentResponse | null> {
    return this.http.post<RecordPaymentResponse | null>(`${this.base}/invoices/${id}/payment`, dto);
  }

  openDispute(id: number, dto: DisputeRequest): Observable<void> {
    return this.http.post<void>(`${this.base}/invoices/${id}/dispute`, dto);
  }

  /** Le corps suit `ResolveDisputeRequest` (`resolutionNotes`) — `{ notes }` était ignoré par le serveur. */
  resolveDispute(id: number, notes: string | null): Observable<void> {
    return this.http.post<void>(`${this.base}/invoices/${id}/dispute/resolve`, { resolutionNotes: notes });
  }

  createCreditNote(id: number, dto: CreditNoteRequest): Observable<InvoiceDetail> {
    return this.http.post<InvoiceDetail>(`${this.base}/invoices/${id}/credit-note`, dto);
  }

  suspendReminders(id: number, reason: string | null): Observable<void> {
    return this.http.post<void>(`${this.base}/invoices/${id}/suspend-reminders`, { reason });
  }

  reactivateReminders(id: number): Observable<void> {
    return this.http.post<void>(`${this.base}/invoices/${id}/reactivate-reminders`, {});
  }

  getReminders(id: number): Observable<ReminderDto[]> {
    return this.http.get<ReminderDto[]>(`${this.base}/invoices/${id}/reminders`).pipe(
      catchError(() => of([] as ReminderDto[])),
    );
  }

  /** Encaissements déjà enregistrés sur la facture — le pendant lecture de `recordPayment`. */
  getPayments(id: number): Observable<InvoicePaymentDto[]> {
    return this.http.get<InvoicePaymentDto[]>(`${this.base}/invoices/${id}/payments`).pipe(
      catchError(() => of([] as InvoicePaymentDto[])),
    );
  }

  /** Historique de la fiche : cycle, modifications, paiements, litiges, avoirs, relances. */
  getInvoiceHistory(id: number): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>(`${this.base}/invoices/${id}/historique`);
  }

  /** Aperçu PDF non officiel d'un brouillon AV (voir étape Récapitulatif). */
  exportPdfPreview(id: number, lang?: string): Observable<Blob> {
    const params = lang ? new HttpParams().set('lang', lang) : undefined;
    return this.http.get(`${this.base}/invoices/${id}/pdf-preview`, { params, responseType: 'blob' });
  }

  /** Même PDF que exportPdfPreview, avec les valeurs NON ENREGISTRÉES de l'assistant de
   * modification d'un brouillon (même corps que updateDraft) — rien n'est enregistré. */
  previewDraftPdf(id: number, dto: UpdateDraftRequest, lang?: string): Observable<Blob> {
    const params = lang ? new HttpParams().set('lang', lang) : undefined;
    return this.http.post(`${this.base}/invoices/${id}/pdf-preview`, dto, { params, responseType: 'blob' });
  }

  /** WIP non facturé (période déjà clôturée) proposé au picker de la facture manuelle.
   * `billingMode` est un override optionnel : omis, le serveur déduit le mode de l'affaire
   * elle-même (FORFAIT/REGIE/LIVRABLE) comme avant ; passé explicitement (ex. "TS"), il
   * interroge ce mode précis à la place -- nécessaire pour le solde TS, qui n'est jamais
   * le mode propre de l'affaire. */
  getPendingCarryForward(affaireId: number, billingMode?: string): Observable<PendingCarryForwardDto[]> {
    const params = billingMode ? new HttpParams().set('billingMode', billingMode) : undefined;
    return this.http.get<PendingCarryForwardDto[]>(
      `${this.base}/invoices/affaire/${affaireId}/pending-carry-forward`,
      { params },
    );
  }

  // ── Affaire lookup for step 1 ──────────────────────────────────────────────

  searchAffaires(search: string): Observable<AffaireListItem[]> {
    const params = new HttpParams().set('search', search).set('size', '10').set('page', '0');
    return this.http.get<PageResponse<AffaireListItem>>(`${this.base}/affaires`, { params }).pipe(
      map(r => r.content),
      catchError(() => of([] as AffaireListItem[])),
    );
  }
}
