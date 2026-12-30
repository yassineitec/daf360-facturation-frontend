import type { PaymentPlanDto, PaymentPlanInstalmentDto } from './payment-plan.model';
import { currencyFractionDigits } from '../../../shared/currency-decimals.util';
import { TEXT_MAX, parseAmount } from '../recouvrement-approvals/recouvrement-case.logic';

/**
 * Règles pures des plans de paiement (F.06 phase 2, WP2F.3), alignées sur
 * `PaymentPlanService.validateInstalments` / `sameAmount` côté serveur et testées sans DOM. Le front
 * prévient (bouton bloqué tant que le plan n'est pas valable), le serveur tranche.
 */

/** Échéances au plus par plan (`MAX_INSTALMENTS`). */
export const MAX_INSTALMENTS = 60;
/** Décimales d'un montant d'échéance (serveur : trois au plus, toutes devises). */
export const AMOUNT_DECIMALS = 3;
/** Statuts de créance depuis lesquels un plan peut être consigné (`PLANNABLE`). */
export const PLANNABLE_STATUSES: ReadonlySet<string> = new Set(['OPEN', 'PARTIALLY_PAID']);
/** Écriture d'un plan (consigner / annuler). */
export const MANAGE_PLAN_PERMISSION = 'FACT_MANAGE_PAYMENT_PLAN';
/** Lecture des plans (`PaymentPlanController.READ`) — garde de la liste. */
export const PLAN_READ_PERMISSIONS = ['FACT_VIEW_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE', 'FACT_MANAGE_PAYMENT_PLAN'];

// ── Montants ─────────────────────────────────────────────────────────────────

/**
 * Montant → unités mineures à `digits` décimales, arrondi demi-supérieur (`setScale(HALF_UP)`).
 * `toFixed(6)` gomme le bruit des flottants (1.005 × 100 = 100.49999…) avant l'arrondi.
 */
export function toMinor(amount: number, digits: number): number {
  const scaled = Number((Math.abs(amount) * 10 ** digits).toFixed(6));
  return Math.sign(amount) * Math.round(scaled);
}

/** Deux montants égaux à l'arrondi de la devise (TND 3 décimales, les autres 2) — `sameAmount` serveur. */
export function sameAmountInCurrency(a: number, b: number, currency: string | null | undefined): boolean {
  const d = currencyFractionDigits((currency ?? '').toUpperCase());
  return toMinor(a, d) === toMinor(b, d);
}

/** Arrondi d'affichage à la devise. */
export function roundToCurrency(amount: number, currency: string | null | undefined): number {
  const d = currencyFractionDigits((currency ?? '').toUpperCase());
  return toMinor(amount, d) / 10 ** d;
}

// ── Dates ────────────────────────────────────────────────────────────────────

/** `AAAA-MM-JJ` d'une date (jour local, jamais `toISOString()` et son décalage UTC). */
export function isoOfDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isIsoDate(v: string | null | undefined): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v ?? '');
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}

/** Même jour `n` mois plus tard, borné à la fin du mois (31 janv. + 1 mois → 28/29 févr.). */
export function addMonthsIso(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const lastDay = new Date(y, m - 1 + n + 1, 0).getDate();
  return isoOfDate(new Date(y, m - 1 + n, Math.min(d, lastDay)));
}

// ── Éditeur ──────────────────────────────────────────────────────────────────

/** Une échéance telle que saisie (date `AAAA-MM-JJ`, montant texte ou nombre). */
export interface InstalmentDraft {
  dueDate: string;
  amount:  string | number | null;
}

export interface PlanDraftCheck {
  /** Clé i18n de la première erreur (ligne ou plan), `null` si le plan peut partir. */
  errorKey:  string | null;
  /** Ligne fautive (0-based) ; `null` pour une erreur de plan. */
  index:     number | null;
  /** Erreur de chaque ligne (clé i18n ou `null`). */
  rowErrors: (string | null)[];
  /** Somme des montants lisibles (3 décimales). */
  total:     number;
  /** Reste dû − total, à l'arrondi de la devise ; `null` si le reste dû est inconnu. */
  difference: number | null;
  /** Total = reste dû à l'arrondi de la devise. */
  balanced:  boolean;
  /** Les échéances analysées, seulement quand tout est valable. */
  instalments: { dueDate: string; amount: number }[] | null;
}

