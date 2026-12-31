import { isIsoDate } from '../recouvrement-plans/payment-plan.logic';

/**
 * Règles pures de l'écran d'import de reprise (F.06 phase 2, WP2F.7).
 *
 * <h2>Le bouton « Valider l'import » n'existe qu'après un dry run réussi DU MÊME fichier</h2>
 * Chaque fichier choisi reçoit un jeton ; le dry run mémorise le jeton du fichier contrôlé, le lot
 * créé et les paramètres (entité, type, date de bascule). La validation n'est possible que si le lot
 * est DRY_RUN_OK ET que le fichier courant porte toujours ce jeton ET que les paramètres n'ont pas
 * changé. Choisir un autre fichier (même identique sur le disque) ou changer un paramètre efface le
 * dry run : il faut le relancer. Une réponse tardive d'un dry run lancé sur un fichier ou des
 * paramètres remplacés depuis est ignorée. Le serveur revérifie tout (empreinte SHA-256 du fichier :
 * 422 sinon ; lot non DRY_RUN_OK : 409).
 */

export const IMPORT_PERMISSION = 'FACT_MANAGE_RECOUVREMENT_SETTINGS';
/** Limite des fichiers envoyés au service (multipart Spring, 422 au-delà). */
export const IMPORT_MAX_FILE_MB = 10;
export const IMPORT_ACCEPT = '.xlsx,.csv';

// ── Machine d'état ───────────────────────────────────────────────────────────

export interface ImportFileRef { token: number; name: string; size: number; }

export interface ImportDryRunRef {
  batchId:   number;
  status:    string;
  /** Jeton du fichier contrôlé. */
  fileToken: number;
  /** Entité / type / date de bascule du contrôle. */
  paramsKey: string;
}

export type ImportPhase =
  | 'idle'            // pas de fichier
  | 'ready'           // un fichier, pas (ou plus) de dry run valable
  | 'dry-running'
  | 'dry-run-ok'      // lot DRY_RUN_OK pour CE fichier et CES paramètres : validation possible
  | 'dry-run-failed'  // rejets : corriger le fichier
  | 'committing'
  | 'committed'       // appliqué (ou déjà validé) : rien de plus à faire avec ce lot
  | 'commit-failed';  // refusé à la validation : refaire un dry run

export interface ImportFlowState {
  file:      ImportFileRef | null;
  nextToken: number;
  paramsKey: string;
  dryRun:    ImportDryRunRef | null;
  phase:     ImportPhase;
}

/** Clé des paramètres d'un dry run. */
export function importParamsKey(paysId: number | null | undefined, type: string, cutover: string | null | undefined): string {
  return `${paysId ?? ''}|${type}|${cutover ?? ''}`;
}

export function initialImportState(paramsKey: string): ImportFlowState {
  return { file: null, nextToken: 1, paramsKey, dryRun: null, phase: 'idle' };
}

const busy = (s: ImportFlowState) => s.phase === 'committing';

/** Nouveau fichier (ou aucun) : nouveau jeton, le dry run précédent tombe. Refusé pendant une validation. */
export function chooseFile(s: ImportFlowState, file: { name: string; size: number } | null): ImportFlowState {
  if (busy(s)) return s;
  if (!file) return { ...s, file: null, dryRun: null, phase: 'idle' };
  return {
    ...s,
    file: { token: s.nextToken, name: file.name, size: file.size },
    nextToken: s.nextToken + 1,
    dryRun: null,
    phase: 'ready',
  };
}

/** Entité, type ou date de bascule changés : le dry run précédent tombe. Refusé pendant une validation. */
export function changeParams(s: ImportFlowState, paramsKey: string): ImportFlowState {
  if (busy(s) || paramsKey === s.paramsKey) return s;
  return { ...s, paramsKey, dryRun: null, phase: s.file ? 'ready' : 'idle' };
}

export function canDryRun(s: ImportFlowState): boolean {
  return !!s.file && s.phase !== 'dry-running' && s.phase !== 'committing';
}

export function startDryRun(s: ImportFlowState): ImportFlowState {
  return canDryRun(s) ? { ...s, dryRun: null, phase: 'dry-running' } : s;
}

/** Résultat d'un dry run lancé sur `fileToken` / `paramsKey` ; ignoré s'ils ne sont plus les courants. */
export function dryRunDone(s: ImportFlowState, batch: { id: number; status: string }, fileToken: number,
                           paramsKey: string): ImportFlowState {
  if (s.phase !== 'dry-running' || s.file?.token !== fileToken || s.paramsKey !== paramsKey) return s;
  const ok = batch.status === 'DRY_RUN_OK';
  return { ...s, dryRun: { batchId: batch.id, status: batch.status, fileToken, paramsKey }, phase: ok ? 'dry-run-ok' : 'dry-run-failed' };
}

