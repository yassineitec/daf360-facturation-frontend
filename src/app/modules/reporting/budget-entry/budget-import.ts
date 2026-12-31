import { BUDGET_SHEET_ROWS } from './budget-sheet';
import { BudgetImportDto } from '../pl-reporting.model';

/** Une cellule saisie : le montant tel que tapé, sa devise, et sa valeur EUR. */
export interface TypedCell { amount: number; currency: string; eur: number; }
export type TypedCells = Record<string, (TypedCell | null)[]>;

export function emptyTyped(): TypedCells {
  const out: TypedCells = {};
  for (const r of BUDGET_SHEET_ROWS) if (!r.computed) out[r.code] = new Array<TypedCell | null>(12).fill(null);
  return out;
}

/** Ce qu'un fichier change dans la grille. */
export interface ImportSummary { added: number; changed: number; emptied: number; }

/** Écart EUR sous lequel un montant converti (arrondi) est le même montant. */
const SAME_EUR = 0.02;

const counts = new Set(BUDGET_SHEET_ROWS.filter(r => r.kind === 'count').map(r => r.code));

/** Vide et 0 sont pareils : le modèle rend vide une case jamais saisie. */
function same(a: TypedCell | null, b: TypedCell | null): boolean {
  if (!a?.amount || !b?.amount) return !a?.amount && !b?.amount;
  return a.currency === b.currency ? a.amount === b.amount : Math.abs(a.eur - b.eur) <= SAME_EUR;
}

/**
 * La grille après l'import : seules les cellules du fichier bougent, et une cellule dont le montant
 * n'a pas changé garde ce qui a été tapé (montant et devise). `saved` : une cellule qui revient à sa
 * valeur enregistrée n'est plus une modification.
 */
export function applyImport(current: TypedCells, saved: TypedCells, file: BudgetImportDto): { cells: TypedCells; summary: ImportSummary } {
  const cells: TypedCells = Object.fromEntries(Object.entries(current).map(([code, row]) => [code, [...row]]));
  const summary: ImportSummary = { added: 0, changed: 0, emptied: 0 };
  for (const c of file.cells) {
    const row = cells[c.rowCode];
    if (!row) continue;
    const m = c.month - 1;
    const next: TypedCell | null = c.amount == null ? null : {
      amount: Number(c.amount),
      currency: counts.has(c.rowCode) ? 'EUR' : file.currency ?? 'EUR',
      eur: Number(c.amountEur),
    };
    const before = row[m];
    if (same(before, next)) continue;
    if (!before?.amount) summary.added++;
    else if (!next?.amount) summary.emptied++;
    else summary.changed++;
    const stored = saved[c.rowCode][m];
    row[m] = same(stored, next) ? stored : next;
  }
  return { cells, summary };
}
