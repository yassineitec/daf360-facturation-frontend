import type {
  BankAccountDto, BankAccountRequest, BankIdentifierType,
} from '../../payments/bank-accounts/bank-account.model';
import { normalizeStrategy } from '../../payments/bank-accounts/bank-account.logic';
import type { EncryptionState } from '../../payments/bank-accounts/bank-account.logic';
import { parseDecimal } from '../recouvrement-settings/mcr-settings.logic';

/**
 * Règles pures du formulaire « compte bancaire » (Administration › Comptes bancaires, F.06 phase 3,
 * WP3.5), alignées sur `BankAccountService.validate` / `BankIdentifiers` côté serveur, qui reste juge
 * (clé mod-97 de l'IBAN, doublons, devise figée, clé de chiffrement) — son message s'affiche s'il refuse.
 *
 * L'identifiant n'est contrôlé ici que légèrement (caractères, longueur, forme d'un IBAN) : il ne
 * part qu'au moment de l'enregistrement, normalisé, et l'écran ne le garde pas.
 */

export const LABEL_MAX = 100;
export const BANK_NAME_MAX = 100;
export const TOLERANCE_MAX = 100;
export const TOLERANCE_DECIMALS = 4;
export const IDENTIFIER_MIN = 4;
export const IDENTIFIER_MAX = 64;
/** Les types d'identifiant, dans l'ordre du sélecteur (IBAN par défaut, comme le serveur). */
export const IDENTIFIER_TYPES: readonly BankIdentifierType[] = ['IBAN', 'RIB', 'OTHER'];
/** Devise du groupe : toujours proposée, même si la liste CURRENCY de l'entité ne se charge pas. */
export const GROUP_CURRENCY = 'EUR';

/** Le formulaire tel que saisi. */
export interface BankAccountForm {
  label:          string;
  bankName:       string;
  currency:       string;
  /** '' = pas encore choisie : la stratégie se choisit, elle n'est jamais présumée. */
  strategy:       string;
  /** Vide = tolérance par défaut de l'entité. */
  tolerance:      string | number | null;
  identifierType: string;
}

export type BankAccountField = keyof BankAccountForm | 'identifier';

/** Formulaire vierge d'une création ; devise proposée = celle de l'entité. */
export function emptyBankAccountForm(entityCurrency: string | null | undefined): BankAccountForm {
  return {
    label: '', bankName: '', currency: normalizeCurrency(entityCurrency) ?? '', strategy: '', tolerance: null,
    identifierType: 'IBAN',
  };
}

/** Formulaire pré-rempli avec un compte (l'identifiant n'y est jamais : l'API ne le rend que masqué). */
export function bankAccountFormOf(a: BankAccountDto): BankAccountForm {
  return {
    label: a.label ?? '', bankName: a.bankName ?? '', currency: normalizeCurrency(a.currency) ?? (a.currency ?? ''),
    strategy: normalizeStrategy(a.strategy) ?? '', tolerance: a.matchTolerancePct,
    identifierType: normalizeIdentifierType(a.identifierType) ?? 'IBAN',
  };
}

// ── Normalisations (mêmes que le serveur) ───────────────────────────────────

const SEPARATORS = /[\s\-.]/g;
const ALNUM = /^[A-Z0-9]+$/;
const IBAN_SHAPE = /^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/;
/** Dans un libellé : au moins 8 chiffres d'affilée, ou une forme d'IBAN (`BankIdentifiers.ACCOUNT_LIKE`). */
const ACCOUNT_LIKE = /[0-9]{8,}|[A-Z]{2}[0-9]{2}[A-Z0-9]{11,}/;

/** Identifiant sans espaces, tirets ni points, en majuscules ; '' si vide. */
export function normalizeIdentifier(raw: string | null | undefined): string {
  return (raw ?? '').replace(SEPARATORS, '').toUpperCase();
}

/** IBAN | RIB | OTHER (casse libre) ; `null` sinon. */
export function normalizeIdentifierType(code: string | null | undefined): BankIdentifierType | null {
  const c = (code ?? '').trim().toUpperCase();
  return (IDENTIFIER_TYPES as readonly string[]).includes(c) ? (c as BankIdentifierType) : null;
}

