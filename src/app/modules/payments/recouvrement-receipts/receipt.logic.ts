import type {
  ReceiptChannel, ReceiptChannelDetails, ReceiptFields, ReceiptValidationStatus,
} from './receipt.model';
import { RECEIPT_CHANNELS } from './receipt.model';

/**
 * Règles d'écran des encaissements manuels (F.06 WP1F.3). Pures, testées seules.
 */

// ── Canal ↔ mode de paiement (même table que `ReceiptChannel` côté serveur) ──────

/** Canal déduit d'un mode `PAYMENT_METHOD` : VIREMENT → DOMESTIC_WIRE, CHEQUE → CHEQUE, reste → OTHER. */
export function channelFromMethod(method: string | null | undefined): ReceiptChannel {
  switch ((method ?? '').trim().toUpperCase()) {
    case 'VIREMENT': return 'DOMESTIC_WIRE';
    case 'CHEQUE':   return 'CHEQUE';
    default:         return 'OTHER';
  }
}

/** Mode `PAYMENT_METHOD` d'un canal : virements → VIREMENT, chèque → CHEQUE, autre → AUTRE. */
export function methodFromChannel(channel: ReceiptChannel): string {
  switch (channel) {
    case 'SWIFT_INTL':
    case 'DOMESTIC_WIRE': return 'VIREMENT';
    case 'CHEQUE':        return 'CHEQUE';
    default:              return 'AUTRE';
  }
}

/** Le canal et le mode racontent la même chose (un virement SWIFT reste un VIREMENT). */
export function channelMatchesMethod(channel: ReceiptChannel, method: string | null | undefined): boolean {
  const derived = channelFromMethod(method);
  if (channel === 'SWIFT_INTL') return derived === 'DOMESTIC_WIRE';
  return derived === channel;
}

/** Canal valide (liste fermée) ou null. */
export function asChannel(value: string | null | undefined): ReceiptChannel | null {
  const v = (value ?? '').trim().toUpperCase();
  return (RECEIPT_CHANNELS as readonly string[]).includes(v) ? (v as ReceiptChannel) : null;
}

/**
 * Nouveau mode choisi : le canal suit s'il ne correspond plus (le SWIFT déjà choisi reste
 * SWIFT quand on choisit VIREMENT).
 */
export function channelAfterMethodChange(current: ReceiptChannel | null, method: string | null | undefined): ReceiptChannel {
  if (current && channelMatchesMethod(current, method)) return current;
  return channelFromMethod(method);
}

/**
 * Nouveau canal choisi : le mode suit s'il ne correspond plus — seulement vers un code proposé
 * par la liste de l'entité (sinon le mode reste tel quel, le serveur garde les deux colonnes).
 */
export function methodAfterChannelChange(
  channel: ReceiptChannel, currentMethod: string | null | undefined, availableCodes: readonly string[],
): string {
  const current = currentMethod ?? '';
  if (current && channelMatchesMethod(channel, current)) return current;
  const wanted = methodFromChannel(channel);
  return availableCodes.includes(wanted) ? wanted : current;
}

/** Les détails à envoyer : seulement ceux du canal choisi, texte rogné, vide → null. */
export function channelDetails(channel: ReceiptChannel | null, raw: {
  mt103Reference?: string | null; wireDetails?: string | null; chequeNumber?: string | null;
  chequeBank?: string | null; chequeDate?: string | null; sourceDocumentRef?: string | null;
}): ReceiptChannelDetails {
  const clean = (s: string | null | undefined) => (s ?? '').trim() || null;
  return {
    channel,
    mt103Reference: channel === 'SWIFT_INTL' ? clean(raw.mt103Reference) : null,
    wireDetails:    channel === 'DOMESTIC_WIRE' ? clean(raw.wireDetails) : null,
    chequeNumber:   channel === 'CHEQUE' ? clean(raw.chequeNumber) : null,
    chequeBank:     channel === 'CHEQUE' ? clean(raw.chequeBank) : null,
    chequeDate:     channel === 'CHEQUE' ? clean(raw.chequeDate) : null,
    sourceDocumentRef: clean(raw.sourceDocumentRef),
  };
}

/** Le détail lisible du canal d'un encaissement (référence MT103, chèque n° / banque…). */
export function channelDetailParts(p: ReceiptFields): string[] {
  switch (asChannel(p.channel ?? null)) {
    case 'SWIFT_INTL':    return [p.mt103Reference].filter((s): s is string => !!s?.trim());
    case 'DOMESTIC_WIRE': return [p.wireDetails].filter((s): s is string => !!s?.trim());
    case 'CHEQUE':        return [p.chequeNumber, p.chequeBank, p.chequeDate].filter((s): s is string => !!s?.trim());
    default:              return [];
  }
}

export function channelLabelKey(channel: string | null | undefined): string | null {
  const c = asChannel(channel);
  return c ? `RECOUVREMENT.RECEIPTS.CHANNEL.${c}` : null;
}

// ── Statut de validation et totaux ──────────────────────────────────────────

/** Compté dans l'encaissé : VALIDATED ou ligne sans statut (antérieure à WP1.6). */
export function isCountedPayment(p: Pick<ReceiptFields, 'validationStatus'>): boolean {
  const s = p.validationStatus;
  return s == null || s === '' || s === 'VALIDATED';
}

