import type { ProvisionLine, ProvisionRate, ProvisionRateChangeRequestDto, ProvisionRunDto } from './provision.model';
import { RATIONALE_MIN, TEXT_MAX } from '../recouvrement-approvals/recouvrement-case.logic';

/**
 * Règles pures de l'écran des provisions (F.06 phase 2, WP2F.2), alignées sur le serveur
 * (`ProvisionBuckets`, `ProvisionRateService.validateRates`, `ProvisionController`) et testées sans
 * DOM. Le front prévient, le serveur tranche (son message s'affiche s'il refuse).
 */

// ── Tranches ─────────────────────────────────────────────────────────────────

/** Les 7 tranches de provision (`ProvisionBuckets.CODES`), bornes fixes, dans l'ordre d'affichage. */
export const PROVISION_BUCKETS = ['0-30', '31-60', '61-90', '91-180', '181-365', '366-730', '731+'] as const;

/** Tranches de LIGNE (`ProvisionBuckets.LINE_CODES`) : les 7, puis CONTENTIOUS et WRITTEN_OFF. */
export const PROVISION_LINE_BUCKETS: readonly string[] = [...PROVISION_BUCKETS, 'CONTENTIOUS', 'WRITTEN_OFF'];

/** Tranches particulières : la ligne y est isolée mais garde le taux de sa tranche d'âge. */
export const SPECIAL_PROVISION_BUCKETS: ReadonlySet<string> = new Set(['CONTENTIOUS', 'WRITTEN_OFF']);

/** Rang d'affichage d'un code de tranche ; inconnu → en dernier. */
export function provisionBucketRank(code: string | null | undefined): number {
  const i = PROVISION_LINE_BUCKETS.indexOf(code ?? '');
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

/** Lignes ou totaux triés dans l'ordre des tranches (âge croissant, puis contentieux, puis perte). */
export function sortByProvisionBucket<T extends { bucketCode: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) =>
    provisionBucketRank(a.bucketCode) - provisionBucketRank(b.bucketCode) || a.bucketCode.localeCompare(b.bucketCode));
}

/** Un libellé à traduire : clé i18n et paramètres. */
export interface I18nLabel { key: string; params?: Record<string, unknown>; }

/**
 * Libellé d'une tranche de provision : `0-30` → « 0 à 30 j », `731+` → « Plus de 730 j »,
 * CONTENTIOUS / WRITTEN_OFF → leur nom ; un code inconnu s'affiche brut.
 */
export function provisionBucketLabel(code: string | null | undefined): I18nLabel {
  const c = (code ?? '').trim();
  if (c === 'CONTENTIOUS') return { key: 'RECOUVREMENT.PROVISIONS.BUCKET.CONTENTIOUS' };
  if (c === 'WRITTEN_OFF') return { key: 'RECOUVREMENT.PROVISIONS.BUCKET.WRITTEN_OFF' };
  const range = /^(\d{1,5})-(\d{1,5})$/.exec(c);
  if (range) return { key: 'RECOUVREMENT.PROVISIONS.BUCKET.RANGE', params: { min: Number(range[1]), max: Number(range[2]) } };
  const open = /^(\d{1,5})\+$/.exec(c);
  if (open) return { key: 'RECOUVREMENT.PROVISIONS.BUCKET.OVER', params: { n: Number(open[1]) - 1 } };
  return { key: 'RECOUVREMENT.PROVISIONS.BUCKET.RAW', params: { code: c || '—' } };
}

/** Tranche d'âge à rappeler sous une ligne isolée (contentieux, perte) ; `null` pour une ligne ordinaire. */
export function lineAgeBucket(line: Pick<ProvisionLine, 'bucketCode' | 'ageBucketCode'>): string | null {
  return SPECIAL_PROVISION_BUCKETS.has(line.bucketCode) && line.ageBucketCode ? line.ageBucketCode : null;
}

// ── Statut d'une proposition ─────────────────────────────────────────────────

