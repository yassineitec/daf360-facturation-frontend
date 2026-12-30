import type { HistoryEntry } from '../../shared/history/history-table.component';
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, catchError, map, of, shareReplay } from 'rxjs';
import { Store } from '@ngrx/store';
import { selectSelectedCountryId } from '@khalilrebhiitec/daf360';
import { environment } from '../../../environments/environment';
import {
  BankTransaction, CreateManualTransactionRequest, ImportSummary, MatchReasonDto, UnmatchedSummaryDto,
} from './payment.model';
import { InvoiceListItem, PageResponse } from '../invoicing/invoice.model';
import { HeaderPaysService } from '../../core/header-pays.service';
import { ClientService } from '../clients/client.service';
import { toSignal } from '@angular/core/rxjs-interop';

/**
 * Rapprochement bancaire.
 *
 * Le pays est le drapeau de la navbar (store partagé avec le shell), lu ICI plutôt que passé
 * par chaque appelant : l'import de relevé et la saisie manuelle partent de composants enfants
 * (dropzone, modale), et tous doivent viser la même entité que les listes affichées. Le serveur
 * résout un `paysId` absent (« Tous les pays ») vers le pays de l'utilisateur, et
 * PaysIsolationInterceptor refuse un pays hors de la portée du rôle.
 */
@Injectable({ providedIn: 'root' })
export class ReconciliationService {
  private readonly base = `${environment.factApiUrl}/api/fact/bank-reconciliation`;
  private readonly http = inject(HttpClient);
  /** Ids FINANCE de tous les drapeaux cochés (`178,63`) ; undefined = « Tous les pays ». */
  private readonly headerPaysList = inject(HeaderPaysService).paysList;
  /** Le pays de l'utilisateur côté FINANCE (`/ref/me`). */
  private readonly ownPaysId = toSignal(inject(ClientService).getMyPays(), { initialValue: null });

  /**
   * Les entités LISTÉES (relevés, factures candidates, export) : tous les drapeaux cochés ;
   * null = tout le périmètre du rôle.
   */
  listPays(): string | null {
    return this.headerPaysList() ?? null;
  }

  /**
   * L'entité d'une action ou d'un total qui n'en prend qu'UNE (import d'un relevé, saisie
   * manuelle, synthèse des non-rapprochés — des montants dans une seule devise) : un drapeau
   * → ce pays ; aucun → null (le serveur prend le pays de l'utilisateur) ; plusieurs → le
   * pays de l'utilisateur s'il est coché, sinon le premier coché.
   */
  paysId(): number | null {
    const ids = (this.listPays() ?? '').split(',').map(Number).filter(id => Number.isInteger(id) && id > 0);
    if (ids.length <= 1) return ids[0] ?? null;
    const own = this.ownPaysId();
    return own != null && ids.includes(own) ? own : ids[0];
  }

  /** `?paysId=` d'UNE entité quand il y en a une, rien sinon. */
  private paysParams(): HttpParams {
    const id = this.paysId();
    return id != null ? new HttpParams().set('paysId', String(id)) : new HttpParams();
  }

  /** `?paysId=178,63` des entités listées, rien pour « Tous les pays ». */
  private listParams(): HttpParams {
    const pays = this.listPays();
    return pays ? new HttpParams().set('paysId', pays) : new HttpParams();
  }

  /**
   * Import d'un relevé de l'entité de l'action ; `bankAccountId` (F.06 phase 3) rattache le relevé à
   * un compte actif de cette entité — le serveur refuse un autre compte, un compte inactif ou un
   * fichier dans une autre devise que celle du compte (422, message affiché).
   */
  importFile(file: File, format: 'OFX' | 'CAMT053', bankAccountId?: number | null): Observable<ImportSummary> {
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('format', format);
    if (bankAccountId != null) fd.append('bankAccountId', String(bankAccountId));
    // Content-Type intentionally not set — browser sets multipart boundary automatically
    return this.http.post<ImportSummary>(`${this.base}/import`, fd, { params: this.paysParams() });
  }

