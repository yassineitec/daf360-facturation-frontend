import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { CreatePaymentPlanRequest, PaymentPlanDto } from './payment-plan.model';

/**
 * Plans de paiement (F.06 phase 2, WP2F.3) — `/api/fact/recouvrement/(invoices/{id}/)payment-plans`.
 *
 * Écriture : FACT_MANAGE_PAYMENT_PLAN ; lecture : FACT_VIEW_PAYMENT, FACT_VIEW_RECOUVREMENT_QUEUE ou
 * FACT_MANAGE_PAYMENT_PLAN ; toujours dans le périmètre pays de la facture / du plan (403). Le serveur
 * valide le plan (total = reste dû à l'arrondi de la devise, dates futures strictement croissantes,
 * 60 échéances au plus) et affecte lui-même les encaissements validés. Mêmes conventions HTTP que les
 * autres services du remote (base `factApiUrl`, intercepteur : jeton et `withCredentials`).
 */
@Injectable({ providedIn: 'root' })
export class PaymentPlanService {
  private readonly rec  = `${environment.factApiUrl}/api/fact/recouvrement`;
  private readonly http = inject(HttpClient);

  /** Tous les plans de la facture, le plus récent d'abord. */
  history(invoiceId: number): Observable<PaymentPlanDto[]> {
    return this.http.get<PaymentPlanDto[]>(`${this.rec}/invoices/${invoiceId}/payment-plans`);
  }

  create(invoiceId: number, req: CreatePaymentPlanRequest): Observable<PaymentPlanDto> {
    return this.http.post<PaymentPlanDto>(`${this.rec}/invoices/${invoiceId}/payment-plans`, req);
  }

  get(planId: number): Observable<PaymentPlanDto> {
    return this.http.get<PaymentPlanDto>(`${this.rec}/payment-plans/${planId}`);
  }

  /** Annulation d'un plan ACTIVE (motif obligatoire) : la relance reprend au palier courant. */
  cancel(planId: number, reason: string): Observable<PaymentPlanDto> {
    return this.http.post<PaymentPlanDto>(`${this.rec}/payment-plans/${planId}/cancel`, { reason });
  }

  /** Plans d'UNE entité (`paysId` absent = celle de l'utilisateur), filtre de statut facultatif. */
  list(paysId: number | null, statuses: readonly string[] = []): Observable<PaymentPlanDto[]> {
    let params = new HttpParams();
    if (paysId != null && paysId > 0) params = params.set('paysId', String(paysId));
    for (const s of statuses) if (s?.trim()) params = params.append('status', s.trim());
    return this.http.get<PaymentPlanDto[]>(`${this.rec}/payment-plans`, { params });
  }
}