/** Le dry run a échoué (422, réseau…) : rien n'est retenu. */
export function dryRunError(s: ImportFlowState, fileToken: number): ImportFlowState {
  if (s.phase !== 'dry-running' || s.file?.token !== fileToken) return s;
  return { ...s, phase: 'ready' };
}

/** LE garde-fou : lot DRY_RUN_OK, même fichier, mêmes paramètres. */
export function canCommit(s: ImportFlowState): boolean {
  return s.phase === 'dry-run-ok' && !!s.file && !!s.dryRun && s.dryRun.status === 'DRY_RUN_OK'
    && s.dryRun.fileToken === s.file.token && s.dryRun.paramsKey === s.paramsKey;
}

export function startCommit(s: ImportFlowState): ImportFlowState {
  return canCommit(s) ? { ...s, phase: 'committing' } : s;
}

/**
 * Réponse de la validation (200, ou 409 avec son corps) : appliqué / déjà validé → terminé ; non
 * validable / échec (rien d'appliqué) → il faut refaire un dry run.
 */
export function commitDone(s: ImportFlowState, outcome: string | null | undefined): ImportFlowState {
  if (s.phase !== 'committing') return s;
  if (outcome === 'COMMITTED' || outcome === 'ALREADY_COMMITTED') return { ...s, phase: 'committed' };
  return { ...s, phase: 'commit-failed', dryRun: null };
}

/**
 * Erreur HTTP sans corps exploitable : 422 (autre fichier, refus du serveur) ou 409 → refaire un dry
 * run ; autre (réseau, 5xx) → on peut réessayer, le serveur répond ALREADY_COMMITTED si c'était passé.
 */
export function commitError(s: ImportFlowState, httpStatus: number): ImportFlowState {
  if (s.phase !== 'committing') return s;
  if (httpStatus === 422) return { ...s, phase: 'ready', dryRun: null };
  if (httpStatus === 409) return { ...s, phase: 'commit-failed', dryRun: null };
  return { ...s, phase: 'dry-run-ok' };
}

// ── Saisie ───────────────────────────────────────────────────────────────────

/** Clé i18n de l'erreur d'un fichier, `null` s'il peut partir (.xlsx / .csv, 10 Mo au plus). */
export function importFileError(file: { name: string; size: number } | null | undefined): string | null {
  if (!file) return null;
  if (!/\.(xlsx|csv)$/i.test(file.name ?? '')) return 'RECOUVREMENT.IMPORT.ERRORS.FORMAT';
  if (file.size > IMPORT_MAX_FILE_MB * 1024 * 1024) return 'RECOUVREMENT.IMPORT.ERRORS.TOO_LARGE';
  if (file.size === 0) return 'RECOUVREMENT.IMPORT.ERRORS.EMPTY';
  return null;
}

/** Clé i18n de l'erreur de la date de bascule (`AAAA-MM-JJ`, jamais future). */
export function cutoverError(cutover: string | null | undefined, todayIso: string): string | null {
  if (!isIsoDate(cutover)) return 'RECOUVREMENT.IMPORT.ERRORS.CUTOVER_INVALID';
  return cutover! > todayIso ? 'RECOUVREMENT.IMPORT.ERRORS.CUTOVER_FUTURE' : null;
}

// ── Affichage ────────────────────────────────────────────────────────────────

export interface ImportChipView { key: string; chip: string; icon: string; }

export function importStatusView(status: string | null | undefined): ImportChipView {
  switch ((status ?? '').toUpperCase()) {
    case 'DRY_RUN_OK':     return { key: 'RECOUVREMENT.IMPORT.STATUS.DRY_RUN_OK',     chip: 'bg-teal/10 text-teal',       icon: 'fact_check' };
    case 'DRY_RUN_FAILED': return { key: 'RECOUVREMENT.IMPORT.STATUS.DRY_RUN_FAILED', chip: 'bg-danger/10 text-danger',   icon: 'rule' };
    case 'COMMITTED':      return { key: 'RECOUVREMENT.IMPORT.STATUS.COMMITTED',      chip: 'bg-success/10 text-success', icon: 'task_alt' };
    case 'COMMIT_FAILED':  return { key: 'RECOUVREMENT.IMPORT.STATUS.COMMIT_FAILED',  chip: 'bg-danger/10 text-danger',   icon: 'error' };
    default:               return { key: '', chip: 'bg-surface-container text-on-surface-variant', icon: 'help' };
  }
}

export function issueKindView(kind: string | null | undefined): ImportChipView {
  return (kind ?? '').toUpperCase() === 'DUPLICATE'
    ? { key: 'RECOUVREMENT.IMPORT.KIND.DUPLICATE', chip: 'bg-surface-container text-on-surface-variant', icon: 'content_copy' }
    : { key: 'RECOUVREMENT.IMPORT.KIND.REJECT', chip: 'bg-danger/10 text-danger', icon: 'block' };
}

