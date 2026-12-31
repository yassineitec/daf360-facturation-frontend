import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PaymentsDashboardStats, AgingRow, AgingFilter, AgingDistribution, PageResponse } from './payment.model';

@Injectable({ providedIn: 'root' })
export class PaymentService {
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  /**
   * KPI de recouvrement d'UN pays. Sans `paysId`, le serveur prend le pays de l'utilisateur :
   * les montants ne s'additionnent pas d'une devise à l'autre, il n'y a donc pas de « tous ».
   */
  getStats(paysId?: number | null, currency?: string,
           criteria: Pick<AgingFilter, 'affaireId' | 'clientId' | 'from' | 'to' | 'overdueOnly' | 'search'> = {},
  ): Observable<PaymentsDashboardStats> {
    let params = new HttpParams();
    if (paysId) params = params.set('paysId', String(paysId));
    // Devise d'affichage : le serveur convertit comme le P&L (créances au taux de fin de mois,
    // encaissements au taux de leur mois).
    if (currency) params = params.set('currency', currency);
    // Mêmes critères que la balance âgée : les tuiles suivent la liste affichée.
    if (criteria.affaireId)   params = params.set('affaireId', String(criteria.affaireId));
    if (criteria.clientId)    params = params.set('clientId',  String(criteria.clientId));
    if (criteria.from)        params = params.set('from',      criteria.from);
    if (criteria.to)          params = params.set('to',        criteria.to);
    if (criteria.overdueOnly) params = params.set('overdueOnly', 'true');
    if (criteria.search?.trim()) params = params.set('search', criteria.search.trim());
    return this.http.get<PaymentsDashboardStats>(`${this.base}/payments/stats`, { params });
  }

  getAgingRows(filter: AgingFilter = {}): Observable<PageResponse<AgingRow>> {
    let params = new HttpParams()
      .set('page', String(filter.page ?? 0))
      .set('size', String(filter.size ?? 50));
    if (filter.paysId)      params = params.set('paysId',      String(filter.paysId));
    if (filter.affaireId)   params = params.set('affaireId',   String(filter.affaireId));
    if (filter.clientId)    params = params.set('clientId',    String(filter.clientId));
    if (filter.from)        params = params.set('from',        filter.from);
    if (filter.to)          params = params.set('to',          filter.to);
    if (filter.overdueOnly) params = params.set('overdueOnly', 'true');
    if (filter.search?.trim()) params = params.set('search', filter.search.trim());
    if (filter.sort)        params = params.set('sort',        filter.sort);
    if (filter.statut)      params = params.set('statut',      filter.statut);
    if (filter.clientType)  params = params.set('clientType',  filter.clientType);
    if (filter.tranche)     params = params.set('tranche',     filter.tranche);
    if (filter.reminder)    params = params.set('reminder',    filter.reminder);
    if (filter.receivableStatus) params = params.set('receivableStatus', filter.receivableStatus);
    return this.http.get<PageResponse<AgingRow>>(`${this.base}/payments/aging`, { params });
  }

  /**
   * Distribution par tranche de l'entité (F.06 WP1F.5) — UN pays, comme les tuiles ; sans
   * `paysId`, celui de l'utilisateur. Montants dans `currency` (sinon devise de l'entité).
   */
  getAgingDistribution(paysId?: number | null, currency?: string | null): Observable<AgingDistribution> {
    let params = new HttpParams();
    if (paysId) params = params.set('paysId', String(paysId));
    if (currency) params = params.set('currency', currency);
    return this.http.get<AgingDistribution>(`${this.base}/recouvrement/aging`, { params });
  }
}
