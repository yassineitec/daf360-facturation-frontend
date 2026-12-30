import type {
  FxPairTotal, FxRevaluationLine, FxRevaluationRunDto,
} from './fx-revaluation.model';
import { formatNativeAmount, serverMessage } from '../recouvrement-format';
import { isPeriod, periodOf, shiftPeriod } from '../recouvrement-provisions/provision.logic';
import { formatDate } from '../payments-display';

/**
 * Règles pures de la vue « Réévaluation de change » (F.06 phase 3, WP3.5 — instantanés WP3.3 / REC-10),
 * séparées du composant pour être testées sans DOM. Elles reprennent celles de `FxRevaluationService`
 * (le serveur reste juge, son message s'affiche s'il refuse) :
 *
 * - un instantané OPEN se recalcule (lignes remplacées) ; LOCKED est figé : plus aucun recalcul (409) ;
 * - seul le mois qui vient de se terminer se calcule (les restes dus n'ont pas d'historique ; 422 sinon) ;
 * - « Clôturer le mois » verrouille un instantané OPEN ; une NOTE est obligatoire quand des lignes n'ont
 *   pas de taux (`missingRateCount > 0`), 500 caractères au plus ;
 * - une ligne MISSING_RATE n'a JAMAIS de valeur réévaluée ni de taux (« taux manquant ») ;
 * - les montants d'origine des factures et des créances ne sont jamais modifiés : l'instantané en garde une
 *   copie, valorisée au taux de fin de mois du mois exact.
 */

/** Lecture des instantanés (`FxRevaluationController.READ`) — garde de la route et du menu. */
export const FX_READ_PERMISSION = 'FACT_VIEW_FX_SNAPSHOT';
/** Calcul et verrou (`FxRevaluationController.MANAGE`). */
export const FX_MANAGE_PERMISSION = 'FACT_MANAGE_RECOUVREMENT_SETTINGS';
/** `FxRevaluationService.NOTE_MAX`. */
export const FX_NOTE_MAX = 500;
/** Statuts de `pl_monthly_exchange_rates` connus (`StrictMonthEndRates.RANK`). */
export const FX_RATE_STATUSES: readonly string[] = ['CONFIRMED', 'SOURCED', 'DERIVED', 'SEED', 'REVIEW'];

export type HasPermission = (code: string) => boolean;
type Translate = (key: string, params?: Record<string, unknown>) => string;

const upper = (v: string | null | undefined) => (v ?? '').trim().toUpperCase();

function locale(lang: string | null | undefined): string {
  return (lang ?? '').toLowerCase().startsWith('en') ? 'en-GB' : 'fr-FR';
}

// ── Statut d'un instantané ───────────────────────────────────────────────────

export interface FxChipView { key: string; chip: string; icon: string; }

/** OPEN / LOCKED, et « Non calculé » sans instantané ; un statut inconnu garde son code (`key` vide). */
export function fxRunStatusView(status: string | null | undefined): FxChipView {
  const s = upper(status);
  if (!s) return { key: 'RECOUVREMENT.FX.STATUS.NONE', chip: 'bg-surface-container text-on-surface-variant', icon: 'pending' };
  if (s === 'OPEN') return { key: 'RECOUVREMENT.FX.STATUS.OPEN', chip: 'bg-info/10 text-info', icon: 'lock_open' };
  if (s === 'LOCKED') return { key: 'RECOUVREMENT.FX.STATUS.LOCKED', chip: 'bg-secondary/10 text-secondary', icon: 'lock' };
  return { key: '', chip: 'bg-surface-container text-on-surface-variant', icon: 'help' };
}

export function isLocked(run: Pick<FxRevaluationRunDto, 'status'> | null | undefined): boolean {
  return upper(run?.status) === 'LOCKED';
}

// ── Mois ─────────────────────────────────────────────────────────────────────

/** Le mois qui vient de se terminer — le seul calculable (`FxRevaluationService.run`). */
export function justEndedPeriod(today: Date): string {
  return shiftPeriod(periodOf(today), -1);
}

