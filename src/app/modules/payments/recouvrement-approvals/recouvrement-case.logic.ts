import type { BadgeVariant } from '@khalilrebhiitec/daf360';
import type {
  ContentiousRequestDto, ContentiousSide, DisputeCaseDto, ReceivableStatus, WriteOffRequestDto,
} from './recouvrement-case.model';

/**
 * Règles pures du dossier de recouvrement (F.06 WP1F.2 / WP1F.4), séparées des composants pour
 * être testées sans DOM. Les bornes reprennent celles du serveur (ApprovalSupport,
 * DisputeCaseService, WriteOffRequestService) : le front prévient, le serveur tranche.
 */

/** Justification d'une demande de contentieux / perte : au moins 20 caractères utiles. */
export const RATIONALE_MIN = 20;
/** Plafond des textes libres côté serveur (justification, note). */
export const TEXT_MAX = 2000;
/** Plafond du motif de litige (`DisputeRequest.reason`). */
export const DISPUTE_REASON_MAX = 1000;

// ── Validation ───────────────────────────────────────────────────────────────

/** Clé i18n de l'erreur de justification, `null` si elle est valable. */
export function rationaleError(raw: string | null | undefined): string | null {
  const len = (raw ?? '').trim().length;
  if (len < RATIONALE_MIN) return 'RECOUVREMENT.CASE.ERRORS.RATIONALE_MIN';
  if (len > TEXT_MAX) return 'RECOUVREMENT.CASE.ERRORS.TEXT_MAX';
  return null;
}

/**
 * Clé i18n de l'erreur de montant (litige ou perte), `null` s'il est valable :
 * strictement positif, au plus `max` (quand il est connu), trois décimales au plus.
 */
export function amountError(amount: number | null | undefined, max: number | null | undefined): string | null {
  if (amount == null || !Number.isFinite(amount)) return 'RECOUVREMENT.CASE.ERRORS.AMOUNT_REQUIRED';
  if (amount <= 0) return 'RECOUVREMENT.CASE.ERRORS.AMOUNT_POSITIVE';
  if (max != null && amount > round3(max) + 1e-9) return 'RECOUVREMENT.CASE.ERRORS.AMOUNT_MAX';
  if (Math.abs(amount * 1000 - Math.round(amount * 1000)) > 1e-6) return 'RECOUVREMENT.CASE.ERRORS.AMOUNT_DECIMALS';
  return null;
}

/** Motif de litige : obligatoire, 1000 caractères au plus. */
export function disputeReasonError(raw: string | null | undefined): string | null {
  const len = (raw ?? '').trim().length;
  if (len === 0) return 'RECOUVREMENT.CASE.ERRORS.REASON_REQUIRED';
  if (len > DISPUTE_REASON_MAX) return 'RECOUVREMENT.CASE.ERRORS.REASON_MAX';
  return null;
}

/** Refus : note obligatoire (serveur : `requiredNote`). */
export function rejectNoteError(raw: string | null | undefined): string | null {
  const len = (raw ?? '').trim().length;
  if (len === 0) return 'RECOUVREMENT.APPROVALS.ERRORS.NOTE_REQUIRED';
  if (len > TEXT_MAX) return 'RECOUVREMENT.CASE.ERRORS.TEXT_MAX';
  return null;
}

