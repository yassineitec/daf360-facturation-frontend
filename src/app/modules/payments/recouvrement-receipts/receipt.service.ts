import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams, HttpResponse } from '@angular/common/http';
import { Observable, catchError, map, of } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { PendingReceiptDto } from './receipt.model';
import type { RecouvrementSettingsDto } from '../recouvrement-approvals/recouvrement-case.model';

/**
 * Encaissements à valider (F.06 WP1F.3) — `ReceiptValidationController`.
 *
 * Le serveur borne tout au périmètre pays de l'appelant et applique la règle des quatre yeux
 * (RG-RECEIPT-SELF-VALIDATION) ; le front ne fait que transmettre. Mêmes conventions HTTP que les
 * autres services du remote (base `factApiUrl`, intercepteurs pour le jeton et les cookies).
 */
@Injectable({ providedIn: 'root' })
export class ReceiptService {
  private readonly base = `${environment.factApiUrl}/api/fact/recouvrement`;
  private readonly http = inject(HttpClient);

  /** Encaissements en attente d'UNE entité ; `paysId` absent = celle de l'utilisateur. */
  pending(paysId?: number | null): Observable<PendingReceiptDto[]> {
    let params = new HttpParams();
    if (paysId != null) params = params.set('paysId', String(paysId));
    return this.http.get<PendingReceiptDto[]>(`${this.base}/receipts/pending`, { params });
  }

  validate(paymentId: number, note: string | null): Observable<PendingReceiptDto> {
    return this.http.post<PendingReceiptDto>(`${this.base}/receipts/${paymentId}/validate`, { note });
  }

  reject(paymentId: number, note: string): Observable<PendingReceiptDto> {
    return this.http.post<PendingReceiptDto>(`${this.base}/receipts/${paymentId}/reject`, { note });
  }

  /** Dépôt de la pièce justificative (multipart `file`) — remplace une référence libre. */
  uploadDocument(paymentId: number, file: File): Observable<PendingReceiptDto> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http.post<PendingReceiptDto>(`${this.base}/receipts/${paymentId}/document`, form);
  }

  /** Pièce déposée, avec le nom d'origine lu dans `Content-Disposition`. */
  downloadDocument(paymentId: number): Observable<{ blob: Blob; filename: string }> {
    return this.http.get(`${this.base}/receipts/${paymentId}/document`, { observe: 'response', responseType: 'blob' })
      .pipe(map((res: HttpResponse<Blob>) => ({
        blob: res.body ?? new Blob(),
        filename: filenameFromDisposition(res.headers.get('Content-Disposition')) ?? `justificatif-${paymentId}`,
      })));
  }

  /**
   * Seuil de validation des encaissements manuels de l'entité (EUR équivalent). `null` quand
   * l'utilisateur ne peut pas lire les paramètres (403) ou en cas d'erreur : pas d'indication.
   */
  threshold(paysId: number | null | undefined): Observable<number | null> {
    if (paysId == null) return of(null);
    return this.http.get<RecouvrementSettingsDto>(`${this.base}/settings`,
      { params: new HttpParams().set('paysId', String(paysId)) }).pipe(
      map(s => (s?.manualReceiptThresholdEur ?? null) as number | null),
      catchError(() => of(null)),
    );
  }
}

/** `attachment; filename*=UTF-8''re%C3%A7u.pdf` ou `filename="recu.pdf"` → nom ; null sinon. */
export function filenameFromDisposition(header: string | null | undefined): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star) {
    try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* repli */ }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
  return plain ? plain[1].trim() : null;
}