/** Une ligne de la liste des mois : un instantané, ou le mois qui vient de se terminer pas encore calculé. */
export interface FxMonthRow { period: string; run: FxRevaluationRunDto | null; }

/**
 * Les mois de l'entité, le plus récent d'abord : les instantanés (mois terminés seulement), précédés du mois
 * qui vient de se terminer s'il n'a pas encore d'instantané (le passage mensuel tourne le 1er).
 */
export function fxMonthRows(runs: readonly FxRevaluationRunDto[] | null | undefined, today: Date): FxMonthRow[] {
  const current = periodOf(today);
  const rows: FxMonthRow[] = (runs ?? [])
    .filter(r => isPeriod(r?.period) && r.period < current)
    .slice()
    .sort((a, b) => b.period.localeCompare(a.period))
    .map(r => ({ period: r.period, run: r }));
  const justEnded = justEndedPeriod(today);
  if (!rows.some(r => r.period === justEnded)) rows.unshift({ period: justEnded, run: null });
  return rows;
}

/**
 * Mois ouvert par défaut : celui d'un lien (`?period=`) s'il est terminé, sinon l'instantané le plus récent,
 * sinon le mois qui vient de se terminer (état « non calculé »).
 */
export function defaultFxPeriod(runs: readonly FxRevaluationRunDto[] | null | undefined, today: Date,
                                linked?: string | null): string {
  if (isPeriod(linked) && linked! < periodOf(today)) return linked!;
  return fxMonthRows(runs, today).find(r => r.run)?.period ?? justEndedPeriod(today);
}

// ── Gestes permis (le serveur revérifie) ─────────────────────────────────────

export interface FxActions {
  /** FACT_MANAGE_RECOUVREMENT_SETTINGS. */
  canManage:      boolean;
  /** Bouton « Calculer » / « Recalculer » montré (désactivé au besoin, avec sa raison). */
  showRun:        boolean;
  /** Premier calcul du mois (« Calculer ») plutôt qu'un recalcul. */
  firstRun:       boolean;
  runDisabled:    boolean;
  /** Raison du blocage (clé i18n) : verrouillé, ou mois autre que celui qui vient de se terminer. */
  runBlockedKey:  string | null;
  /** « Clôturer le mois » : instantané OPEN. */
  showClose:      boolean;
  /** Des lignes n'ont pas de taux : la note devient obligatoire pour verrouiller. */
  closeNeedsNote: boolean;
  locked:         boolean;
}

/**
 * Gestes sur le mois choisi :
 * - « Calculer » / « Recalculer » : FACT_MANAGE_RECOUVREMENT_SETTINGS ; désactivé quand l'instantané est
 *   verrouillé (409 serveur) ou que le mois n'est pas celui qui vient de se terminer (422 serveur) ;
 * - « Clôturer le mois » : même permission, instantané existant et OPEN ; note obligatoire s'il manque des taux.
 */
export function fxActions(run: Pick<FxRevaluationRunDto, 'status' | 'missingRateCount'> | null | undefined,
                          period: string | null | undefined, has: HasPermission, today: Date): FxActions {
  const canManage = has(FX_MANAGE_PERMISSION);
  const locked = isLocked(run);
  const computable = isPeriod(period) && period === justEndedPeriod(today);
  const runBlockedKey = locked ? 'RECOUVREMENT.FX.RUN_BLOCKED.LOCKED'
    : !computable ? 'RECOUVREMENT.FX.RUN_BLOCKED.ONLY_JUST_ENDED'
    : null;
  return {
    canManage,
    showRun: canManage,
    firstRun: !run,
    runDisabled: runBlockedKey != null,
    runBlockedKey,
    showClose: canManage && !!run && !locked,
    closeNeedsNote: (run?.missingRateCount ?? 0) > 0,
    locked,
  };
}

// ── Note du verrou ───────────────────────────────────────────────────────────

export interface FxCloseNoteCheck {
  /** Clé i18n de l'erreur, `null` si la clôture peut partir. */
  errorKey: string | null;
  /** La note envoyée : texte nettoyé, `null` si vide. */
  note:     string | null;
}