/** Erreur d'une ligne, `null` si elle est valable (la croissance des dates se juge sur le plan). */
function rowError(row: InstalmentDraft, today: string): string | null {
  if (!isIsoDate(row.dueDate)) return 'RECOUVREMENT.PLAN.ERRORS.DATE_REQUIRED';
  if (row.dueDate < today) return 'RECOUVREMENT.PLAN.ERRORS.PAST_DATE';
  const amount = parseAmount(row.amount);
  if (amount == null) return 'RECOUVREMENT.PLAN.ERRORS.AMOUNT_REQUIRED';
  if (amount <= 0) return 'RECOUVREMENT.PLAN.ERRORS.AMOUNT_POSITIVE';
  const f = 10 ** AMOUNT_DECIMALS;
  if (Math.abs(amount * f - Math.round(amount * f)) > 1e-6) return 'RECOUVREMENT.PLAN.ERRORS.AMOUNT_DECIMALS';
  return null;
}

/**
 * Le plan saisi, ligne par ligne puis dans son ensemble : 1 à 60 échéances ; chaque date valable,
 * pas dans le passé, strictement après la précédente ; chaque montant > 0, 3 décimales au plus ;
 * total = reste dû à l'arrondi de la devise (`sameAmount`). `today` = `AAAA-MM-JJ` du jour.
 */
export function checkPlanDraft(rows: readonly InstalmentDraft[], due: number | null | undefined,
                               currency: string | null | undefined, today: string): PlanDraftCheck {
  const rowErrors: (string | null)[] = rows.map(r => rowError(r, today));
  let previous: string | null = null;
  rows.forEach((r, i) => {
    if (!rowErrors[i] && previous != null && r.dueDate <= previous) rowErrors[i] = 'RECOUVREMENT.PLAN.ERRORS.NOT_INCREASING';
    if (isIsoDate(r.dueDate)) previous = previous == null || r.dueDate > previous ? r.dueDate : previous;
  });
  const totalMinor = rows.reduce((s, r) => {
    const a = parseAmount(r.amount);
    return a != null && a > 0 ? s + toMinor(a, AMOUNT_DECIMALS) : s;
  }, 0);
  const total = totalMinor / 10 ** AMOUNT_DECIMALS;
  const known = due != null && Number.isFinite(due);
  const balanced = known && sameAmountInCurrency(total, due as number, currency);
  const difference = known ? roundToCurrency((due as number) - total, currency) : null;
  const base = { rowErrors, total, difference, balanced };

  if (!rows.length) return { ...base, errorKey: 'RECOUVREMENT.PLAN.ERRORS.NO_INSTALMENT', index: null, instalments: null };
  if (rows.length > MAX_INSTALMENTS) return { ...base, errorKey: 'RECOUVREMENT.PLAN.ERRORS.TOO_MANY', index: null, instalments: null };
  const bad = rowErrors.findIndex(e => e != null);
  if (bad >= 0) return { ...base, errorKey: rowErrors[bad], index: bad, instalments: null };
  if (!known) return { ...base, errorKey: 'RECOUVREMENT.PLAN.ERRORS.DUE_UNKNOWN', index: null, instalments: null };
  if (!balanced) return { ...base, errorKey: 'RECOUVREMENT.PLAN.ERRORS.TOTAL_MISMATCH', index: null, instalments: null };
  return {
    ...base, errorKey: null, index: null,
    instalments: rows.map(r => ({ dueDate: r.dueDate, amount: parseAmount(r.amount) as number })),
  };
}

/** Champ d'une ligne que désigne son erreur : le montant, ou la date (requise, passée, non croissante). */
export function instalmentErrorField(key: string | null | undefined): keyof InstalmentDraft | null {
  if (!key) return null;
  return key.includes('AMOUNT') ? 'amount' : 'dueDate';
}

/**
 * Ligne ajoutée par « Ajouter une échéance » : un mois après la dernière date saisie (ou après
 * aujourd'hui), pour le montant qui reste à répartir (jamais négatif).
 */
export function nextInstalment(rows: readonly InstalmentDraft[], due: number | null | undefined,
                               currency: string | null | undefined, today: string): InstalmentDraft {
  const dates = rows.map(r => r.dueDate).filter(isIsoDate).sort();
  const last = dates.length ? dates[dates.length - 1] : today;
  const check = checkPlanDraft(rows, due, currency, today);
  const rest = check.difference != null && check.difference > 0 ? check.difference : null;
  return { dueDate: addMonthsIso(last, 1), amount: rest };
}

/**
 * Répartition égale du reste dû en `count` échéances mensuelles à partir de `firstDate`, à
 * l'arrondi de la devise ; le reste d'arrondi va sur la dernière échéance.
 */
