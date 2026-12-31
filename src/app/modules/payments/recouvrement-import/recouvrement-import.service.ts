import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { ImportBatchDto, ImportCommitResult, ImportDryRunRequest } from './import.model';

/**
 * Import de reprise du recouvrement (F.06 phase 2, WP2F.7) — `/api/fact/recouvrement/import`,
 * FACT_MANAGE_RECOUVREMENT_SETTINGS, toujours dans le périmètre pays de l'appelant.
 *
 * Le dry run n'écrit que le lot et ses anomalies ; la validation renvoie LE MÊME fichier (le serveur
 * compare son empreinte SHA-256 à celle du dry run : 422 sinon) et applique tout dans une transaction,
 * sans notification. 409 = lot non validable ou échec (rien d'appliqué), avec le lot en corps.
 */
@Injectable({ providedIn: 'root' })
export class RecouvrementImportService {
  private readonly base = `${environment.factApiUrl}/api/fact/recouvrement/import`;
  private readonly http = inject(HttpClient);

  /** Le modèle Excel (généré, jamais versionné), dans la langue demandée. */
  template(lang: 'fr' | 'en'): Observable<Blob> {
    return this.http.get(`${this.base}/template.xlsx`, { params: new HttpParams().set('lang', lang), responseType: 'blob' });
  }

  /** Contrôle du fichier : lot DRY_RUN_OK ou DRY_RUN_FAILED (200 dans les deux cas, anomalies jointes). */
  dryRun(req: ImportDryRunRequest): Observable<ImportBatchDto> {
    const form = new FormData();
    form.append('file', req.file, req.file.name);
    form.append('type', req.type);
    if (req.paysId != null && req.paysId > 0) form.append('paysId', String(req.paysId));
    if (req.cutoverDate) form.append('cutoverDate', req.cutoverDate);
    return this.http.post<ImportBatchDto>(`${this.base}/dry-run`, form);
  }

  /** Validation d'un lot DRY_RUN_OK avec le fichier du dry run. */
  commit(batchId: number, file: File): Observable<ImportCommitResult> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http.post<ImportCommitResult>(`${this.base}/${batchId}/commit`, form);
  }

  /** Les 50 derniers lots de l'entité (sans anomalies). */
  batches(paysId: number | null): Observable<ImportBatchDto[]> {
    const params = paysId != null && paysId > 0 ? new HttpParams().set('paysId', String(paysId)) : new HttpParams();
    return this.http.get<ImportBatchDto[]>(`${this.base}/batches`, { params });
  }

  /** Un lot avec ses anomalies (1000 au plus). */
  batch(batchId: number): Observable<ImportBatchDto> {
    return this.http.get<ImportBatchDto>(`${this.base}/batches/${batchId}`);
  }
}
