/** Aides pures de la grille de saisie manuelle (suivi des modifications). */
import type { ManualEntry } from './forecast.model';

/** Clé d'une cellule : `LIGNE|AAAA-MM`. */
export function cellKey(lineCode: string, year: number, month: number): string {
  return `${lineCode}|${year}-${String(month).padStart(2, '0')}`;
}

/** `'1 250,5'` → 1250.5 · vide / invalide → null. */
export function parseAmount(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = raw.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const normAmount = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v);
const normComment = (c: string | null | undefined) => {
  const t = (c ?? '').trim();
  return t ? t : null;
};

/**
 * Journal de modifications → lot à envoyer : la dernière valeur par cellule l'emporte (ordre = première modification),
 * un montant vidé devient `amount: null` (suppression côté serveur), un commentaire blanc
 * devient null. Avec `original` (valeur enregistrée de la cellule), les cellules revenues à
 * leur valeur d'origine — ou vidées alors que rien n'était saisi — sont écartées.
 */
export function toEntries(
  edits: ManualEntry[],
  original?: (e: ManualEntry) => { amount: number | null; comment: string | null } | undefined,
): ManualEntry[] {
  const last = new Map<string, ManualEntry>();
  for (const e of edits) {
    const key = cellKey(e.lineCode, e.year, e.month);
    last.set(key, { year: e.year, month: e.month, lineCode: e.lineCode,
                    amount: normAmount(e.amount), comment: normComment(e.comment) });
  }
  const out: ManualEntry[] = [];
  for (const e of last.values()) {
    const o = original?.(e);
    const oAmount = normAmount(o?.amount);
    const oComment = normComment(o?.comment);
    if (e.amount == null) {
      if (original && oAmount == null) continue;       // rien n'était saisi : rien à supprimer
      out.push({ ...e, comment: null });
      continue;
    }
    if (o && oAmount === e.amount && oComment === e.comment) continue;
    out.push(e);
  }
  return out;
}
