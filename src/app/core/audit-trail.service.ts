import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface AuditTrailEntryDto {
  id: number;
  tableName: string;
  pkJson: string;
  action: 'I' | 'U' | 'D';
  oldValue: string | null;
  newValue: string | null;
  changedBy: string | null;
  changedAt: string;
}

export interface AuditTrailPage {
  content: AuditTrailEntryDto[];
  totalElements: number;
  totalPages: number;
  number: number;
}

export interface AuditTrailSearchParams {
  /** Tables retenues — envoyées en paramètres répétés (`tableName=a&tableName=b`) ; vide = toutes. */
  tableName?: string[];
  actor?: string;
  from?: string;
  to?: string;
  /** Recherche libre (table, clé, action, valeurs, auteur) — côté serveur, avant pagination. */
  q?: string;
  page: number;
  size: number;
}

@Injectable({ providedIn: 'root' })
export class AuditTrailService {
  private http = inject(HttpClient);
  private base = `${environment.factApiUrl}/api/fact/audit-trail`;

  search(params: AuditTrailSearchParams): Observable<AuditTrailPage> {
    let httpParams = new HttpParams()
      .set('page', params.page)
      .set('size', params.size);
    for (const t of params.tableName ?? []) if (t) httpParams = httpParams.append('tableName', t);
    if (params.actor) httpParams = httpParams.set('actor', params.actor);
    if (params.from) httpParams = httpParams.set('from', params.from);
    if (params.to) httpParams = httpParams.set('to', params.to);
    if (params.q) httpParams = httpParams.set('q', params.q);
    return this.http.get<AuditTrailPage>(this.base, { params: httpParams });
  }

  listTables(): Observable<string[]> {
    return this.http.get<string[]>(`${this.base}/tables`);
  }
}
