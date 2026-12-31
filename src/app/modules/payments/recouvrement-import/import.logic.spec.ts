import {
  IMPORT_ISSUE_CODES, canCommit, canDryRun, changeParams, chooseFile, commitDone, commitError, commitOutcomeKey,
  cutoverError, dryRunDone, dryRunError, importFileError, importParamsKey, importStatusView, initialImportState,
  issueKindView, issueReasonKey, sortedIssues, startCommit, startDryRun, summaryEntries,
} from './import.logic';
import type { ImportFlowState } from './import.logic';

const KEY = importParamsKey(53, 'RECEIVABLES', '2026-12-30');
const FILE = { name: 'reprise-fictive.xlsx', size: 2048 };

/** Fichier choisi puis dry run lancé : l'état juste avant la réponse. */
function dryRunning(): { s: ImportFlowState; token: number } {
  const s = startDryRun(chooseFile(initialImportState(KEY), FILE));
  return { s, token: s.file!.token };
}

describe('import logic — state machine', () => {
  it('no commit before a dry run; a file enables the dry run only', () => {
    const idle = initialImportState(KEY);
    expect(canDryRun(idle)).toBe(false);
    const ready = chooseFile(idle, FILE);
    expect(ready.phase).toBe('ready');
    expect(canDryRun(ready)).toBe(true);
    expect(canCommit(ready)).toBe(false);
    expect(startCommit(ready)).toBe(ready);
  });

  it('commit only after DRY_RUN_OK of the SAME file and parameters', () => {
    const { s, token } = dryRunning();
    expect(canDryRun(s)).toBe(false);
    const ok = dryRunDone(s, { id: 41, status: 'DRY_RUN_OK' }, token, KEY);
    expect(ok.phase).toBe('dry-run-ok');
    expect(ok.dryRun).toEqual({ batchId: 41, status: 'DRY_RUN_OK', fileToken: token, paramsKey: KEY });
    expect(canCommit(ok)).toBe(true);
    expect(startCommit(ok).phase).toBe('committing');
  });

  it('a failed dry run never allows the commit', () => {
    const { s, token } = dryRunning();
    const failed = dryRunDone(s, { id: 42, status: 'DRY_RUN_FAILED' }, token, KEY);
    expect(failed.phase).toBe('dry-run-failed');
    expect(canCommit(failed)).toBe(false);
    expect(canDryRun(failed)).toBe(true);
  });

  it('choosing another file (even the same name and size) resets the dry run', () => {
    const { s, token } = dryRunning();
    const ok = dryRunDone(s, { id: 41, status: 'DRY_RUN_OK' }, token, KEY);
    const again = chooseFile(ok, FILE);
    expect(again.file!.token).not.toBe(token);
    expect(again.dryRun).toBeNull();
    expect(again.phase).toBe('ready');
    expect(canCommit(again)).toBe(false);
    expect(chooseFile(ok, null)).toMatchObject({ file: null, dryRun: null, phase: 'idle' });
  });

  it('changing entity, type or cutover date resets the dry run; the same key changes nothing', () => {
    const { s, token } = dryRunning();
    const ok = dryRunDone(s, { id: 41, status: 'DRY_RUN_OK' }, token, KEY);
    expect(changeParams(ok, KEY)).toBe(ok);
    const other = changeParams(ok, importParamsKey(53, 'HISTORY', '2026-12-30'));
    expect(other.dryRun).toBeNull();
    expect(other.phase).toBe('ready');
    expect(canCommit(other)).toBe(false);
  });

  it('a late dry-run answer for a replaced file or other parameters is ignored', () => {
    const { s, token } = dryRunning();
    const replaced = startDryRun(chooseFile(s, { name: 'autre.csv', size: 10 }));
    expect(dryRunDone(replaced, { id: 41, status: 'DRY_RUN_OK' }, token, KEY)).toBe(replaced);
    const moved = changeParams(s, importParamsKey(63, 'RECEIVABLES', '2026-12-30'));
    expect(dryRunDone(moved, { id: 41, status: 'DRY_RUN_OK' }, token, KEY)).toBe(moved);
    expect(canCommit(moved)).toBe(false);
  });

  it('dry-run error keeps the file, no dry run retained', () => {
    const { s, token } = dryRunning();
    expect(dryRunError(s, token)).toMatchObject({ phase: 'ready', dryRun: null });
    expect(dryRunError(s, token + 5)).toBe(s);
  });

  it('commit outcomes: committed / already committed end the flow; refusals require a new dry run', () => {
    const { s, token } = dryRunning();
    const committing = startCommit(dryRunDone(s, { id: 41, status: 'DRY_RUN_OK' }, token, KEY));
    expect(commitDone(committing, 'COMMITTED').phase).toBe('committed');
    expect(canCommit(commitDone(committing, 'COMMITTED'))).toBe(false);
    expect(commitDone(committing, 'ALREADY_COMMITTED').phase).toBe('committed');
    expect(commitDone(committing, 'FAILED')).toMatchObject({ phase: 'commit-failed', dryRun: null });
    expect(commitDone(committing, 'NOT_COMMITTABLE')).toMatchObject({ phase: 'commit-failed', dryRun: null });
    expect(commitError(committing, 422)).toMatchObject({ phase: 'ready', dryRun: null });
    expect(commitError(committing, 409)).toMatchObject({ phase: 'commit-failed', dryRun: null });
    // Réseau / 5xx : on peut réessayer (le serveur répond ALREADY_COMMITTED si c'était passé).
    expect(canCommit(commitError(committing, 0))).toBe(true);
  });

  it('nothing moves while a commit is in flight', () => {
    const { s, token } = dryRunning();
    const committing = startCommit(dryRunDone(s, { id: 41, status: 'DRY_RUN_OK' }, token, KEY));
    expect(chooseFile(committing, { name: 'x.csv', size: 1 })).toBe(committing);
    expect(changeParams(committing, 'autre')).toBe(committing);
    expect(canDryRun(committing)).toBe(false);
  });
});

