import type { BadgeVariant } from '@khalilrebhiitec/daf360';
import type { BankAccountDto, BankAccountStrategy } from './bank-account.model';

/**
 * Règles pures des comptes bancaires (F.06 phase 3, WP3.5 — REC-09), partagées par l'onglet
 * Administration › Comptes bancaires et l'écran de rapprochement (choix du compte à l'import).
 * Testées sans DOM ; le serveur reste juge (périmètre, doublons, clé de chiffrement) et son message
 * s'affiche s'il refuse.
 *
 * Réservé au lot P3-F1b (pas de champ fictif ici) : pastille de stratégie par transaction, score de
 * confiance et raisons, référence MT103, ancienneté des non-rapprochés, vue des écarts de change,
 * choix de la source WIP du MCR.
 */

// ── Permissions (BankAccountController.READ / WRITE) ────────────────────────

/** Écriture : création, modification, désactivation, réactivation. */
export const BANK_ACCOUNTS_MANAGE_PERMISSION = 'FACT_MANAGE_BANK_ACCOUNTS';
/** Lecture : la liste (l'écran d'import y choisit le compte du relevé). */
export const BANK_ACCOUNTS_READ_PERMISSIONS = ['FACT_VIEW_PAYMENT', BANK_ACCOUNTS_MANAGE_PERMISSION];

export interface BankAccountsAccess {
  /** Voir les comptes (onglet en lecture seule, choix du compte à l'import). */
  canRead:   boolean;
  /** Créer, modifier, désactiver, réactiver. */
  canManage: boolean;
}

/** Ce que l'utilisateur peut faire des comptes bancaires — mêmes règles que le serveur. */
export function bankAccountsAccess(has: (code: string) => boolean): BankAccountsAccess {
  const canManage = has(BANK_ACCOUNTS_MANAGE_PERMISSION);
  return { canRead: canManage || BANK_ACCOUNTS_READ_PERMISSIONS.some(has), canManage };
}

// ── Stratégie de rapprochement ──────────────────────────────────────────────

/** Les stratégies, dans l'ordre du sélecteur. */
export const BANK_STRATEGIES: readonly BankAccountStrategy[] = ['SWIFT_AUTO_MATCH', 'DOMESTIC_PROBABILISTIC', 'MANUAL_ONLY'];

export interface StrategyView {
  /** Code tel que reçu (majuscules). */
  code:    string;
  /** Clé i18n du libellé court. */
  key:     string;
  /** Clé i18n de l'explication courte (survol, aide sous le sélecteur). */
  hintKey: string;
  icon:    string;
  /** Variante de pastille du tableau de la lib. */
  variant: BadgeVariant;
  /** Classes de pastille hors tableau — littérales et complètes (scan Tailwind). */
  chip:    string;
  /** `false` = code inconnu de cet écran (serveur plus récent) : pastille neutre, code affiché. */
  known:   boolean;
}

const STRATEGY_KEY = 'PAYMENTS.BANK_ACCOUNTS.STRATEGY';

const STRATEGIES: Record<BankAccountStrategy, StrategyView> = {
  SWIFT_AUTO_MATCH: {
    code: 'SWIFT_AUTO_MATCH', key: `${STRATEGY_KEY}.SWIFT_AUTO_MATCH`, hintKey: `${STRATEGY_KEY}.SWIFT_AUTO_MATCH_HINT`,
    icon: 'public', variant: 'teal', chip: 'bg-teal/10 text-teal', known: true,
  },
  DOMESTIC_PROBABILISTIC: {
    code: 'DOMESTIC_PROBABILISTIC', key: `${STRATEGY_KEY}.DOMESTIC_PROBABILISTIC`, hintKey: `${STRATEGY_KEY}.DOMESTIC_PROBABILISTIC_HINT`,
    icon: 'query_stats', variant: 'primary', chip: 'bg-primary/10 text-primary', known: true,
  },
  MANUAL_ONLY: {
    code: 'MANUAL_ONLY', key: `${STRATEGY_KEY}.MANUAL_ONLY`, hintKey: `${STRATEGY_KEY}.MANUAL_ONLY_HINT`,
    icon: 'edit_note', variant: 'warning', chip: 'bg-warning/10 text-warning', known: true,
  },
};

