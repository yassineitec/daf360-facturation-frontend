import type { CurrencyAmount, UnmatchedAgingBucket, UnmatchedSummaryDto } from '../payment.model';

/**
 * Ancienneté des lignes bancaires non rapprochées (F.06 phase 3, WP3.2 — exigence v2.1 ; écran WP3.5, lot
 * P3-F1b) : règles pures de la carte « Virements non rapprochés ».
 *
 * Tranches du serveur `agingBuckets` : 0-7 / 8-30 / 31-60 / 61-90 / 90+ jours depuis la date de l'opération
 * (bornes incluses), chacune avec son nombre de lignes, son total converti dans la devise du résumé et le
 * détail par devise d'origine (sans conversion) ; plus l'âge de la plus ancienne ligne. Un serveur antérieur
 * à WP3.2 n'envoie que les 4 tranches historiques (0-30 / 31-60 / 61-90 / 90+) : elles s'affichent alors.
 *
 * Barres : part du NOMBRE de lignes (toujours positif — les totaux convertis peuvent inclure des débits
 * négatifs, et une devise sans taux compte 0).
 */

/** Codes des tranches, dans l'ordre d'affichage. */
export const UNMATCHED_AGING_CODES: readonly string[] = ['0-7', '8-30', '31-60', '61-90', '90+'];

/** Teinte d'une tranche, de la plus récente à la plus ancienne ; `neutral` = tranche inconnue de l'écran. */
export type AgingTone = 'fresh' | 'recent' | 'watch' | 'late' | 'critical' | 'neutral';

const FINE_TONES: readonly AgingTone[] = ['fresh', 'recent', 'watch', 'late', 'critical'];
const LEGACY_TONES: readonly AgingTone[] = ['recent', 'watch', 'late', 'critical'];

/** Barre la plus fine dessinée pour une tranche qui a au moins une ligne (sinon invisible). */
export const MIN_VISIBLE_BAR_PCT = 2;

export interface AgingRowView {
  code:        string;
  /** Clé i18n de la plage (« 8 – 30 j », « > 90 j »). */
  labelKey:    string;
  labelParams: Record<string, number>;
  count:       number;
  /** Total converti, dans la devise du résumé. */
  amount:      number;
  /** Largeur de la barre en % : part des lignes (au moins `MIN_VISIBLE_BAR_PCT` dès qu'il y en a une). */
  barPct:      number;
  /** Part réelle des lignes, en % arrondi (info-bulle). */
  sharePct:    number;
  tone:        AgingTone;
  /** Montants par devise d'origine, triés par code. */
  currencies:  CurrencyAmount[];
  /** Détail par devise utile : plusieurs devises, ou une seule différente de celle du résumé. */
  showCurrencies: boolean;
}

