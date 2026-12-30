/**
 * Import de reprise du recouvrement (F.06 phase 2, WP2F.7) — DTO du service facturation
 * (`modules/payments/recouvrement/migration`), `/api/fact/recouvrement/import`, réservé à
 * FACT_MANAGE_RECOUVREMENT_SETTINGS :
 *
 * - `GET  /template.xlsx?lang`                       le modèle (feuilles « Créances ouvertes » / « Historique »)
 * - `POST /dry-run` (multipart file, type, paysId, cutoverDate) → `ImportBatchDto` DRY_RUN_OK | DRY_RUN_FAILED (200)
 * - `POST /{batchId}/commit` (multipart LE MÊME file) → `ImportCommitResult` (200 ; 409 non validable / échec ; 422 autre fichier)
 * - `GET  /batches?paysId`, `GET /batches/{id}` (avec anomalies)
 */

/** RECEIVABLES = créances ouvertes à la bascule ; HISTORY = historique mensuel (analytique). */
export type ImportType = 'RECEIVABLES' | 'HISTORY';

export type ImportBatchStatus = 'DRY_RUN_OK' | 'DRY_RUN_FAILED' | 'COMMITTED' | 'COMMIT_FAILED';

/** Anomalie : REJECT (bloque le lot) ou DUPLICATE (déjà présente, ligne ignorée) ; ligne 0 = fichier entier. */
export interface ImportIssue {
  kind:    'REJECT' | 'DUPLICATE' | string;
  row:     number;
  column:  string | null;
  code:    string | null;
  /** Message du serveur (français), jamais une valeur du fichier. */
  message: string | null;
}

export interface ImportBatchDto {
  id:                     number;
  paysId:                 number;
  type:                   ImportType | string;
  fileName:               string | null;
  fileFormat:             string | null;
  fileSha256:             string | null;
  fileSize:               number | null;
  cutoverDate:            string | null;
  status:                 ImportBatchStatus | string;
  totalRows:              number;
  validRows:              number;
  rejectCount:            number;
  duplicateInFileCount:   number;
  duplicateExistingCount: number;
  appliedCount:           number;
  skippedCount:           number;
  /** Compteurs du plan par effet (voir `IMPORT_SUMMARY_KEYS`). */
  summary:                Record<string, number> | null;
  options:                string | null;
  errorCode:              string | null;
  errorMessage:           string | null;
  dryRunBy:               number | null;
  dryRunAt:               string | null;
  committedBy:            number | null;
  committedAt:            string | null;
  /** Vide dans la liste des lots ; rempli (1000 au plus) pour le dry run et le détail d'un lot. */
  issues:                 ImportIssue[] | null;
}

export type ImportCommitOutcome = 'COMMITTED' | 'ALREADY_COMMITTED' | 'NOT_COMMITTABLE' | 'FAILED';

export interface ImportCommitResult {
  outcome:          ImportCommitOutcome | string;
  batch:            ImportBatchDto | null;
  alreadyCommitted: boolean;
}

export interface ImportDryRunRequest {
  file:        File;
  type:        ImportType;
  paysId:      number | null;
  /** `AAAA-MM-JJ`, ≤ aujourd'hui ; absent = aujourd'hui (serveur). */
  cutoverDate: string | null;
}