export function splitEvenly(due: number, count: number, currency: string | null | undefined,
                            firstDate: string): InstalmentDraft[] {
  const n = Math.min(MAX_INSTALMENTS, Math.max(1, Math.floor(count)));
  const d = currencyFractionDigits((currency ?? '').toUpperCase());
  const minor = toMinor(due, d);
  const share = Math.floor(minor / n);
  return Array.from({ length: n }, (_, i) => ({
    dueDate: addMonthsIso(firstDate, i),
    amount: (i === n - 1 ? minor - share * (n - 1) : share) / 10 ** d,
  }));
}

/** Motif d'annulation : obligatoire, 2000 caractères au plus. */
export function cancelReasonError(raw: string | null | undefined): string | null {
  const len = (raw ?? '').trim().length;
  if (!len) return 'RECOUVREMENT.PLAN.ERRORS.REASON_REQUIRED';
  if (len > TEXT_MAX) return 'RECOUVREMENT.CASE.ERRORS.TEXT_MAX';
  return null;
}

/** Note facultative du plan : 2000 caractères au plus. */
export function planNotesError(raw: string | null | undefined): string | null {
  return (raw ?? '').trim().length > TEXT_MAX ? 'RECOUVREMENT.CASE.ERRORS.TEXT_MAX' : null;
}

// ── Statuts ──────────────────────────────────────────────────────────────────

export interface ChipView { key: string; chip: string; icon: string; }

/** Pastille d'un plan — classes littérales et complètes (CSS du remote). */
export function planStatusView(status: string | null | undefined): ChipView {
  switch ((status ?? '').toUpperCase()) {
    case 'ACTIVE':    return { key: 'RECOUVREMENT.PLAN.STATUS.ACTIVE',    chip: 'bg-teal/10 text-teal',       icon: 'event_repeat' };
    case 'COMPLETED': return { key: 'RECOUVREMENT.PLAN.STATUS.COMPLETED', chip: 'bg-success/10 text-success', icon: 'task_alt' };
    case 'BROKEN':    return { key: 'RECOUVREMENT.PLAN.STATUS.BROKEN',    chip: 'bg-danger/10 text-danger',   icon: 'event_busy' };
    case 'CANCELLED': return { key: 'RECOUVREMENT.PLAN.STATUS.CANCELLED', chip: 'bg-surface-container text-on-surface-variant', icon: 'block' };
    default:          return { key: '', chip: 'bg-surface-container text-on-surface-variant', icon: 'help' };
  }
}

/** Pastille d'une échéance : payée, manquée, partiellement payée (PLANNED avec une part affectée), prévue. */
export function instalmentStatusView(i: Pick<PaymentPlanInstalmentDto, 'status' | 'paidAmount' | 'amount'>): ChipView {
  switch ((i.status ?? '').toUpperCase()) {
    case 'PAID':   return { key: 'RECOUVREMENT.PLAN.INSTALMENT.PAID',   chip: 'bg-success/10 text-success', icon: 'check_circle' };
    case 'MISSED': return { key: 'RECOUVREMENT.PLAN.INSTALMENT.MISSED', chip: 'bg-danger/10 text-danger',   icon: 'event_busy' };
  }
  if ((i.paidAmount ?? 0) > 0 && (i.paidAmount ?? 0) < i.amount) {
    return { key: 'RECOUVREMENT.PLAN.INSTALMENT.PARTIAL', chip: 'bg-warning/10 text-warning', icon: 'timelapse' };
  }
  return { key: 'RECOUVREMENT.PLAN.INSTALMENT.PLANNED', chip: 'bg-surface-container text-on-surface-variant', icon: 'schedule' };
}

/** Le plan ACTIVE de la facture (au plus un), `null` sinon. */
export function activePlan<T extends Pick<PaymentPlanDto, 'status'>>(plans: readonly T[] | null | undefined): T | null {
  return (plans ?? []).find(p => (p.status ?? '').toUpperCase() === 'ACTIVE') ?? null;
}

/** La relance de la facture est suspendue par un plan : il y a un plan ACTIVE. */
export function dunningSuspendedByPlan(plans: readonly Pick<PaymentPlanDto, 'status'>[] | null | undefined): boolean {
  return activePlan(plans) != null;
}

/** Prochaine échéance à honorer : la première (par rang) ni payée ; `null` s'il n'y en a plus. */
export function nextDueInstalment<T extends Pick<PaymentPlanInstalmentDto, 'seq' | 'status'>>(instalments: readonly T[]): T | null {
  return [...instalments].sort((a, b) => a.seq - b.seq).find(i => (i.status ?? '').toUpperCase() !== 'PAID') ?? null;
}