/** Les encaissements qui comptent (ni en attente, ni rejetés). */
export function countedPayments<T extends Pick<ReceiptFields, 'validationStatus'>>(list: readonly T[]): T[] {
  return list.filter(isCountedPayment);
}

/** Somme des encaissements comptés (montant local brut). */
export function sumCountedPayments<T extends Pick<ReceiptFields, 'validationStatus'> & { amountLocal: number | null }>(
  list: readonly T[],
): number {
  return countedPayments(list).reduce((s, p) => s + (p.amountLocal ?? 0), 0);
}

export interface ReceiptStatusBadge {
  status: ReceiptValidationStatus;
  labelKey: string;
  /** Classes de pastille littérales (même palette que la boîte d'approbation). */
  chip: string;
  icon: string;
}

/** Pastille d'un encaissement non compté ; null pour un encaissement validé (rien à signaler). */
export function receiptStatusBadge(status: string | null | undefined): ReceiptStatusBadge | null {
  if (status === 'PENDING_VALIDATION') {
    return { status, labelKey: 'RECOUVREMENT.RECEIPTS.STATUS.PENDING_VALIDATION',
             chip: 'bg-warning/10 text-warning', icon: 'hourglass_top' };
  }
  if (status === 'REJECTED') {
    return { status, labelKey: 'RECOUVREMENT.RECEIPTS.STATUS.REJECTED',
             chip: 'bg-danger/10 text-danger', icon: 'block' };
  }
  return null;
}

// ── File de validation ──────────────────────────────────────────────────────

/** Quatre yeux : on ne valide pas sa propre saisie (le serveur refuse aussi). */
export function isOwnReceipt(receipt: { recordedBy: number | null }, me: number | null | undefined): boolean {
  return me != null && receipt.recordedBy != null && Number(receipt.recordedBy) === Number(me);
}

export function canValidateReceipt(
  receipt: { recordedBy: number | null; validationStatus: string | null }, me: number | null | undefined,
): boolean {
  return receipt.validationStatus === 'PENDING_VALIDATION' && !isOwnReceipt(receipt, me);
}

/**
 * Auteur affiché dans la file : « vous » pour sa propre saisie, sinon le nom résolu par le serveur
 * (`recordedByName`), sinon `#id` (backend plus ancien), sinon « — ».
 */
export function receiptRecorderLabel(
  receipt: { recordedBy: number | null; recordedByName?: string | null }, me: number | null | undefined, youLabel: string,
): string {
  if (isOwnReceipt(receipt, me)) return youLabel;
  const name = receipt.recordedByName?.trim();
  if (name) return name;
  return receipt.recordedBy != null ? `#${receipt.recordedBy}` : '—';
}

/** Note de refus : obligatoire, 500 caractères au plus. Renvoie une clé i18n ou null. */
export function receiptRejectNoteError(raw: string | null | undefined, max = 500): string | null {
  const note = (raw ?? '').trim();
  if (!note) return 'RECOUVREMENT.RECEIPTS.ERRORS.NOTE_REQUIRED';
  if (note.length > max) return 'RECOUVREMENT.RECEIPTS.ERRORS.NOTE_MAX';
  return null;
}

// ── Après enregistrement ────────────────────────────────────────────────────

/**
 * Repli : l'encaissement qui vient d'être créé, retrouvé dans la liste relue de la facture quand
 * la réponse de `POST /invoices/{id}/payment` ne porte pas `recordedPaymentId` (backend ancien). Le plus récent (id le plus
 * grand) parmi ceux absents avant la saisie, avec le même montant et la même date.
 */
export function findCreatedPayment<T extends { id: number; amountLocal: number | null; paymentDate: string | null }>(
  after: readonly T[], beforeIds: ReadonlySet<number>, amount: number, date: string,
): T | null {
  const same = (p: T) => Math.abs((p.amountLocal ?? 0) - amount) < 0.0005 && (p.paymentDate ?? '').slice(0, 10) === date;
  const fresh = after.filter(p => !beforeIds.has(p.id) && same(p));
  if (!fresh.length) return null;
  return fresh.reduce((a, b) => (b.id > a.id ? b : a));
}

/** L'encaissement minimal dont le récapitulatif a besoin (id pour la pièce, statut). */
export interface SavedPaymentRef {
  id: number;
  validationStatus: ReceiptValidationStatus | string | null;
}

/**
 * L'encaissement créé tel que le renvoie `POST /invoices/{id}/payment` (`recordedPaymentId` +
 * `recordedPaymentValidationStatus`, backend ≥ round 2). null quand la réponse ne les porte pas
 * (backend plus ancien, réponse vide) : l'écran retombe alors sur `findCreatedPayment`.
 */
export function savedPaymentFromRecordResponse(
  resp: { recordedPaymentId?: number | null; recordedPaymentValidationStatus?: string | null } | null | undefined,
): SavedPaymentRef | null {
  const id = resp?.recordedPaymentId;
  if (id == null || !Number.isFinite(Number(id))) return null;
  return { id: Number(id), validationStatus: resp?.recordedPaymentValidationStatus ?? null };
}