/** Code ISO à 3 lettres en majuscules ; `null` sinon. */
export function normalizeCurrency(code: string | null | undefined): string | null {
  const c = (code ?? '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : null;
}

/**
 * Un libellé ou nom de banque qui contient ce qui ressemble à un numéro de compte : refusé avant même
 * l'envoi, pour qu'un IBAN ne parte jamais dans un champ non chiffré (liste, audit, export).
 */
export function looksLikeAccountNumber(text: string | null | undefined): boolean {
  if (!text) return false;
  return ACCOUNT_LIKE.test(text.replace(SEPARATORS, '').toUpperCase());
}

/** Tolérance saisie : vide = défaut de l'entité (`null`) ; sinon un % de 0 à 100, 4 décimales au plus. */
export function parseTolerance(v: unknown): { ok: boolean; value: number | null } {
  if (v == null || (typeof v === 'string' && !v.trim())) return { ok: true, value: null };
  const n = parseDecimal(v);
  if (n == null || n < 0 || n > TOLERANCE_MAX) return { ok: false, value: null };
  const text = typeof v === 'number' ? String(v) : String(v).trim().replace(/\s/g, '').replace(',', '.');
  if (/e/i.test(text)) return { ok: false, value: null };
  const decimals = text.includes('.') ? text.split('.')[1].length : 0;
  return decimals > TOLERANCE_DECIMALS ? { ok: false, value: null } : { ok: true, value: n };
}

// ── Contrôle du formulaire ──────────────────────────────────────────────────

export interface BankAccountFormContext {
  /** Compte modifié ; `null` = création. */
  editing:    Pick<BankAccountDto, 'identifierType'> | null;
  encryption: EncryptionState;
}

export interface BankAccountFormCheck {
  /** Clé i18n de la première erreur, `null` si le formulaire peut partir. */
  errorKey: string | null;
  field:    BankAccountField | null;
  /** La requête, seulement quand tout est valable. */
  request:  BankAccountRequest | null;
}

const ERR = 'ADMIN.BANK_ACCOUNTS.ERRORS';
const KO = (key: string, field: BankAccountField): BankAccountFormCheck => ({ errorKey: `${ERR}.${key}`, field, request: null });

/**
 * Mêmes règles que le serveur, dans l'ordre du formulaire. `identifier` = la saisie en clair, lue au
 * moment de l'enregistrement : vide = pas d'identifiant (création) ou identifiant inchangé (PUT) ;
 * `identifierType` ne part qu'avec un identifiant. Changer le type sans ressaisir l'identifiant est
 * refusé (le serveur le refuserait aussi).
 */
export function checkBankAccountForm(f: BankAccountForm, identifier: string | null | undefined,
                                     ctx: BankAccountFormContext): BankAccountFormCheck {
  const label = (f.label ?? '').trim();
  if (!label) return KO('LABEL_REQUIRED', 'label');
  if (label.length > LABEL_MAX) return KO('LABEL_TOO_LONG', 'label');
  if (looksLikeAccountNumber(label)) return KO('LABEL_ACCOUNT_LIKE', 'label');

  const bankName = (f.bankName ?? '').trim();
  if (bankName.length > BANK_NAME_MAX) return KO('BANK_NAME_TOO_LONG', 'bankName');
  if (looksLikeAccountNumber(bankName)) return KO('BANK_NAME_ACCOUNT_LIKE', 'bankName');

  const currency = normalizeCurrency(f.currency);
  if (!currency) return KO('CURRENCY', 'currency');

  const strategy = normalizeStrategy(f.strategy);
  if (!strategy) return KO('STRATEGY', 'strategy');

  const tolerance = parseTolerance(f.tolerance);
  if (!tolerance.ok) return KO('TOLERANCE', 'tolerance');

  const type = normalizeIdentifierType(f.identifierType);
  const id = normalizeIdentifier(identifier);
  let identifierType: BankIdentifierType | null = null;
  if (id) {
    if (ctx.encryption === 'missing') return KO('IDENTIFIER_KEY_MISSING', 'identifier');
    if (!type) return KO('IDENTIFIER_TYPE', 'identifierType');
    if (!ALNUM.test(id) || id.length < IDENTIFIER_MIN || id.length > IDENTIFIER_MAX) return KO('IDENTIFIER_FORMAT', 'identifier');
    if (type === 'IBAN' && !IBAN_SHAPE.test(id)) return KO('IDENTIFIER_IBAN', 'identifier');
    identifierType = type;
  } else {
    const stored = normalizeIdentifierType(ctx.editing?.identifierType ?? null);
    if (stored && type && type !== stored) return KO('IDENTIFIER_TYPE_CHANGE', 'identifier');
  }

  return {
    errorKey: null, field: null,
    request: {
      label, bankName: bankName || null, currency, strategy, matchTolerancePct: tolerance.value,
      identifierType, identifier: id || null,
    },
  };
}

// ── Devises proposées ───────────────────────────────────────────────────────

/**
 * Devises du sélecteur : celle de l'entité d'abord, puis la devise actuelle du compte, puis la devise
 * du groupe et la liste CURRENCY de l'entité (ordre alphabétique) ; codes ISO à 3 lettres, sans doublon.
 */
export function currencyChoices(listCodes: readonly (string | null | undefined)[] | null | undefined,
                                entityCurrency: string | null | undefined,
                                current: string | null | undefined): string[] {
  const head = [normalizeCurrency(entityCurrency), normalizeCurrency(current)].filter((c): c is string => !!c);
  const rest = [GROUP_CURRENCY, ...(listCodes ?? []).map(normalizeCurrency)]
    .filter((c): c is string => !!c)
    .sort();
  return [...new Set([...head, ...rest])];
}