describe('import logic — input and display', () => {
  it('file and cutover checks', () => {
    expect(importFileError({ name: 'a.XLSX', size: 10 })).toBeNull();
    expect(importFileError({ name: 'a.csv', size: 10 })).toBeNull();
    expect(importFileError({ name: 'a.pdf', size: 10 })).toBe('RECOUVREMENT.IMPORT.ERRORS.FORMAT');
    expect(importFileError({ name: 'a.csv', size: 11 * 1024 * 1024 })).toBe('RECOUVREMENT.IMPORT.ERRORS.TOO_LARGE');
    expect(importFileError({ name: 'a.csv', size: 0 })).toBe('RECOUVREMENT.IMPORT.ERRORS.EMPTY');
    expect(cutoverError('2026-12-30', '2026-12-30')).toBeNull();
    expect(cutoverError('2026-12-31', '2026-12-30')).toBe('RECOUVREMENT.IMPORT.ERRORS.CUTOVER_FUTURE');
    expect(cutoverError('', '2026-12-30')).toBe('RECOUVREMENT.IMPORT.ERRORS.CUTOVER_INVALID');
  });

  it('status, kind and reason labels; unknown codes fall back to the server message', () => {
    expect(importStatusView('DRY_RUN_OK').key).toBe('RECOUVREMENT.IMPORT.STATUS.DRY_RUN_OK');
    expect(importStatusView('COMMIT_FAILED').chip).toContain('danger');
    expect(importStatusView('???').key).toBe('');
    expect(issueKindView('DUPLICATE').key).toBe('RECOUVREMENT.IMPORT.KIND.DUPLICATE');
    expect(issueKindView('REJECT').key).toBe('RECOUVREMENT.IMPORT.KIND.REJECT');
    expect(issueReasonKey('amount_due_mismatch')).toBe('RECOUVREMENT.IMPORT.ISSUE.AMOUNT_DUE_MISMATCH');
    expect(issueReasonKey('NEW_CODE')).toBeNull();
    expect(IMPORT_ISSUE_CODES.has('DATA_CHANGED')).toBe(true);
  });

  it('summary entries in reading order, unknown keys kept raw', () => {
    const e = summaryEntries({ plansToCreate: 2, checkOnly: 5, futureKey: 1 }, 'RECEIVABLES');
    expect(e.slice(0, 2)).toEqual([
      { key: 'checkOnly', labelKey: 'RECOUVREMENT.IMPORT.SUMMARY.checkOnly', count: 5 },
      { key: 'plansToCreate', labelKey: 'RECOUVREMENT.IMPORT.SUMMARY.plansToCreate', count: 2 },
    ]);
    expect(e.at(-1)).toEqual({ key: 'futureKey', labelKey: null, count: 1 });
    expect(summaryEntries(null, 'HISTORY').map(x => x.key)).toEqual(['rowsToInsert', 'alreadyImported', 'unmatchedClientCodes']);
  });

  it('issues: rejects first, then duplicates, by row; outcome messages', () => {
    const sorted = sortedIssues([
      { kind: 'DUPLICATE', row: 2 }, { kind: 'REJECT', row: 9 }, { kind: 'REJECT', row: 0 },
    ]);
    expect(sorted.map(i => `${i.kind}${i.row}`)).toEqual(['REJECT0', 'REJECT9', 'DUPLICATE2']);
    expect(commitOutcomeKey('COMMITTED')).toBe('RECOUVREMENT.IMPORT.COMMIT_DONE');
    expect(commitOutcomeKey('ALREADY_COMMITTED')).toBe('RECOUVREMENT.IMPORT.COMMIT_ALREADY');
    expect(commitOutcomeKey('NOT_COMMITTABLE')).toBe('RECOUVREMENT.IMPORT.COMMIT_NOT_COMMITTABLE');
    expect(commitOutcomeKey('FAILED')).toBe('RECOUVREMENT.IMPORT.COMMIT_FAILED');
  });
});