/** Saisie d'un montant (« 1 234,56 », « 1234.56 ») → nombre, `null` si illisible. */
export function parseAmount(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = raw.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (!cleaned || !/^-?\d*\.?\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// ── Reste dû ─────────────────────────────────────────────────────────────────

/**
 * Reste dû comme le calcule le serveur (`DisputeCaseService.remainingDue`) : net à payer (à
 * défaut TTC) − encaissements − pertes approuvées, jamais négatif.
 */
export function remainingDue(
  netAPayer: number | null | undefined, ttc: number | null | undefined,
  collected: number, writeOffs: readonly Pick<WriteOffRequestDto, 'status' | 'amount'>[],
): number {
  const base = netAPayer != null && netAPayer > 0 ? netAPayer : (ttc ?? 0);
  const writtenOff = writeOffs.filter(w => w.status === 'APPROVED').reduce((s, w) => s + (w.amount ?? 0), 0);
  return Math.max(0, round3(base - collected - writtenOff));
}

// ── Statut de créance (dérivé) ───────────────────────────────────────────────

/** Statuts de facture qui portent une créance, et leur statut de créance (ReceivableSyncService). */
const RECEIVABLE_BY_INVOICE_STATUT: Record<string, ReceivableStatus> = {
  EMITTED:        'OPEN',
  SENT:           'OPEN',
  PARTIALLY_PAID: 'PARTIALLY_PAID',
  DISPUTED:       'DISPUTED',
  PAID:           'PAID',
};

/**
 * Statut de créance de la facture. Aucun endpoint n'expose la créance par facture : il se déduit
 * donc du statut de la facture et des approbations (les deux statuts « collants » CONTENTIOUS et
 * WRITTEN_OFF ne sont posés que par elles). `null` = pas de créance (brouillon, annulée, avoir).
 *
 * Ordre : perte totale approuvée → WRITTEN_OFF ; facture soldée → PAID ; contentieux approuvé →
 * CONTENTIOUS ; sinon le statut suivi de la facture.
 */
export function deriveReceivableStatus(
  invoiceStatut: string | null | undefined,
  contentious: readonly Pick<ContentiousRequestDto, 'status'>[],
  writeOffs: readonly Pick<WriteOffRequestDto, 'status' | 'partial'>[],
): ReceivableStatus | null {
  const base = RECEIVABLE_BY_INVOICE_STATUT[invoiceStatut ?? ''] ?? null;
  if (writeOffs.some(w => w.status === 'APPROVED' && !w.partial)) return 'WRITTEN_OFF';
  if (!base) return null;
  if (base === 'PAID') return 'PAID';
  if (contentious.some(c => c.status === 'APPROVED')) return 'CONTENTIOUS';
  return base;
}

/** Pastille d'un statut de créance — même palette que les pastilles de statut de facture. */
export const RECEIVABLE_BADGE: Record<ReceivableStatus, { variant: BadgeVariant; icon: string }> = {
  OPEN:           { variant: 'teal',      icon: 'radio_button_unchecked' },
  PARTIALLY_PAID: { variant: 'warning',   icon: 'timelapse' },
  PAID:           { variant: 'success',   icon: 'task_alt' },
  DISPUTED:       { variant: 'danger',    icon: 'report' },
  CONTENTIOUS:    { variant: 'secondary', icon: 'gavel' },
  WRITTEN_OFF:    { variant: 'neutral',   icon: 'money_off' },
};

export function receivableLabelKey(status: ReceivableStatus | string): string {
  return `RECOUVREMENT.RECEIVABLE.${status}`;
}

// ── Tranche d'ancienneté ─────────────────────────────────────────────────────

/** Tranche d'un retard, même règle que `AgingBuckets.forDaysLate` (≤ 0 → NOT_DUE). */
export function agingBucketFor(daysLate: number, bounds: readonly number[]): string {
  if (daysLate <= 0) return 'NOT_DUE';
  let lower = 1;
  for (const bound of bounds) {
    if (daysLate <= bound) return `${lower}-${bound}`;
    lower = bound + 1;
  }
  return `${lower}+`;
}

// ── Actions de la fiche ──────────────────────────────────────────────────────

const CONTENTIOUS_REQUESTABLE = new Set<ReceivableStatus>(['OPEN', 'PARTIALLY_PAID', 'DISPUTED']);
const WRITE_OFF_REQUESTABLE   = new Set<ReceivableStatus>(['OPEN', 'PARTIALLY_PAID', 'DISPUTED', 'CONTENTIOUS']);

/**
 * La demande de contentieux est proposée : créance ouverte / partiellement payée / en litige et
 * aucune demande PENDING. Statut inconnu (fiche facture inaccessible) : on laisse le serveur juger.
 */
export function canRequestContentious(
  status: ReceivableStatus | null | undefined, invoiceKnown: boolean,
  history: readonly Pick<ContentiousRequestDto, 'status'>[],
): boolean {
  if (history.some(r => r.status === 'PENDING')) return false;
  if (!invoiceKnown) return true;
  return !!status && CONTENTIOUS_REQUESTABLE.has(status);
}

export function canRequestWriteOff(
  status: ReceivableStatus | null | undefined, invoiceKnown: boolean,
  history: readonly Pick<WriteOffRequestDto, 'status'>[], due: number | null,
): boolean {
  if (history.some(r => r.status === 'PENDING')) return false;
  if (!invoiceKnown) return true;
  return !!status && WRITE_OFF_REQUESTABLE.has(status) && (due ?? 0) > 0;
}

/** Litige : la facture est envoyée ou partiellement payée (DISPUTABLE_STATUSES) et rien n'est ouvert. */
export function canOpenDispute(invoiceStatut: string | null | undefined, disputes: readonly Pick<DisputeCaseDto, 'status'>[]): boolean {
  return ['SENT', 'PARTIALLY_PAID'].includes(invoiceStatut ?? '') && !disputes.some(d => d.status === 'OPEN');
}

/** Le demandeur peut annuler sa propre demande tant qu'elle est PENDING. */
export function canCancel(request: { status: string; requestedBy: number | null }, me: number | null | undefined): boolean {
  return request.status === 'PENDING' && me != null && request.requestedBy === me;
}

// ── Boîte d'approbation ──────────────────────────────────────────────────────

/**
 * Boutons d'approbation d'un contentieux : un par côté que le serveur déclare actionnable ET dont
 * l'utilisateur tient la permission (le serveur revérifie). Ordre fixe RH puis CD.
 */
export function contentiousApproveSides(
  actionableSides: readonly string[] | null | undefined, hasPermission: (code: string) => boolean,
): ContentiousSide[] {
  const sides = new Set((actionableSides ?? []).map(s => s.toUpperCase()));
  const out: ContentiousSide[] = [];
  if (sides.has('RH') && hasPermission('FACT_APPROVE_CONTENTIOUS_RH')) out.push('RH');
  if (sides.has('CD') && hasPermission('FACT_APPROVE_CONTENTIOUS_CD')) out.push('CD');
  return out;
}

/** Refus d'un contentieux : l'une des deux permissions d'approbation, et un côté encore ouvert. */
export function canRejectContentious(
  actionableSides: readonly string[] | null | undefined, hasPermission: (code: string) => boolean,
): boolean {
  return (actionableSides ?? []).length > 0
    && (hasPermission('FACT_APPROVE_CONTENTIOUS_RH') || hasPermission('FACT_APPROVE_CONTENTIOUS_CD'));
}

/** Étapes d'approbation d'un contentieux pour l'affichage (« qui a approuvé quoi »). */
export interface ApprovalStep {
  key:    'REQUESTED' | 'RH' | 'CD' | 'REJECTED' | 'CANCELLED';
  state:  'done' | 'pending' | 'rejected' | 'cancelled';
  by:     string | null;
  at:     string | null;
  note:   string | null;
}

export function contentiousSteps(r: ContentiousRequestDto): ApprovalStep[] {
  const name = (n: string | null, id: number | null) => n ?? (id != null ? `#${id}` : null);
  const steps: ApprovalStep[] = [
    { key: 'REQUESTED', state: 'done', by: name(r.requestedByName, r.requestedBy), at: r.requestedAt, note: null },
    { key: 'RH', state: r.rhApprovedAt ? 'done' : 'pending',
      by: name(r.rhApprovedByName, r.rhApprovedBy), at: r.rhApprovedAt, note: r.rhNote },
    { key: 'CD', state: r.cdApprovedAt ? 'done' : 'pending',
      by: name(r.cdApprovedByName, r.cdApprovedBy), at: r.cdApprovedAt, note: r.cdNote },
  ];
  if (r.status === 'REJECTED') {
    steps.push({ key: 'REJECTED', state: 'rejected', by: name(r.rejectedByName, r.rejectedBy), at: r.rejectedAt, note: r.rejectedNote });
  }
  if (r.status === 'CANCELLED') {
    steps.push({ key: 'CANCELLED', state: 'cancelled', by: null, at: r.cancelledAt, note: null });
  }
  return steps;
}

/** Pastille d'un statut de demande. */
export const REQUEST_BADGE: Record<string, BadgeVariant> = {
  PENDING:   'warning',
  APPROVED:  'success',
  REJECTED:  'danger',
  CANCELLED: 'neutral',
};

/** Demandes décidées (non PENDING), les plus récentes d'abord, sans doublon d'id. */
export function decidedFirst<T extends { id: number; status: string; requestedAt: string | null }>(
  rows: readonly T[],
  decidedAt: (r: T) => string | null,
): T[] {
  const byId = new Map<number, T>();
  for (const r of rows) if (r.status !== 'PENDING') byId.set(r.id, r);
  return [...byId.values()].sort((a, b) =>
    (decidedAt(b) ?? b.requestedAt ?? '').localeCompare(decidedAt(a) ?? a.requestedAt ?? ''));
}

export function contentiousDecidedAt(r: ContentiousRequestDto): string | null {
  if (r.rejectedAt || r.cancelledAt) return r.rejectedAt ?? r.cancelledAt;
  const approvals = [r.rhApprovedAt, r.cdApprovedAt].filter((x): x is string => !!x).sort();
  return approvals.length ? approvals[approvals.length - 1] : null;
}

export function writeOffDecidedAt(r: WriteOffRequestDto): string | null {
  return r.decidedAt ?? r.cancelledAt ?? null;
}
