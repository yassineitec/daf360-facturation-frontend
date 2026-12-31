import type { BankAccountDto } from '../bank-accounts/bank-account.model';
import { normalizeStrategy } from '../bank-accounts/bank-account.logic';
import type { CreateManualTransactionRequest } from '../payment.model';

/**
 * Règles pures de la saisie manuelle d'une opération bancaire (F.06 phase 3, WP3.2 / WP3.5 — lot P3-F1b),
 * alignées sur `CreateManualTransactionRequest` et `BankReconciliationService.createManualTransaction` :
 * compte facultatif (actif, de l'entité de la saisie ; sa devise s'impose), référence de la pièce
 * justificative OBLIGATOIRE sur un compte MANUAL_ONLY (ex. Égypte — 422 RG_BANK_MANUAL_SOURCE_DOCUMENT
 * sinon), jamais le préfixe réservé aux fichiers déposés (`stored:`), longueurs des colonnes. Le serveur
 * reste juge ; son message s'affiche s'il refuse. Aucune proposition automatique sur un compte MANUAL_ONLY :
 * un Finance Officer choisit la facture et confirme (quatre yeux annoncés côté serveur).
 */

/** Longueurs maximales (`@Size` de la requête). */
export const MANUAL_TX_LIMITS = {
  reference:         255,
  description:       500,
  sourceDocumentRef: 255,
  mt103Reference:    100,
  counterpartyName:  140,
} as const;

/** Décimales d'un montant (`bank_transactions.amount` DECIMAL(18,3)). */
export const AMOUNT_DECIMALS = 3;

/** Préfixe des pièces DÉPOSÉES par l'application (`ReceiptDocument.STORED_PREFIX`) : refusé en référence libre. */
export const STORED_DOCUMENT_PREFIX = 'stored:';

export interface ManualTxForm {
  transactionDate:   string;
  amount:            number | string | null;
  /** Devise choisie quand aucun compte n'est choisi (celle du compte sinon). */
  currency:          string;
  reference:         string;
  description:       string;
  bankAccountId:     number | null;
  sourceDocumentRef: string;
  mt103Reference:    string;
  counterpartyName:  string;
}

export type ManualTxField = keyof ManualTxForm;

/** Formulaire vierge ; `presetAccountId` = compte déjà choisi à l'import (MANUAL_ONLY → saisie manuelle). */
export function emptyManualTxForm(presetAccountId: number | null = null, currency = ''): ManualTxForm {
  return {
    transactionDate: '', amount: null, currency, reference: '', description: '', bankAccountId: presetAccountId,
    sourceDocumentRef: '', mt103Reference: '', counterpartyName: '',
  };
}

/**
 * Comptes proposés : actifs, de l'entité de la saisie (`entityId` null = celle que le serveur résout),
 * les comptes MANUAL_ONLY d'abord (la saisie manuelle est leur seul canal), puis par libellé.
 */
export function manualEntryAccountChoices(accounts: readonly BankAccountDto[] | null | undefined,
                                          entityId: number | null | undefined): BankAccountDto[] {
  const rank = (a: BankAccountDto) => (normalizeStrategy(a.strategy) === 'MANUAL_ONLY' ? 0 : 1);
  return (accounts ?? [])
    .filter(a => a && a.active && (entityId == null || a.paysId === entityId))
    .sort((a, b) => rank(a) - rank(b)
      || a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.id - b.id);
}

/** Compte présélectionné : celui demandé s'il fait partie des comptes proposés ; jamais un compte présumé. */
export function presetAccount(presetId: number | null | undefined, choices: readonly BankAccountDto[]): number | null {
  return presetId != null && choices.some(a => a.id === presetId) ? presetId : null;
}

export interface ManualEntryRules {
  strategy:               string | null;
  /** MANUAL_ONLY : pas de proposition automatique, pièce justificative obligatoire. */
  manualOnly:             boolean;
  sourceDocumentRequired: boolean;
  /** Compte SWIFT : la référence MT103 de l'avis sert au rapprochement exact. */
  showMt103:              boolean;
  /** Un compte est choisi : sa devise s'impose (une autre est refusée par le serveur). */
  currencyLocked:         boolean;
  currency:               string | null;
}

