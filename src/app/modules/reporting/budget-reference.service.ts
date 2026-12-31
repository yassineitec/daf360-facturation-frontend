import type { HistoryEntry } from '../../shared/history/history-table.component';
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { BudgetCellSave, BudgetImportDto, BudgetReferenceDto } from './pl-reporting.model';

/**
 * Thin wrapper over `/api/fact/budget-references` — the yearly budget of a country
 * (one per country and year), entered on the rows of the « Bud 26 EUR » sheet, in EUR.
 *
 * `getByPaysAndYear` returns `null` on a `204 No Content` (no draft exists yet for that
 * pays/year) — the caller MUST handle that explicitly, it is not an error.
 */
@Injectable({ providedIn: 'root' })
export class BudgetReferenceService {
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  /** Fil « Activité » d'un budget : création, cellules modifiées (avant / après), approbations. */
  getHistory(id: number): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>(`${this.base}/budget-references/${id}/historique`);
  }

  /** `FACT_VIEW_PL_REPORT`. `200` + body, or `204` (no body) → `null`. */
  getByPaysAndYear(paysId: number, year: number): Observable<BudgetReferenceDto | null> {
    const params = new HttpParams().set('paysId', String(paysId)).set('year', String(year));
    return this.http.get<BudgetReferenceDto>(`${this.base}/budget-references`, {
      params,
      observe: 'response',
    }).pipe(map(res => (res.status === 204 ? null : res.body)));
  }

  /** Find-or-create. `FACT_MANAGE_PL_REPORT`. */
  createOrGet(paysId: number, year: number): Observable<BudgetReferenceDto> {
    return this.http.post<BudgetReferenceDto>(`${this.base}/budget-references`, { paysId, year });
  }

  /** Modèle Excel à remplir, pré-rempli avec le budget enregistré. `FACT_MANAGE_PL_REPORT`. */
  downloadTemplate(paysId: number, year: number, currency: string, lang: string): Observable<Blob> {
    return this.http.get(`${this.base}/budget-references/template.xlsx`, {
      params: { paysId, year, currency, lang }, responseType: 'blob',
    });
  }

  /** Lit un fichier rempli ; n'enregistre rien. `FACT_MANAGE_PL_REPORT`. */
  readImport(file: File, paysId: number, year: number, lang: string): Observable<BudgetImportDto> {
    const form = new FormData();
    form.append('file', file);
    return this.http.post<BudgetImportDto>(`${this.base}/budget-references/import/read`, form, {
      params: { paysId, year, lang },
    });
  }

  /** Cellules changées, brouillon uniquement. `FACT_MANAGE_PL_REPORT`. */
  saveCells(id: number, cells: BudgetCellSave[]): Observable<BudgetReferenceDto> {
    return this.http.put<BudgetReferenceDto>(`${this.base}/budget-references/${id}/rows`, { cells });
  }

  /** Brouillon → soumis (verrouille la grille). `FACT_MANAGE_PL_REPORT`. */
  submit(id: number): Observable<BudgetReferenceDto> {
    return this.http.post<BudgetReferenceDto>(`${this.base}/budget-references/${id}/submit`, {});
  }

  /** Budget soumis → brouillon. `FACT_ENDORSE_PL_REPORT`. */
  returnCd(id: number, reason: string): Observable<BudgetReferenceDto> {
    return this.http.post<BudgetReferenceDto>(`${this.base}/budget-references/${id}/return-cd`, { reason });
  }

  /** Définitif. `FACT_ENDORSE_PL_REPORT`, une autre personne que celle qui a soumis. */
  approveCd(id: number): Observable<BudgetReferenceDto> {
    return this.http.post<BudgetReferenceDto>(`${this.base}/budget-references/${id}/approve-cd`, {});
  }
}