/** Règle du serveur (`FxRevaluationService.close`) : vide = pas de note ; 500 caractères au plus ; obligatoire s'il manque des taux. */
export function checkCloseNote(raw: string | null | undefined, missingRateCount: number | null | undefined): FxCloseNoteCheck {
  const note = (raw ?? '').trim() || null;
  if (note && note.length > FX_NOTE_MAX) return { errorKey: 'RECOUVREMENT.FX.CLOSE.ERRORS.NOTE_MAX', note };
  if ((missingRateCount ?? 0) > 0 && !note) return { errorKey: 'RECOUVREMENT.FX.CLOSE.ERRORS.NOTE_REQUIRED', note: null };
  return { errorKey: null, note };
}

// ── Taux ─────────────────────────────────────────────────────────────────────

/** Un taux croisé : 4 à 6 décimales (comme Administration › Taux mensuels) ; `—` sans taux. */
export function formatFxRate(rate: number | null | undefined, lang: string | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return new Intl.NumberFormat(locale(lang), { minimumFractionDigits: 4, maximumFractionDigits: 6 }).format(rate);
}

export interface FxRateStatusView {
  /** Clé i18n du libellé ; `null` pour un statut inconnu (son code s'affiche). */
  key:       string | null;
  code:      string;
  chip:      string;
  confirmed: boolean;
}

/** Statut du taux (le plus faible des deux jambes) : CONFIRMED en vert, les autres « non confirmés ». */
export function fxRateStatusView(status: string | null | undefined): FxRateStatusView | null {
  const s = upper(status);
  if (!s) return null;
  const known = FX_RATE_STATUSES.includes(s);
  const confirmed = s === 'CONFIRMED';
  return {
    key: known ? `RECOUVREMENT.FX.RATE_STATUS.${s}` : null,
    code: s,
    chip: confirmed ? 'bg-success/10 text-success' : s === 'REVIEW' ? 'bg-danger/10 text-danger' : 'bg-warning/10 text-warning',
    confirmed,
  };
}

/** « SAR/EUR,USD/EUR » → [« SAR/EUR », « USD/EUR »]. */
export function missingPairsOf(raw: string | null | undefined): string[] {
  return (raw ?? '').split(',').map(p => p.trim()).filter(Boolean);
}

// ── Lignes ───────────────────────────────────────────────────────────────────

export interface FxLineView {
  id:                number;
  invoiceId:         number;
  /** Numéro de la facture, sinon « #id ». */
  invoice:           string;
  receivableStatus:  string | null;
  originalCurrency:  string;
  reportingCurrency: string;
  /** Reste dû COPIÉ, dans la devise d'origine. */
  original:          string;
  /** Taux appliqué ; `null` quand il manque (jamais de valeur inventée). */
  rate:              string | null;
  rateStatus:        FxRateStatusView | null;
  /** Montant réévalué, devise de reporting ; `null` quand le taux manque. */
  revalued:          string | null;
  missing:           boolean;
  missingPairs:      string[];
}

/**
 * Une ligne de l'instantané pour le tableau. MISSING_RATE l'emporte toujours : ni taux, ni statut, ni montant
 * réévalué — même si une valeur arrivait par erreur, rien n'est affiché (« taux manquant »).
 */
export function fxLineView(l: FxRevaluationLine, lang: string | null | undefined): FxLineView {
  const missing = !!l.missingRate || l.rateApplied == null || l.revaluedAmount == null;
  const from = upper(l.originalCurrency);
  const to = upper(l.reportingCurrency);
  return {
    id: l.id,
    invoiceId: l.invoiceId,
    invoice: (l.invoiceNumber ?? '').trim() || `#${l.invoiceId}`,
    receivableStatus: l.receivableStatus ?? null,
    originalCurrency: from,
    reportingCurrency: to,
    original: formatNativeAmount(l.originalAmountDue, from, lang),
    rate: missing ? null : formatFxRate(l.rateApplied, lang),
    rateStatus: missing ? null : fxRateStatusView(l.rateStatus),
    revalued: missing ? null : formatNativeAmount(l.revaluedAmount, to, lang),
    missing,
    missingPairs: missing ? missingPairsOf(l.missingPairs) : [],
  };
}