/** La stratégie d'un code (casse et espaces ignorés) ; `null` sans code. */
export function normalizeStrategy(code: string | null | undefined): BankAccountStrategy | null {
  const c = (code ?? '').trim().toUpperCase();
  return (BANK_STRATEGIES as readonly string[]).includes(c) ? (c as BankAccountStrategy) : null;
}

/** Pastille de la stratégie : libellé, aide, couleur ; `null` sans code ; code inconnu → neutre. */
export function strategyView(code: string | null | undefined): StrategyView | null {
  const raw = (code ?? '').trim().toUpperCase();
  if (!raw) return null;
  const known = normalizeStrategy(raw);
  if (known) return STRATEGIES[known];
  return {
    code: raw, key: `${STRATEGY_KEY}.UNKNOWN`, hintKey: `${STRATEGY_KEY}.UNKNOWN_HINT`,
    icon: 'help', variant: 'neutral', chip: 'bg-surface-container text-on-surface-variant', known: false,
  };
}

/** MANUAL_ONLY : saisie manuelle seulement — un fichier de relevé n'est pas importé sur ce compte. */
export function isManualOnly(account: Pick<BankAccountDto, 'strategy'> | null | undefined): boolean {
  return normalizeStrategy(account?.strategy) === 'MANUAL_ONLY';
}

// ── Identifiant : seulement le masque de l'API ──────────────────────────────

/** Préfixe du masque de l'API (`BankIdentifiers.MASK_PREFIX`). */
export const MASK_PREFIX = '•••• ';
/** Affichage quand la valeur reçue n'a pas la forme du masque : rien de lisible. */
export const MASK_FALLBACK = '••••';
/** Forme du masque de l'API : quatre points, une espace, au plus 4 caractères (identifiant normalisé). */
const API_MASK = /^•{4} [A-Z0-9]{1,4}$/;

/**
 * Ce que l'écran affiche de l'identifiant d'un compte : le masque de l'API tel quel
 * (« •••• 1234 »), `null` sans identifiant. Toute autre valeur — un identifiant en clair renvoyé par
 * erreur, un format inattendu — devient « •••• » : l'écran ne montre jamais plus que les 4 derniers
 * caractères, et seulement quand l'API les a déjà masqués.
 */
export function displayMask(masked: string | null | undefined): string | null {
  if (masked == null) return null;
  const v = String(masked).trim();
  if (!v) return null;
  return API_MASK.test(v) ? v : MASK_FALLBACK;
}

// ── Choix du compte à l'import d'un relevé ──────────────────────────────────

/**
 * Comptes proposés pour l'import d'un relevé : actifs, de l'entité de l'import (`entityId` null =
 * celle que le serveur résout, la même pour la liste et l'import), triés par libellé.
 */
export function importAccountChoices(accounts: readonly BankAccountDto[] | null | undefined,
                                     entityId: number | null | undefined): BankAccountDto[] {
  return (accounts ?? [])
    .filter(a => a.active && (entityId == null || a.paysId === entityId))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.id - b.id);
}

/** Libellé d'une option du sélecteur : « Libellé · Banque · EUR · •••• 0000 » (parties absentes omises). */
export function accountOptionLabel(a: Pick<BankAccountDto, 'label' | 'bankName' | 'currency' | 'identifierMasked'>): string {
  return [a.label, a.bankName, a.currency, displayMask(a.identifierMasked)]
    .map(p => (p ?? '').trim()).filter(Boolean).join(' · ');
}

export interface ImportAccountView {
  strategy:   StrategyView | null;
  /** Devise attendue du relevé : le serveur refuse un fichier dans une autre devise (422). */
  currency:   string;
  /** MANUAL_ONLY : l'import du fichier est refusé, renvoi vers la saisie manuelle. */
  manualOnly: boolean;
}

/** Ce que l'écran d'import dit du compte choisi ; `null` sans compte (relevé non rattaché). */
export function importAccountView(a: BankAccountDto | null | undefined): ImportAccountView | null {
  if (!a) return null;
  return { strategy: strategyView(a.strategy), currency: (a.currency ?? '').trim().toUpperCase(), manualOnly: isManualOnly(a) };
}