/** Pastille du statut : proposée (à revoir) ou revue (figée). Classes littérales et complètes. */
export function provisionRunStatusView(status: string | null | undefined): { key: string; chip: string; icon: string } {
  switch ((status ?? '').toUpperCase()) {
    case 'PROPOSED': return { key: 'RECOUVREMENT.PROVISIONS.STATUS.PROPOSED', chip: 'bg-warning/10 text-warning', icon: 'pending_actions' };
    case 'REVIEWED': return { key: 'RECOUVREMENT.PROVISIONS.STATUS.REVIEWED', chip: 'bg-teal/10 text-teal',       icon: 'verified' };
    default:         return { key: '', chip: 'bg-surface-container text-on-surface-variant', icon: 'help' };
  }
}

// ── Taux ─────────────────────────────────────────────────────────────────────

export const RATE_MAX = 100;
export const RATE_DECIMALS = 4;

/** Saisie d'un taux (« 12,5 », « 12.5 », 12.5) → nombre, `null` si vide ou illisible. */
export function parseRate(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/[\s\u00a0\u202f%]/g, '').replace(',', '.');
  if (!s || !/^-?\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function atMostDecimals(n: number, digits: number): boolean {
  const f = 10 ** digits;
  return Math.abs(n * f - Math.round(n * f)) < 1e-6;
}

/** Clé i18n de l'erreur d'un taux (0..100 %, 4 décimales au plus), `null` s'il est valable. */
export function rateError(v: unknown): string | null {
  const n = parseRate(v);
  if (n == null) return 'RECOUVREMENT.PROVISION_RATES.ERRORS.RATE_REQUIRED';
  if (n < 0 || n > RATE_MAX) return 'RECOUVREMENT.PROVISION_RATES.ERRORS.RATE_RANGE';
  if (!atMostDecimals(n, RATE_DECIMALS)) return 'RECOUVREMENT.PROVISION_RATES.ERRORS.RATE_DECIMALS';
  return null;
}

/** Les taux d'une réponse `rates` en dictionnaire code → taux. */
export function ratesRecord(rates: readonly Pick<ProvisionRate, 'code' | 'rate'>[] | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rates ?? []) out[r.code] = r.rate;
  return out;
}

export interface RateDraftCheck {
  /** Clé i18n de la première erreur, `null` si les 7 taux sont valables. */
  errorKey: string | null;
  /** Tranche fautive. */
  code:     string | null;
  /** Les 7 taux analysés, seulement quand tout est valable. */
  rates:    Record<string, number> | null;
}

/** Les 7 tranches exactement, chacune valable (mêmes règles que `validateRates`). */
export function checkRateDraft(draft: Readonly<Record<string, unknown>>): RateDraftCheck {
  const rates: Record<string, number> = {};
  for (const code of PROVISION_BUCKETS) {
    const err = rateError(draft[code]);
    if (err) return { errorKey: err, code, rates: null };
    rates[code] = parseRate(draft[code]) as number;
  }
  return { errorKey: null, code: null, rates };
}

/** Mêmes taux sur les 7 tranches (un taux absent n'est jamais égal). */
export function sameRates(a: Readonly<Record<string, number>> | null | undefined,
                          b: Readonly<Record<string, number>> | null | undefined): boolean {
  if (!a || !b) return false;
  return PROVISION_BUCKETS.every(code => a[code] != null && b[code] != null && Math.abs(a[code] - b[code]) < 1e-9);
}

/** Tranches dont le taux change entre deux jeux (pour surligner une demande). */
export function changedRateCodes(previous: Readonly<Record<string, number>> | null | undefined,
                                 proposed: Readonly<Record<string, number>> | null | undefined): string[] {
  return PROVISION_BUCKETS.filter(code => {
    const x = previous?.[code], y = proposed?.[code];
    return x == null || y == null || Math.abs(x - y) >= 1e-9;
  });
}

/**
 * Erreur d'une demande de changement avant envoi : un taux invalide, une justification trop
 * courte / trop longue, ou « rien ne change » (taux ET drapeau identiques à ceux en vigueur —
 * le serveur refuse aussi). `null` si la demande peut partir.
 */