// ── Totaux par paire ─────────────────────────────────────────────────────────

export interface FxPairTotalView {
  key:            string;
  from:           string;
  to:             string;
  lineCount:      number;
  missingCount:   number;
  valuedCount:    number;
  /** Total d'origine de toutes les lignes de la paire. */
  original:       string;
  /** Total d'origine des lignes valorisées ; `null` quand aucune ne l'est. */
  originalValued: string | null;
  /** Total réévalué ; `null` quand aucune ligne n'a de taux (jamais « 0 » inventé). */
  revalued:       string | null;
  rate:           string | null;
  rateStatus:     FxRateStatusView | null;
  allMissing:     boolean;
  /** Une partie des lignes seulement est valorisée : le réévalué ne les compte pas. */
  partlyMissing:  boolean;
}

/**
 * Totaux d'une paire (origine → reporting). Le serveur renvoie 0 comme total réévalué quand aucune ligne n'a
 * de taux : affiché comme manquant, pas comme zéro. Le total d'origine valorisé est celui à comparer au
 * réévalué.
 */
export function fxPairTotalView(t: FxPairTotal, lang: string | null | undefined): FxPairTotalView {
  const from = upper(t.originalCurrency);
  const to = upper(t.reportingCurrency);
  const lineCount = Math.max(0, t.lineCount ?? 0);
  const missingCount = Math.min(lineCount, Math.max(0, t.missingRateCount ?? 0));
  const valuedCount = lineCount - missingCount;
  const allMissing = valuedCount <= 0;
  return {
    key: `${from}>${to}`,
    from,
    to,
    lineCount,
    missingCount,
    valuedCount,
    original: formatNativeAmount(t.originalTotal ?? 0, from, lang),
    originalValued: allMissing ? null : formatNativeAmount(t.originalValuedTotal ?? 0, from, lang),
    revalued: allMissing ? null : formatNativeAmount(t.revaluedTotal ?? 0, to, lang),
    rate: allMissing || t.rateApplied == null ? null : formatFxRate(t.rateApplied, lang),
    rateStatus: allMissing ? null : fxRateStatusView(t.rateStatus),
    allMissing,
    partlyMissing: missingCount > 0 && !allMissing,
  };
}

/** Les paires dans l'ordre du serveur (origine puis reporting), dédoublonnées. */
export function fxPairTotalViews(totals: readonly FxPairTotal[] | null | undefined,
                                 lang: string | null | undefined): FxPairTotalView[] {
  const seen = new Set<string>();
  return (totals ?? [])
    .map(t => fxPairTotalView(t, lang))
    .filter(v => (seen.has(v.key) ? false : (seen.add(v.key), true)));
}

// ── En-tête ──────────────────────────────────────────────────────────────────

export interface FxRunFacts {
  asOf:       string;
  computed:   string;
  /** « Verrouillé le … par … » / « … à la clôture de la période P&L » ; vide si OPEN. */
  locked:     string;
  note:       string;
  currencies: string;
  /** OPEN alors que la période P&L du mois est clôturée : le prochain calcul verrouille tel quel. */
  plClosedOpen: boolean;
}