const isoCurrency = (code: string | null | undefined): string | null => {
  const c = (code ?? '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : null;
};

/** Ce que le compte choisi change à la saisie. */
export function manualEntryRules(account: Pick<BankAccountDto, 'strategy' | 'currency'> | null | undefined): ManualEntryRules {
  const strategy = account ? normalizeStrategy(account.strategy) : null;
  const manualOnly = strategy === 'MANUAL_ONLY';
  return {
    strategy,
    manualOnly,
    sourceDocumentRequired: manualOnly,
    showMt103: strategy === 'SWIFT_AUTO_MATCH',
    currencyLocked: !!account,
    currency: account ? isoCurrency(account.currency) : null,
  };
}

/** Montant saisi : nombre > 0, 3 décimales au plus ; `null` sinon. */
export function parseManualAmount(v: unknown): number | null {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  const text = typeof v === 'number' ? String(v) : String(v).trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return null;
  return text.includes('.') && text.split('.')[1].length > AMOUNT_DECIMALS ? null : n;
}

/** Date civile « AAAA-MM-JJ » existante. */
export function isIsoDate(v: string | null | undefined): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((v ?? '').trim());
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export interface ManualTxCheck {
  /** Clé i18n de la première erreur, `null` si la saisie peut partir. */
  errorKey:    string | null;
  errorParams: Record<string, unknown>;
  field:       ManualTxField | null;
  /** La requête, seulement quand tout est valable. */
  request:     CreateManualTransactionRequest | null;
}

const ERR = 'PAYMENTS.MANUAL_TX.ERRORS';
const KO = (key: string, field: ManualTxField, errorParams: Record<string, unknown> = {}): ManualTxCheck =>
  ({ errorKey: `${ERR}.${key}`, errorParams, field, request: null });
const clean = (s: string | null | undefined): string => (s ?? '').trim();

/**
 * La saisie peut-elle partir ? Dans l'ordre du formulaire ; `account` = le compte choisi (`null` = opération
 * non rattachée). Les champs vides ne partent pas ; la devise est celle du compte quand il y en a un ; la
 * référence MT103 ne part que pour un compte SWIFT.
 */
export function checkManualTransaction(form: ManualTxForm,
                                       account: Pick<BankAccountDto, 'id' | 'strategy' | 'currency'> | null | undefined): ManualTxCheck {
  const rules = manualEntryRules(account);
  if (!isIsoDate(form.transactionDate)) return KO('DATE_REQUIRED', 'transactionDate');

  const amount = parseManualAmount(form.amount);
  if (amount == null) {
    const n = Number(String(form.amount ?? '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? KO('AMOUNT_DECIMALS', 'amount', { max: AMOUNT_DECIMALS }) : KO('AMOUNT', 'amount');
  }

  let currency: string | undefined;
  if (account) {
    currency = rules.currency ?? undefined;
  } else if (clean(form.currency)) {
    const c = isoCurrency(form.currency);
    if (!c) return KO('CURRENCY', 'currency');
    currency = c;
  }

  const reference = clean(form.reference);
  if (reference.length > MANUAL_TX_LIMITS.reference) return KO('TOO_LONG', 'reference', { max: MANUAL_TX_LIMITS.reference });
  const description = clean(form.description);
  if (description.length > MANUAL_TX_LIMITS.description) return KO('TOO_LONG', 'description', { max: MANUAL_TX_LIMITS.description });

  const payer = clean(form.counterpartyName);
  if (payer.length > MANUAL_TX_LIMITS.counterpartyName) return KO('TOO_LONG', 'counterpartyName', { max: MANUAL_TX_LIMITS.counterpartyName });

  const mt103 = rules.showMt103 ? clean(form.mt103Reference) : '';
  if (mt103.length > MANUAL_TX_LIMITS.mt103Reference) return KO('TOO_LONG', 'mt103Reference', { max: MANUAL_TX_LIMITS.mt103Reference });

  const sourceDocumentRef = clean(form.sourceDocumentRef);
  if (!sourceDocumentRef && rules.sourceDocumentRequired) return KO('SOURCE_DOCUMENT_REQUIRED', 'sourceDocumentRef');
  if (sourceDocumentRef.length > MANUAL_TX_LIMITS.sourceDocumentRef) {
    return KO('TOO_LONG', 'sourceDocumentRef', { max: MANUAL_TX_LIMITS.sourceDocumentRef });
  }
  if (sourceDocumentRef.toLowerCase().startsWith(STORED_DOCUMENT_PREFIX)) return KO('SOURCE_DOCUMENT_RESERVED', 'sourceDocumentRef');

  const request: CreateManualTransactionRequest = { transactionDate: form.transactionDate.trim(), amount };
  if (currency) request.currency = currency;
  if (reference) request.reference = reference;
  if (description) request.description = description;
  if (account) request.bankAccountId = account.id;
  if (sourceDocumentRef) request.sourceDocumentRef = sourceDocumentRef;
  if (mt103) request.mt103Reference = mt103;
  if (payer) request.counterpartyName = payer;
  return { errorKey: null, errorParams: {}, field: null, request };
}