/** L'import du fichier peut partir avec ce compte (aucun compte = relevé non rattaché, permis). */
export function canImportWith(a: BankAccountDto | null | undefined): boolean {
  return !isManualOnly(a);
}

/**
 * Le compte choisi existe-t-il encore parmi les comptes proposés (autre entité, compte désactivé
 * entre-temps) ? Sinon la sélection retombe sur « aucun compte ».
 */
export function keepSelectedAccount(selectedId: number | null, choices: readonly BankAccountDto[]): number | null {
  return selectedId != null && choices.some(a => a.id === selectedId) ? selectedId : null;
}

/** Valeur du sélecteur pour « aucun compte » (relevé non rattaché, le choix par défaut). */
export const NO_ACCOUNT = 'NONE';

/** Valeur choisie dans le sélecteur → id du compte ; `null` = aucun compte (ou valeur illisible). */
export function parseAccountSelection(value: string | null | undefined): number | null {
  const id = Number(value);
  return value && value !== NO_ACCOUNT && Number.isInteger(id) && id > 0 ? id : null;
}

/** Valeur du sélecteur pour un id de compte (`NO_ACCOUNT` sans compte). */
export function accountSelectionValue(id: number | null | undefined): string {
  return id != null ? String(id) : NO_ACCOUNT;
}

/**
 * Le compte rattaché à un relevé listé (`ImportSummary`), tel que le DTO le porte : libellé (à défaut
 * « #id ») et stratégie ; `null` pour un relevé sans compte. Le DTO des relevés ne porte pas le masque
 * de l'identifiant : rien d'autre ne s'affiche.
 */
export function importLinkedAccount(imp: { bankAccountId?: number | null; bankAccountLabel?: string | null;
                                           bankAccountStrategy?: string | null } | null | undefined):
  { label: string; strategy: string | null } | null {
  if (imp?.bankAccountId == null) return null;
  return { label: (imp.bankAccountLabel ?? '').trim() || `#${imp.bankAccountId}`, strategy: imp.bankAccountStrategy ?? null };
}

// ── Erreurs du serveur ──────────────────────────────────────────────────────

/** Clé de chiffrement des identifiants absente du serveur (`BankIdentifierCipher.RULE_KEY_MISSING`). */
export const RULE_KEY_MISSING = 'RG_BANK_ACCOUNT_KEY_MISSING';

/** Code de règle d'un refus (`ProblemDetail.rule`), `null` sinon. */
export function serverRule(err: unknown): string | null {
  const body = (err as { error?: unknown } | null)?.error;
  const rule = body && typeof body === 'object' ? (body as { rule?: unknown }).rule : null;
  return typeof rule === 'string' && rule.trim() ? rule.trim() : null;
}

/** Statut HTTP d'une erreur (0 si inconnu). */
export function httpStatus(err: unknown): number {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : 0;
}

/**
 * Chargement des comptes pour le choix à l'import : 403 = pas le droit de lire les comptes (le
 * sélecteur disparaît sans message, l'import reste possible sans compte) ; autre erreur = message.
 */
export function accountsLoadOutcome(err: unknown): 'hidden' | 'error' {
  return httpStatus(err) === 403 ? 'hidden' : 'error';
}

// ── Clé de chiffrement ──────────────────────────────────────────────────────

/**
 * `available` : identifiants enregistrables ; `missing` : clé absente (champ identifiant grisé, le
 * reste du compte reste modifiable) ; `unknown` : statut non lu (champ laissé ouvert, le serveur juge).
 */
export type EncryptionState = 'available' | 'missing' | 'unknown';

export function encryptionStateOf(dto: { available?: unknown } | null | undefined): EncryptionState {
  if (dto?.available === true) return 'available';
  if (dto?.available === false) return 'missing';
  return 'unknown';
}

/** Après un refus : RG_BANK_ACCOUNT_KEY_MISSING dit que la clé manque, quel que soit le statut lu avant. */
export function encryptionAfterError(current: EncryptionState, err: unknown): EncryptionState {
  return serverRule(err) === RULE_KEY_MISSING ? 'missing' : current;
}