export function rateChangeError(
  current: { rates: Readonly<Record<string, number>>; pendingAccountantValidation: boolean } | null,
  draft: Readonly<Record<string, unknown>>, pendingFlag: boolean, rationale: string | null | undefined,
): { key: string; code: string | null } | null {
  const check = checkRateDraft(draft);
  if (check.errorKey) return { key: check.errorKey, code: check.code };
  if (current && sameRates(current.rates, check.rates) && current.pendingAccountantValidation === pendingFlag) {
    return { key: 'RECOUVREMENT.PROVISION_RATES.ERRORS.NO_CHANGE', code: null };
  }
  const len = (rationale ?? '').trim().length;
  if (len < RATIONALE_MIN) return { key: 'RECOUVREMENT.PROVISION_RATES.ERRORS.RATIONALE_MIN', code: null };
  if (len > TEXT_MAX) return { key: 'RECOUVREMENT.PROVISION_RATES.ERRORS.TEXT_MAX', code: null };
  return null;
}

// ── Périodes ─────────────────────────────────────────────────────────────────

/** `AAAA-MM` valable. */
export function isPeriod(p: string | null | undefined): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(p ?? '');
}

/**
 * `?paysId=…&period=AAAA-MM` — lien d'une notification PROVISION_REVIEW_DUE (cible « pays:AAAA-MM ») ;
 * `null` quand rien n'est exploitable.
 */
export function provisionLinkFromParams(paysId: string | null | undefined, period: string | null | undefined):
  { paysId: number | null; period: string | null } | null {
  const n = Number(paysId);
  const p = paysId != null && Number.isInteger(n) && n > 0 ? n : null;
  const per = isPeriod(period) ? period! : null;
  return p || per ? { paysId: p, period: per } : null;
}

/** Période d'une date (jour local). */
export function periodOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Période décalée de `months` mois. */
export function shiftPeriod(p: string, months: number): string {
  const [y, m] = p.split('-').map(Number);
  return periodOf(new Date(y, m - 1 + months, 1));
}

/**
 * Périodes proposées au sélecteur : celles qui ont une proposition, plus le mois en cours et le
 * précédent (calculables à la demande) ; jamais une période future ; la plus récente d'abord.
 */
export function periodOptions(runs: readonly Pick<ProvisionRunDto, 'period'>[], today: Date): string[] {
  const current = periodOf(today);
  const set = new Set<string>([current, shiftPeriod(current, -1)]);
  for (const r of runs) if (isPeriod(r.period) && r.period <= current) set.add(r.period);
  return [...set].sort((a, b) => b.localeCompare(a));
}

/**
 * Période ouverte par défaut : la plus récente proposition PROPOSED d'un mois CLOS (celle que le
 * passage mensuel du 1er demande de revoir), sinon la proposition la plus récente, sinon le mois en
 * cours.
 */
export function periodToReview(runs: readonly Pick<ProvisionRunDto, 'period' | 'status'>[], today: Date): string {
  const current = periodOf(today);
  const sorted = runs.filter(r => isPeriod(r.period) && r.period <= current)
    .sort((a, b) => b.period.localeCompare(a.period));
  const toReview = sorted.find(r => (r.status ?? '').toUpperCase() === 'PROPOSED' && r.period < current);
  return toReview?.period ?? sorted[0]?.period ?? current;
}