export interface UnmatchedAgingView {
  /** `fine` = tranches WP3.2 ; `legacy` = 4 tranches historiques (serveur plus ancien). */
  kind:          'fine' | 'legacy';
  rows:          AgingRowView[];
  totalCount:    number;
  totalAmount:   number;
  devise:        string;
  /** Âge en jours de la plus ancienne ligne ; `null` sans ligne (ou serveur plus ancien). */
  oldestDays:    number | null;
  /** Date de calcul des âges. */
  asOf:          string | null;
  fxApproximate: boolean;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Libellé d'une plage : « {{min}} – {{max}} j », ou « > {{after}} j » pour la dernière (sans borne haute). */
export function agingRange(minDays: number | null | undefined, maxDays: number | null | undefined):
  { labelKey: string; labelParams: Record<string, number> } {
  const min = Math.max(0, Math.trunc(num(minDays)));
  if (maxDays != null && Number.isFinite(Number(maxDays))) {
    return { labelKey: 'PAYMENTS.RECON.AGING.RANGE', labelParams: { min, max: Math.trunc(Number(maxDays)) } };
  }
  return { labelKey: 'PAYMENTS.RECON.AGING.OPEN', labelParams: { after: Math.max(0, min - 1) } };
}

/** Le détail par devise : codes en majuscules, regroupés, triés ; lignes sans devise ignorées. */
export function currencyBreakdown(list: readonly (CurrencyAmount | null | undefined)[] | null | undefined): CurrencyAmount[] {
  const map = new Map<string, CurrencyAmount>();
  for (const c of list ?? []) {
    const currency = (c?.currency ?? '').trim().toUpperCase();
    if (!c || !currency) continue;
    const prev = map.get(currency);
    map.set(currency, { currency, count: (prev?.count ?? 0) + num(c.count), amount: (prev?.amount ?? 0) + num(c.amount) });
  }
  return [...map.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

/** Le détail par devise mérite d'être montré : plusieurs devises, ou une seule autre que celle du résumé. */
export function showCurrencyBreakdown(currencies: readonly CurrencyAmount[], devise: string | null | undefined): boolean {
  if (currencies.length > 1) return true;
  return currencies.length === 1 && currencies[0].currency !== (devise ?? '').trim().toUpperCase();
}

interface RawRow { code: string; minDays: number; maxDays: number | null; count: number; amount: number;
                   tone: AgingTone; currencies: CurrencyAmount[]; order: number }

function fineRows(buckets: readonly UnmatchedAgingBucket[]): RawRow[] {
  return buckets
    .filter(b => !!b && (b.code ?? '').toString().trim() !== '')
    .map(b => {
      const code = String(b.code).trim();
      const known = UNMATCHED_AGING_CODES.indexOf(code);
      return {
        code, minDays: num(b.minDays), maxDays: b.maxDays ?? null, count: Math.max(0, num(b.count)), amount: num(b.montant),
        tone: known >= 0 ? FINE_TONES[known] : 'neutral', currencies: currencyBreakdown(b.byCurrency),
        // Tranches connues dans l'ordre de l'écran, une tranche inconnue (serveur plus récent) après, par borne basse.
        order: known >= 0 ? known : UNMATCHED_AGING_CODES.length + num(b.minDays) / 100_000,
      };
    })
    .sort((a, b) => a.order - b.order);
}

function legacyRows(s: UnmatchedSummaryDto): RawRow[] {
  const raw: [string, number, number | null, { count: number; montant: number } | null | undefined][] = [
    ['0-30', 0, 30, s.bucket0_30], ['31-60', 31, 60, s.bucket31_60], ['61-90', 61, 90, s.bucket61_90], ['90+', 91, null, s.bucket90plus],
  ];
  return raw.map(([code, minDays, maxDays, b], i) => ({
    code, minDays, maxDays, count: Math.max(0, num(b?.count)), amount: num(b?.montant), tone: LEGACY_TONES[i],
    currencies: [], order: i,
  }));
}

/**
 * La carte des non-rapprochés : tranches dans l'ordre (fines si le serveur les donne, sinon historiques),
 * barres à la part des lignes, détail par devise quand il apporte quelque chose, total, nombre de lignes,
 * âge de la plus ancienne. `null` sans résumé.
 */
export function unmatchedAgingView(summary: UnmatchedSummaryDto | null | undefined): UnmatchedAgingView | null {
  if (!summary) return null;
  const devise = (summary.devise ?? '').trim().toUpperCase();
  const fine = Array.isArray(summary.agingBuckets) && summary.agingBuckets.length > 0;
  const raw = fine ? fineRows(summary.agingBuckets as UnmatchedAgingBucket[]) : legacyRows(summary);
  const countSum = raw.reduce((s, r) => s + r.count, 0);
  const rows: AgingRowView[] = raw.map(r => {
    const share = countSum > 0 ? (r.count / countSum) * 100 : 0;
    const sharePct = Math.round(share * 10) / 10;
    return {
      code: r.code, ...agingRange(r.minDays, r.maxDays), count: r.count, amount: r.amount,
      barPct: r.count > 0 ? Math.max(MIN_VISIBLE_BAR_PCT, sharePct) : 0, sharePct, tone: r.tone,
      currencies: r.currencies, showCurrencies: showCurrencyBreakdown(r.currencies, devise),
    };
  });
  const totalCount = fine && summary.totalCount != null && Number.isFinite(Number(summary.totalCount))
    ? Number(summary.totalCount) : countSum;
  const oldest = fine && summary.oldestDays != null && Number.isFinite(Number(summary.oldestDays)) ? Number(summary.oldestDays) : null;
  return {
    kind: fine ? 'fine' : 'legacy',
    rows,
    totalCount,
    totalAmount: summary.totalUnmatchedAmount != null ? num(summary.totalUnmatchedAmount) : rows.reduce((s, r) => s + r.amount, 0),
    devise,
    oldestDays: totalCount > 0 ? oldest : null,
    asOf: fine ? (summary.asOf ?? null) : null,
    fxApproximate: summary.fxApproximate === true,
  };
}