  /** Fil « Activité » du rapprochement (imports, rapprochements, rejets, acomptes). */
  getHistory(): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>(`${this.base}/historique`, { params: this.listParams() });
  }

  getImports(): Observable<ImportSummary[]> {
    return this.http.get<ImportSummary[]>(`${this.base}/imports`, { params: this.listParams() });
  }

  getTransactions(importId: number): Observable<BankTransaction[]> {
    return this.http.get<BankTransaction[]>(`${this.base}/imports/${importId}/transactions`);
  }

  /**
   * Confirmation HUMAINE d'un rapprochement (la facture proposée ou une autre candidate) ; la réponse
   * porte la transaction confirmée, dont `paymentId` (encaissement créé, pièce déposable).
   */
  confirmMatch(txId: number, invoiceId: number): Observable<BankTransaction> {
    return this.http.post<BankTransaction>(`${this.base}/transactions/${txId}/confirm`, { invoiceId });
  }

  rejectMatch(txId: number): Observable<void> {
    return this.http.post<void>(`${this.base}/transactions/${txId}/reject`, {});
  }

  getUnmatchedSummary(currency?: string): Observable<UnmatchedSummaryDto> {
    // Devise d'affichage : le serveur convertit chaque transaction au taux moyen de son mois (P&L).
    let params = this.paysParams();
    if (currency) params = params.set('currency', currency);
    return this.http.get<UnmatchedSummaryDto>(`${this.base}/unmatched`, { params });
  }

  confirmPartialMatch(txId: number, invoiceId: number, partialAmount: number): Observable<void> {
    return this.http.post<void>(`${this.base}/transactions/${txId}/confirm-partial`, { invoiceId, partialAmount });
  }

  recordAcompte(txId: number, clientId: number, commentaire?: string): Observable<void> {
    return this.http.post<void>(`${this.base}/transactions/${txId}/record-acompte`, { clientId, commentaire });
  }

  /**
   * Saisie manuelle d'une opération de l'entité de l'action. WP3.2 : `bankAccountId` (compte actif de la
   * même entité ; sa devise s'impose), `sourceDocumentRef` (OBLIGATOIRE sur un compte MANUAL_ONLY, 422
   * sinon), `mt103Reference`, `counterpartyName`. Aucune facture n'est proposée sur un compte MANUAL_ONLY.
   */
  createManualTransaction(req: CreateManualTransactionRequest): Observable<BankTransaction> {
    return this.http.post<BankTransaction>(`${this.base}/transactions/manual`, req, { params: this.paysParams() });
  }

  /** Cache du catalogue des raisons (une seule lecture par session ; un échec sera retenté). */
  private reasons$: Observable<MatchReasonDto[]> | null = null;

  /**
   * Les raisons de rapprochement avec leurs libellés FR / EN (`GET /match-reasons`, FACT_VIEW_PAYMENT) —
   * lues UNE fois et gardées : chaque transaction porte déjà ses raisons, le catalogue donne le libellé
   * dans la langue de l'écran. En échec : liste vide (les libellés de la transaction, sinon le code,
   * s'affichent) et nouvelle tentative au prochain appel.
   */
  matchReasons(): Observable<MatchReasonDto[]> {
    if (!this.reasons$) {
      this.reasons$ = this.http.get<MatchReasonDto[]>(`${this.base}/match-reasons`).pipe(
        map(list => {
          if (Array.isArray(list)) return list;
          this.reasons$ = null;
          return [] as MatchReasonDto[];
        }),
        catchError((err: unknown) => {
          // 403 = pas le droit de lire le catalogue : réponse gardée (aucune relance inutile) ; autre échec : retenté.
          if ((err as { status?: unknown } | null)?.status !== 403) this.reasons$ = null;
          return of([] as MatchReasonDto[]);
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.reasons$;
  }

  /** Factures candidates au rapprochement — du pays du drapeau quand il y en a un. */
  searchInvoicesForMatch(q: string): Observable<PageResponse<InvoiceListItem>> {
    const params = this.listParams()
      .set('search', q)
      .set('size', '10')
      .set('page', '0');
    return this.http.get<PageResponse<InvoiceListItem>>(
      `${environment.factApiUrl}/api/fact/invoices`,
      { params },
    );
  }
}
