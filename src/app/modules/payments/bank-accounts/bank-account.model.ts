/**
 * Comptes bancaires d'une entité (F.06 phase 3, WP3.1 / WP3.5 — REC-09), tels que les rend
 * `/api/fact/bank-reconciliation/admin/bank-accounts` (`BankAccountController`).
 *
 * L'identifiant (IBAN / RIB / n° de compte) n'est JAMAIS renvoyé en clair : l'API ne donne que
 * `identifierMasked` (« •••• 1234 »). Il ne se tape que dans le formulaire de création / modification,
 * part dans `BankAccountRequest.identifier` et n'est gardé nulle part côté écran.
 */

/** Stratégie de rapprochement d'un compte (`CK_bank_accounts_strategy`, V205). */
export type BankAccountStrategy = 'SWIFT_AUTO_MATCH' | 'DOMESTIC_PROBABILISTIC' | 'MANUAL_ONLY';

/** Nature de l'identifiant (`CK_bank_accounts_identifier_type`, V205). */
export type BankIdentifierType = 'IBAN' | 'RIB' | 'OTHER';

/** `BankAccountDto` — jamais l'identifiant en clair. */
export interface BankAccountDto {
  id:                number;
  paysId:            number;
  label:             string;
  bankName:          string | null;
  /** Code ISO à 3 lettres ; figé côté serveur dès qu'un relevé est rattaché au compte. */
  currency:          string;
  strategy:          BankAccountStrategy | string;
  /** Tolérance propre au compte, en % ; `null` = tolérance par défaut de l'entité. */
  matchTolerancePct: number | null;
  identifierType:    BankIdentifierType | string | null;
  /** « •••• 1234 » ; `null` = aucun identifiant enregistré. Seule forme affichable. */
  identifierMasked:  string | null;
  active:            boolean;
  createdBy:         number | null;
  createdAt:         string | null;
  updatedBy:         number | null;
  updatedAt:         string | null;
}

/**
 * `BankAccountRequest` — `POST ?paysId=` (création) ou `PUT /{id}` (remplacement).
 * `identifier` : `null` = pas d'identifiant (création) ou identifiant enregistré inchangé (PUT) ;
 * `identifierType` n'est envoyé qu'avec un identifiant.
 */
export interface BankAccountRequest {
  label:             string;
  bankName:          string | null;
  currency:          string;
  strategy:          BankAccountStrategy;
  matchTolerancePct: number | null;
  identifierType:    BankIdentifierType | null;
  identifier:        string | null;
}

/** `GET …/bank-accounts/encryption` — la clé de chiffrement des identifiants est-elle configurée ? */
export interface BankAccountEncryptionDto {
  available: boolean;
}

/**
 * `GET|PUT /bank-reconciliation/admin/matching-settings?paysId=` (`BankMatchSettingsDto`, F.06 phase 3 WP3.2) :
 * tolérance de rapprochement de l'ENTITÉ, en % du reste dû — celle des relevés sans compte et des comptes
 * sans tolérance propre (un compte qui en a une la remplace).
 */
export interface BankMatchSettingsDto {
  paysId:              number;
  defaultTolerancePct: number;
  /** Valeur par défaut (0,5) quand l'entité n'a rien fixé. */
  systemDefaultPct:    number;
  /** L'entité a une ligne de paramètres (`false` = valeur par défaut). */
  stored:              boolean;
  updatedAt:           string | null;
  updatedBy:           number | null;
}