/** « Décembre 2026 » / « December 2026 » ; une valeur illisible reste telle quelle. */
export function periodLabel(p: string, lang: string | null | undefined): string {
  if (!isPeriod(p)) return p;
  const [y, m] = p.split('-').map(Number);
  const en = (lang ?? '').toLowerCase().startsWith('en');
  const s = new Intl.DateTimeFormat(en ? 'en-GB' : 'fr-FR', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ── Entité ───────────────────────────────────────────────────────────────────

/**
 * Entités proposées : les entités ARX du périmètre du sélecteur de la barre ; si ce périmètre est
 * inconnu ou n'en contient aucune, toutes les entités ARX (le serveur refuse ce qui est hors
 * périmètre, 403).
 */
export function scopedEntities<T extends { id: number }>(arx: readonly T[], scopeIds: readonly number[] | null | undefined): T[] {
  if (!scopeIds?.length) return [...arx];
  const set = new Set(scopeIds);
  const inScope = arx.filter(e => set.has(e.id));
  return inScope.length ? inScope : [...arx];
}

/** Entité retenue : la préférée (drapeaux / pays de l'utilisateur) si elle est proposée, sinon la première. */
export function pickEntity(optionIds: readonly number[], preferred: number | null | undefined): number | null {
  if (preferred != null && optionIds.includes(preferred)) return preferred;
  return optionIds[0] ?? null;
}

// ── Gestes permis (le serveur revérifie) ─────────────────────────────────────

export type HasPermission = (code: string) => boolean;

/** Lecture des provisions (`ProvisionController.READ`) — garde de la route. */
export const PROVISION_READ_PERMISSIONS = [
  'FACT_REVIEW_PROVISION', 'FACT_VIEW_RECOUVREMENT_KPI', 'FACT_APPROVE_CONTENTIOUS_CD',
  'FACT_MANAGE_RECOUVREMENT_SETTINGS', 'FACT_EXPORT_ACCOUNTING',
];
/** Recalcul et revue (`ProvisionController.REVIEW`). */
export const PROVISION_REVIEW_PERMISSION = 'FACT_REVIEW_PROVISION';
/** Demande de changement des taux (`ProvisionController.REQUEST`). */
export const PROVISION_REQUEST_PERMISSIONS = ['FACT_REVIEW_PROVISION', 'FACT_MANAGE_RECOUVREMENT_SETTINGS'];
/** Décision sur une demande de taux : le Country Director du recouvrement (`ProvisionController.APPROVE`). */
export const PROVISION_APPROVE_PERMISSION = 'FACT_APPROVE_CONTENTIOUS_CD';

export interface ProvisionReviewActions {
  /** « Recalculer » : FACT_REVIEW_PROVISION et période non revue. */
  canRun:    boolean;
  /** « Valider la revue » : FACT_REVIEW_PROVISION et proposition PROPOSED. */
  canReview: boolean;
  /** La période est revue : figée, plus de recalcul (409 serveur). */
  frozen:    boolean;
}

export function provisionReviewActions(run: Pick<ProvisionRunDto, 'status'> | null | undefined,
                                       has: HasPermission): ProvisionReviewActions {
  const reviewer = has(PROVISION_REVIEW_PERMISSION);
  const status = (run?.status ?? '').toUpperCase();
  const frozen = status === 'REVIEWED';
  return { canRun: reviewer && !frozen, canReview: reviewer && status === 'PROPOSED', frozen };
}

export interface RateRequestActions {
  /** Nouvelle demande : permission de demande et aucune demande en attente. */
  canRequest:    boolean;
  /** Approuver / refuser : Country Director, demande en attente, jamais la sienne (quatre yeux). */
  canDecide:     boolean;
  /** Annuler : le demandeur lui-même, tant que la demande est en attente. */
  canCancel:     boolean;
  /** La demande en attente est celle de l'utilisateur. */
  ownRequest:    boolean;
  /** L'historique des demandes (`GET …/rate-requests`) est lisible. */
  canSeeHistory: boolean;
}

export function rateRequestActions(
  pending: Pick<ProvisionRateChangeRequestDto, 'status' | 'requestedBy'> | null | undefined,
  me: number | null | undefined, has: HasPermission,
): RateRequestActions {
  const requester = PROVISION_REQUEST_PERMISSIONS.some(has);
  const approver = has(PROVISION_APPROVE_PERMISSION);
  const isPending = (pending?.status ?? '').toUpperCase() === 'PENDING';
  const own = isPending && me != null && pending?.requestedBy === me;
  return {
    canRequest:    requester && !isPending,
    canDecide:     approver && isPending && !own,
    canCancel:     requester && own,
    ownRequest:    own,
    canSeeHistory: requester || approver,
  };
}
