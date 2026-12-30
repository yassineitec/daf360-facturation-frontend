import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { BankAccountDto, BankAccountEncryptionDto, BankAccountRequest } from './bank-account.model';

/**
 * Comptes bancaires par entité (F.06 phase 3, WP3.5) — `BankAccountController`.
 *
 * Lecture : FACT_VIEW_PAYMENT ou FACT_MANAGE_BANK_ACCOUNTS ; écriture : FACT_MANAGE_BANK_ACCOUNTS ;
 * toujours dans le périmètre pays de l'appelant (le serveur en est juge, 403 sinon). Pas de
 * suppression : désactivation / réactivation. Aucun appel ne rend l'identifiant en clair.
 * `withCredentials` et le jeton viennent de l'intercepteur, comme pour les autres services.
 */
@Injectable({ providedIn: 'root' })
export class BankAccountService {
  private readonly base = `${environment.factApiUrl}/api/fact/bank-reconciliation/admin/bank-accounts`;
  private readonly http = inject(HttpClient);

  /**
   * Les comptes d'UNE entité (`paysId` absent = celle de l'utilisateur), actifs d'abord ;
   * `activeOnly` pour le choix du compte à l'import d'un relevé.
   */
  list(paysId: number | null, activeOnly = false): Observable<BankAccountDto[]> {
    let params = new HttpParams();
    if (paysId != null) params = params.set('paysId', String(paysId));
    if (activeOnly) params = params.set('activeOnly', 'true');
    return this.http.get<BankAccountDto[]>(this.base, { params });
  }

  /** La clé de chiffrement des identifiants est-elle configurée sur le serveur ? */
  encryption(): Observable<BankAccountEncryptionDto> {
    return this.http.get<BankAccountEncryptionDto>(`${this.base}/encryption`);
  }

  create(paysId: number, req: BankAccountRequest): Observable<BankAccountDto> {
    return this.http.post<BankAccountDto>(this.base, req, { params: new HttpParams().set('paysId', String(paysId)) });
  }

  /** Remplacement des champs modifiables ; `identifier` null = identifiant enregistré inchangé. */
  update(id: number, req: BankAccountRequest): Observable<BankAccountDto> {
    return this.http.put<BankAccountDto>(`${this.base}/${id}`, req);
  }

  deactivate(id: number): Observable<BankAccountDto> {
    return this.http.post<BankAccountDto>(`${this.base}/${id}/deactivate`, null);
  }

  reactivate(id: number): Observable<BankAccountDto> {
    return this.http.post<BankAccountDto>(`${this.base}/${id}/reactivate`, null);
  }
}
