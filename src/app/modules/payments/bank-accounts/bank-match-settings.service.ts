import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { BankMatchSettingsDto } from './bank-account.model';

/**
 * Tolérance de rapprochement bancaire de l'entité (F.06 phase 3, WP3.2 / WP3.5) — `BankMatchSettingsController`.
 *
 * Lecture : FACT_VIEW_PAYMENT ou FACT_MANAGE_BANK_ACCOUNTS ; écriture : FACT_MANAGE_BANK_ACCOUNTS (entités ARX,
 * 0 à 100 %, 4 décimales, audité) ; toujours dans le périmètre pays de l'appelant (le serveur en est juge).
 */
@Injectable({ providedIn: 'root' })
export class BankMatchSettingsService {
  private readonly base = `${environment.factApiUrl}/api/fact/bank-reconciliation/admin/matching-settings`;
  private readonly http = inject(HttpClient);

  /** Paramètres d'UNE entité (`paysId` absent = celle de l'utilisateur). */
  get(paysId: number | null): Observable<BankMatchSettingsDto> {
    const params = paysId != null ? new HttpParams().set('paysId', String(paysId)) : new HttpParams();
    return this.http.get<BankMatchSettingsDto>(this.base, { params });
  }

  /** Nouvelle tolérance par défaut de l'entité, en %. */
  update(paysId: number, defaultTolerancePct: number): Observable<BankMatchSettingsDto> {
    return this.http.put<BankMatchSettingsDto>(this.base, { defaultTolerancePct },
      { params: new HttpParams().set('paysId', String(paysId)) });
  }
}