/** Échéances payées / total. */
export function paidCount(instalments: readonly Pick<PaymentPlanInstalmentDto, 'status'>[]): number {
  return instalments.filter(i => (i.status ?? '').toUpperCase() === 'PAID').length;
}

// ── Gestes permis (le serveur revérifie) ─────────────────────────────────────

export interface PlanActions {
  /** « Créer un plan » : permission, créance OPEN / PARTIALLY_PAID avec un reste dû, aucun plan actif. */
  canCreate: boolean;
  /** « Annuler le plan » : permission et un plan actif. */
  canCancel: boolean;
}

export function planActions(input: {
  plans: readonly Pick<PaymentPlanDto, 'status'>[];
  receivableStatus: string | null | undefined;
  amountDue: number | null | undefined;
  has: (code: string) => boolean;
}): PlanActions {
  const manage = input.has(MANAGE_PLAN_PERMISSION);
  const active = activePlan(input.plans) != null;
  return {
    canCreate: manage && !active && PLANNABLE_STATUSES.has(input.receivableStatus ?? '') && (input.amountDue ?? 0) > 0,
    canCancel: manage && active,
  };
}

// ── Liste des plans d'entité ─────────────────────────────────────────────────

/**
 * Entité montrée par la liste des plans — même source et même règle que les indicateurs, les
 * provisions et l'import : on ne choisit QUE parmi les entités proposées (`optionIds` =
 * `scopedEntities`, les entités ARX du périmètre de l'utilisateur) ; la première des préférences qui
 * en fait partie (choix courant, entité des drapeaux, entité de l'utilisateur), sinon la première
 * proposée ; `null` quand aucune ne l'est. Un id hors de la liste (pays coché non proposé, choix fait
 * avant que le périmètre soit connu) n'est jamais interrogé : pas d'appel voué au 403.
 */
export function planListEntity(optionIds: readonly number[],
                               preferences: readonly (number | null | undefined)[]): number | null {
  for (const p of preferences) if (p != null && p > 0 && optionIds.includes(p)) return p;
  return optionIds[0] ?? null;
}

/** Réponse d'UN appel `GET /recouvrement/payment-plans?paysId=` : les plans de l'entité, ou son erreur. */
export type PlanListResult<T> =
  | { paysId: number; plans: readonly T[] | null }
  | { paysId: number; error: unknown };

export interface PlanListOutcome<T> {
  /** Plans des entités lues, fusionnés (sans doublon, le plus récent d'abord). */
  plans:     T[];
  /** Entités refusées (403 : hors du périmètre du jeton) — ignorées, sans message d'erreur. */
  forbidden: number[];
  /** Les autres erreurs (5xx, réseau, 404…), à montrer. */
  errors:    unknown[];
}

/** Statut HTTP d'une erreur (`HttpErrorResponse.status`), `null` sans statut. */
function httpStatus(err: unknown): number | null {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : null;
}

/**
 * Issue d'un chargement, entité par entité : un 403 est ignoré (l'entité n'apporte aucun plan, la
 * liste ne tombe pas en erreur, rien n'est journalisé) ; toute autre erreur est remontée.
 */
export function planListOutcome<T extends Pick<PaymentPlanDto, 'id' | 'createdAt'>>(
  results: readonly PlanListResult<T>[]): PlanListOutcome<T> {
  const lists: (readonly T[])[] = [];
  const forbidden: number[] = [];
  const errors: unknown[] = [];
  for (const r of results) {
    if (!('error' in r)) lists.push(r.plans ?? []);
    else if (httpStatus(r.error) === 403) forbidden.push(r.paysId);
    else errors.push(r.error);
  }
  return { plans: mergePlans(lists), forbidden, errors };
}

/** Plusieurs listes fusionnées : sans doublon, le plus récent d'abord. */
export function mergePlans<T extends Pick<PaymentPlanDto, 'id' | 'createdAt'>>(lists: readonly (readonly T[])[]): T[] {
  const byId = new Map<number, T>();
  for (const list of lists) for (const p of list) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id - a.id);
}

/** Nombre de plans par statut (puces de filtre). */
export function planStatusCounts(plans: readonly Pick<PaymentPlanDto, 'status'>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of plans) {
    const s = (p.status ?? '').toUpperCase();
    out[s] = (out[s] ?? 0) + 1;
  }
  return out;
}