/** Codes d'anomalie connus (RecouvrementImportService) : un libellé FR / EN chacun. */
export const IMPORT_ISSUE_CODES = new Set([
  'FILE', 'EMPTY', 'TOO_MANY_ROWS', 'REQUIRED', 'DUPLICATE_IN_FILE', 'INVOICE_NOT_FOUND', 'INVOICE_NOT_OPEN',
  'RECEIVABLE_MISSING', 'CURRENCY_MISMATCH', 'AMOUNT_DUE_MISMATCH', 'DUE_DATE_MISMATCH', 'AGING_BUCKET_MISMATCH',
  'STATUS_INVALID', 'STATUS_MISMATCH', 'DISPUTE_IMPORT_DISABLED', 'DISPUTE_NOT_ALLOWED', 'DISPUTE_REASON_REQUIRED',
  'TEXT_TOO_LONG', 'DISPUTE_AMOUNT', 'DISPUTE_OPENED_ON', 'CONTENTIOUS_RATIONALE_REQUIRED', 'DISPUTE_WITHOUT_STATUS',
  'RATIONALE_WITHOUT_CONTENTIOUS', 'PLAN_AND_OVERRIDE', 'DUE_DATE_OVERRIDE_EARLIER', 'PLAN_FORMAT', 'PLAN_STATUS',
  'PLAN_INVALID', 'PERIOD_INVALID', 'PERIOD_FUTURE', 'PERIOD_TOO_OLD', 'CURRENCY_INVALID', 'CONFLICT_EXISTING',
  'AMOUNT_INVALID', 'DATE_INVALID', 'ALREADY_DISPUTED', 'ALREADY_CONTENTIOUS', 'CONTENTIOUS_ALREADY_REQUESTED',
  'ALREADY_PLANNED', 'ALREADY_IMPORTED', 'DATA_CHANGED',
]);

/** Clé i18n du motif d'une anomalie ; `null` pour un code inconnu (le message du serveur suffit). */
export function issueReasonKey(code: string | null | undefined): string | null {
  const c = (code ?? '').trim().toUpperCase();
  return IMPORT_ISSUE_CODES.has(c) ? `RECOUVREMENT.IMPORT.ISSUE.${c}` : null;
}

/** Compteurs du plan, dans l'ordre de lecture, par type (les clés inconnues suivent, telles quelles). */
export const IMPORT_SUMMARY_KEYS: Record<string, readonly string[]> = {
  RECEIVABLES: ['checkOnly', 'plansToCreate', 'plansFromDueDateOverride', 'contentiousRequests', 'disputesToOpen',
                'alreadyPlanned', 'alreadyContentious', 'contentiousAlreadyRequested', 'alreadyDisputed'],
  HISTORY:     ['rowsToInsert', 'alreadyImported', 'unmatchedClientCodes'],
};

export interface ImportSummaryEntry { key: string; labelKey: string | null; count: number; }

export function summaryEntries(summary: Record<string, number> | null | undefined, type: string | null | undefined): ImportSummaryEntry[] {
  const s = summary ?? {};
  const known = IMPORT_SUMMARY_KEYS[(type ?? '').toUpperCase()] ?? [];
  const all = new Set(Object.values(IMPORT_SUMMARY_KEYS).flat());
  const out: ImportSummaryEntry[] = known.map(k => ({ key: k, labelKey: `RECOUVREMENT.IMPORT.SUMMARY.${k}`, count: Number(s[k] ?? 0) }));
  for (const [k, v] of Object.entries(s)) {
    if (known.includes(k)) continue;
    out.push({ key: k, labelKey: all.has(k) ? `RECOUVREMENT.IMPORT.SUMMARY.${k}` : null, count: Number(v ?? 0) });
  }
  return out;
}

/** Les anomalies d'un lot : rejets d'abord, puis doublons, chacun par n° de ligne. */
export function sortedIssues<T extends { kind: string; row: number }>(issues: readonly T[] | null | undefined): T[] {
  const rank = (k: string) => ((k ?? '').toUpperCase() === 'REJECT' ? 0 : 1);
  return [...(issues ?? [])].sort((a, b) => rank(a.kind) - rank(b.kind) || a.row - b.row);
}

/** Clé i18n du résultat d'une validation. */
export function commitOutcomeKey(outcome: string | null | undefined): string {
  switch (outcome) {
    case 'COMMITTED':         return 'RECOUVREMENT.IMPORT.COMMIT_DONE';
    case 'ALREADY_COMMITTED': return 'RECOUVREMENT.IMPORT.COMMIT_ALREADY';
    case 'NOT_COMMITTABLE':   return 'RECOUVREMENT.IMPORT.COMMIT_NOT_COMMITTABLE';
    default:                  return 'RECOUVREMENT.IMPORT.COMMIT_FAILED';
  }
}