/** Les faits de l'en-tête d'un instantané, dans la langue de l'écran. */
export function fxRunFacts(run: FxRevaluationRunDto, lang: string | null | undefined, t: Translate): FxRunFacts {
  const name = (n: string | null | undefined, id: number | null | undefined) =>
    (n ?? '').trim() || (id != null ? `#${id}` : '');
  const computedBy = name(run.computedByName, run.computedBy);
  const computedAt = formatDate(run.computedAt, lang);
  const computed = !run.computedAt ? ''
    : computedBy ? t('RECOUVREMENT.FX.COMPUTED_AT', { at: computedAt, by: computedBy })
    : t(upper(run.lastTrigger) === 'MONTHLY' ? 'RECOUVREMENT.FX.COMPUTED_AT_MONTHLY' : 'RECOUVREMENT.FX.COMPUTED_AT_NOBODY',
        { at: computedAt });
  let locked = '';
  if (isLocked(run)) {
    const at = formatDate(run.lockedAt, lang);
    const by = name(run.lockedByName, run.lockedBy);
    locked = upper(run.lockReason) === 'PL_PERIOD_CLOSED'
      ? t('RECOUVREMENT.FX.LOCKED_PL', { at })
      : by ? t('RECOUVREMENT.FX.LOCKED_MANUAL', { at, by }) : t('RECOUVREMENT.FX.LOCKED_AT', { at });
  }
  const reporting = (run.reportingCurrencies ?? []).map(upper).filter(Boolean);
  return {
    asOf: run.asOfDate ? t('RECOUVREMENT.FX.AS_OF', { date: formatDate(run.asOfDate, lang) }) : '',
    computed,
    locked,
    note: (run.lockNote ?? '').trim(),
    currencies: t('RECOUVREMENT.FX.CURRENCIES', {
      entity: upper(run.entityCurrency) || '—', reporting: reporting.length ? reporting.join(', ') : '—',
    }),
    plClosedOpen: !isLocked(run) && !!run.plPeriodClosed,
  };
}

// ── Issue d'un calcul, refus ─────────────────────────────────────────────────

export type FxTone = 'success' | 'info' | 'warning';

/** Issue de `POST …/run` (200 ou 409) → ton et texte localisé. */
export function fxRunOutcomeView(outcome: string | null | undefined): { tone: FxTone; key: string } {
  switch (upper(outcome)) {
    case 'COMPUTED':                 return { tone: 'success', key: 'RECOUVREMENT.FX.OUTCOME.COMPUTED' };
    case 'COMPUTED_AND_LOCKED':      return { tone: 'info',    key: 'RECOUVREMENT.FX.OUTCOME.COMPUTED_AND_LOCKED' };
    case 'LOCKED_WITHOUT_RECOMPUTE': return { tone: 'warning', key: 'RECOUVREMENT.FX.OUTCOME.LOCKED_WITHOUT_RECOMPUTE' };
    case 'ALREADY_LOCKED':           return { tone: 'warning', key: 'RECOUVREMENT.FX.OUTCOME.ALREADY_LOCKED' };
    default:                         return { tone: 'info',    key: 'RECOUVREMENT.FX.OUTCOME.OTHER' };
  }
}

export interface FxRefusal {
  /** Titre localisé. */
  titleKey: string;
  /** Texte du serveur : `detail` (ProblemDetail 422 / 404 / 403) ou `message` (409 de run / close). */
  detail:   string;
  /** L'instantané a changé côté serveur (verrouillé entre-temps, introuvable) : la vue se recharge. */
  refresh:  boolean;
}

function httpStatus(err: unknown): number {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : 0;
}

/**
 * Refus d'un calcul ou d'une clôture : 409 (verrouillé — l'issue du serveur donne le titre exact), 403, 404,
 * 422 (règle : mois non terminé, autre mois que celui qui vient de se terminer, note manquante…). Le texte
 * du serveur s'affiche toujours.
 */
export function fxRefusal(err: unknown, fallback: string): FxRefusal {
  const status = httpStatus(err);
  const detail = serverMessage(err, fallback);
  if (status === 409) {
    const outcome = upper((err as { error?: { outcome?: unknown } } | null)?.error?.outcome as string | undefined);
    const titleKey = outcome === 'LOCKED_WITHOUT_RECOMPUTE' || outcome === 'ALREADY_LOCKED'
      ? fxRunOutcomeView(outcome).key : 'RECOUVREMENT.FX.REFUSAL.LOCKED';
    return { titleKey, detail, refresh: true };
  }
  if (status === 403) return { titleKey: 'RECOUVREMENT.FX.REFUSAL.FORBIDDEN', detail, refresh: false };
  if (status === 404) return { titleKey: 'RECOUVREMENT.FX.REFUSAL.NOT_FOUND', detail, refresh: true };
  if (status === 422) return { titleKey: 'RECOUVREMENT.FX.REFUSAL.RULE', detail, refresh: false };
  return { titleKey: 'RECOUVREMENT.FX.REFUSAL.ERROR', detail, refresh: false };
}
