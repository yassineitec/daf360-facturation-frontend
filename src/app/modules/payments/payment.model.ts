import { PageResponse } from '../affaires/affaire.model';

export type { PageResponse };

export type MatchStatut = 'UNMATCHED' | 'PROPOSED' | 'CONFIRMED' | 'REJECTED' | 'PARTIALLY_MATCHED' | 'ACOMPTE';

/**
 * Les indicateurs de `/finance/recouvrement`. Tous les montants sont **nets des
 * règlements reçus** — ils sortent de `ReceivablesService`, comme la trésorerie.
 *
 * `delaiMoyenPaiement` a disparu : il ne se calculait que sur les factures soldées des
 * six derniers mois, donc les créances en retard jamais encaissées — le sujet même de
 * cet écran — n'entraient pas dans la moyenne, qui s'améliorait à mesure que l'arriéré
 * vieillissait. Remplacé par la tranche la plus dure de la balance âgée.
 */
export interface PaymentsDashboardStats {
  enAttenteMontant:        number;
  enRetardCount:           number;
  enRetardMontant:         number;
  encaisseThisMoisMontant: number;
  /** Créances échues depuis plus de 90 jours — nombre et montant. */
  plus90Count:             number;
  plus90Montant:           number;
  /** Devise des montants : la devise d'affichage demandée (conversion du P&L), sinon celle de l'entité. */
  devise:                  string;
  /** Au moins un taux provisoire dans les montants : « ≈ ». */
  fxApproximate?:          boolean;
}

export interface AgingRow {
  invoiceId:          number;
  invoiceNumber:      string | null;
  affaireId:          number | null;
  affaireRef:         string | null;
  clientNom:          string;
  /** Le montant du document, TTC — ce qui a été facturé. */
  montantTtc:         number;
  /**
   * **Reste dû** : `montantTtc` moins les règlements reçus, plancher à zéro. C'est le
   * chiffre mis en avant par la liste. L'indicateur « en attente » en haut de page est
   * net depuis qu'il passe par `ReceivablesService` ; la ligne, elle, affichait encore
   * le montant plein, si bien qu'une facture à moitié réglée se lisait deux fois sur le
   * même écran avec deux nombres différents.
   */
  montantRestant:     number;
  devise:             string;
  dateEcheance:       string | null;
  joursRetard:        number;
  /** Code de la règle du dernier palier envoyé — la clé, pas un libellé. */
  lastReminderType:   string | null;
  /**
   * Libellés portés par la règle du palier. `null` quand plus aucune règle ne porte le
   * code (relance envoyée sous un ancien échéancier) : l'écran retombe alors sur
   * `lastReminderType`. Les paliers étant configurables, leur liste n'est plus connue à
   * la compilation et ne peut plus vivre dans un fichier i18n.
   */
  lastReminderLabelFr: string | null;
  lastReminderLabelEn: string | null;
  lastReminderSentAt: string | null;
  statut:             string;
  /** Émission (création si non émise), « YYYY-MM-DD » : le TTC se convertit au taux de ce mois. */
  dateEmission?:      string | null;
  /** Statut de la créance (OPEN, PARTIALLY_PAID, DISPUTED, CONTENTIOUS, WRITTEN_OFF) ; absent sur
   *  un backend antérieur au recouvrement ou quand la créance n'existe pas encore. */
  receivableStatus?:  string | null;
}

export interface AgingFilter {
  /** Ids finance des drapeaux (`178,63`) ; absent = tout le périmètre du rôle (côté serveur). */
  paysId?:     number | string | null;
  affaireId?:  number | null;
  clientId?:   number | null;
  from?:       string | null;
  to?:         string | null;
  overdueOnly?: boolean;
  /** Numéro de facture ou nom de client — filtré par le serveur, sur tout l'encours. */
  search?:     string | null;
  /** Panneau Filtres : statut ouvert (EMITTED, SENT, PARTIALLY_PAID). */
  statut?:     string | null;
  /** THIRD_PARTY / INTER_COMPANY. */
  clientType?: string | null;
  /** Tranche de retard : code de l'entité (`NOT_DUE`, `1-30`, `361+`… — GET /recouvrement/aging),
   *  ou ancien code (D1_30, D31_60, D61_90, D90_PLUS), toujours accepté par le serveur. */
  tranche?:    string | null;
  /** Dernière relance envoyée : `__NONE__` = jamais relancée, sinon code du palier. */
  reminder?:   string | null;
  /** Statut de la créance (OPEN, PARTIALLY_PAID, DISPUTED, CONTENTIOUS, WRITTEN_OFF) — appliqué par
   *  la liste et par l'export Excel (même nom, même sens). */
  receivableStatus?: string | null;
  page?:       number;
  size?:       number;
  /** `colonne,asc|desc` — clé de colonne du tableau, traduite côté serveur (PaymentDashboardService.AGING_SORT_COLUMNS). */
  sort?:       string | null;
}

/** Une raison de rapprochement (`MatchReasonDto`, F.06 phase 3 WP3.2) : code stable + libellés FR / EN. */
export interface MatchReasonDto {
  code:    string;
  labelFr: string | null;
  labelEn: string | null;
}

/**
 * Une facture candidate d'une transaction (`MatchCandidateDto`, WP3.2) : score 0-100 et raisons, reste dû /
 * devise / échéance AU MOMENT de la proposition ; numéro et client lus à l'affichage.
 */
export interface MatchCandidateDto {
  invoiceId:     number;
  invoiceNumber: string | null;
  clientName:    string | null;
  score:         number | null;
  reasons:       MatchReasonDto[] | null;
  amountDue:     number | null;
  currency:      string | null;
  dueDate:       string | null;
}

export interface BankTransaction {
  id:                    number;
  importId:              number;
  transactionDate:       string;
  reference:             string | null;
  description:           string | null;
  montant:               number;
  statut:                MatchStatut | string;
  proposedInvoiceId:     number | null;
  proposedInvoiceNumber: string | null;
  proposedClientNom:     string | null;
  confidence:            number | null;
  devise:                string;
  matchedAmount:         number | null;
  remainingAmount:       number | null;
  isPartialMatch:        boolean;
  isAcompte:             boolean;
  confirmedBy?:          number | null;
  confirmedAt?:          string | null;
  // ── F.06 phase 3, WP3.2 (tous facultatifs : un serveur plus ancien ne les envoie pas) ──
  /** Référence structurée du virement (CAMT InstrId / EndToEndId / CdtrRefInf / AcctSvcrRef, OFX REFNUM, saisie). */
  mt103Reference?:       string | null;
  /** Son champ d'origine : INSTR_ID, END_TO_END_ID, CREDITOR_REF, ACCT_SVCR_REF, OFX_REFNUM, MANUAL. */
  mt103ReferenceSource?: string | null;
  /** SWIFT gpi UETR. */
  uetr?:                 string | null;
  /** Donneur d'ordre (crédit) / bénéficiaire (débit). */
  counterpartyName?:     string | null;
  /** Motif du virement (CAMT RmtInf/Ustrd). */
  remittanceInfo?:       string | null;
  /** Pièce justificative d'une saisie manuelle. */
  sourceDocumentRef?:    string | null;
  /** Auteur d'une saisie manuelle (id utilisateur) ; `null` pour une ligne de relevé importé. */
  enteredBy?:            number | null;
  /** Stratégie appliquée à la proposition. */
  matchStrategy?:        string | null;
  /** Raisons de la proposition — ou de son absence. */
  matchReasons?:         MatchReasonDto[] | null;
  /** Plusieurs factures possibles : `candidates` les montre toutes, le Finance Officer choisit. */
  ambiguous?:            boolean | null;
  /** Les meilleures candidates (au plus 3), la proposée en tête. */
  candidates?:           MatchCandidateDto[] | null;
  /** Encaissement créé par la confirmation (pièce : POST /recouvrement/receipts/{paymentId}/document). */
  paymentId?:            number | null;
}

/** `CreateManualTransactionRequest` — saisie manuelle d'une opération (WP3.2 : compte, pièce, MT103, donneur d'ordre). */
export interface CreateManualTransactionRequest {
  transactionDate:    string;
  amount:             number;
  currency?:          string;
  reference?:         string;
  description?:       string;
  /** Compte de l'opération (même entité, actif) ; MANUAL_ONLY → `sourceDocumentRef` obligatoire (422). */
  bankAccountId?:     number;
  sourceDocumentRef?: string;
  mt103Reference?:    string;
  counterpartyName?:  string;
}

export interface ImportSummary {
  id:               number;
  importDate:       string;
  filename:         string;
  format:           'OFX' | 'CAMT053' | string;
  transactionCount: number;
  matchedCount:     number;
  unmatchedCount:   number;
  /** Compte bancaire du relevé (F.06 phase 3, WP3.1) ; `null` = relevé non rattaché. Pas de masque d'identifiant ici. */
  bankAccountId?:       number | null;
  bankAccountLabel?:    string | null;
  /** SWIFT_AUTO_MATCH | DOMESTIC_PROBABILISTIC | MANUAL_ONLY. */
  bankAccountStrategy?: string | null;
  /** Stratégie APPLIQUÉE (WP3.2) : celle du compte, sinon DOMESTIC_PROBABILISTIC (relevé sans compte). */
  effectiveStrategy?:     string | null;
  /** Tolérance de montant appliquée, en % du reste dû : celle du compte, sinon celle de l'entité (défaut 0,5). */
  effectiveTolerancePct?: number | null;
}

export interface AgingBucket {
  count:   number;
  montant: number;
}

/** Nombre de lignes et montant cumulé dans une devise, sans conversion (`CurrencyAmountDto`). */
export interface CurrencyAmount {
  currency: string;
  count:    number;
  amount:   number;
}

/**
 * Une tranche d'ancienneté des non-rapprochés (`UnmatchedAgingBucketDto`, WP3.2 — exigence v2.1), en jours
 * depuis la date de l'opération, bornes incluses.
 */
export interface UnmatchedAgingBucket {
  /** « 0-7 », « 8-30 », « 31-60 », « 61-90 », « 90+ ». */
  code:       string;
  minDays:    number;
  /** `null` pour la dernière tranche. */
  maxDays:    number | null;
  count:      number;
  /** Total converti dans la devise du résumé (taux moyen du mois de chaque opération). */
  montant:    number;
  /** Lignes et montant dans LEUR devise d'origine. */
  byCurrency: CurrencyAmount[] | null;
}

export interface UnmatchedSummaryDto {
  totalUnmatchedAmount: number;
  devise:               string;
  bucket0_30:           AgingBucket;
  bucket31_60:          AgingBucket;
  bucket61_90:          AgingBucket;
  bucket90plus:         AgingBucket;
  /** Au moins un taux provisoire dans les montants : « ≈ ». */
  fxApproximate?:       boolean;
  // ── WP3.2 (absents d'un serveur plus ancien : les 4 tranches historiques s'affichent alors) ──
  /** Date de calcul des âges. */
  asOf?:                string | null;
  totalCount?:          number | null;
  /** Âge en jours de la plus ancienne ligne (`null` sans ligne). */
  oldestDays?:          number | null;
  /** 0-7 / 8-30 / 31-60 / 61-90 / 90+ jours. */
  agingBuckets?:        UnmatchedAgingBucket[] | null;
}

export const MATCH_STATUT_CONFIG: Record<string, { label: string; bg: string; color: string; border: string }> = {
  UNMATCHED:         { label: 'Non rapproché', bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1' },
  PROPOSED:          { label: 'Proposition',   bg: '#fef3c7', color: '#92400e', border: '#fcd34d' },
  CONFIRMED:         { label: 'Confirmé',      bg: '#d1fae5', color: '#065f46', border: '#34d399' },
  REJECTED:          { label: 'Rejeté',        bg: '#fee2e2', color: '#991b1b', border: '#fca5a5' },
  PARTIALLY_MATCHED: { label: 'Partiel',       bg: '#e0f2fe', color: '#0369a1', border: '#7dd3fc' },
  ACOMPTE:           { label: 'Acompte',       bg: '#faf5ff', color: '#7c3aed', border: '#c4b5fd' },
};

// `agingRowColor()` lived here and returned raw hex for a hand-rolled row tint that
// the aging table painted onto a wrapper div inside every one of its seven cells.
// Aging severity is now a badge variant — see `retardVariant` in `payments-display.ts`.

/**
 * `GET /recouvrement/aging?paysId=&currency=` (F.06 WP1.7) — créances non soldées d'UNE entité
 * par tranche d'ancienneté, dans l'ordre de l'entité : NOT_DUE, chaque borne, la tranche ouverte.
 */
export interface AgingDistributionBucket {
  /** Code stable (`NOT_DUE`, `1-30`, `361+`) — accepté tel quel par le filtre `tranche`. */
  code:    string;
  labelFr: string | null;
  labelEn: string | null;
  minDays: number | null;
  maxDays: number | null;
  count:   number;
  /** Dans `devise`. */
  amount:  number;
}

export interface AgingDistribution {
  paysId:        number | null;
  devise:        string;
  /** Au moins un montant converti à un taux approché (ou ignoré faute de taux) : « ≈ ». */
  fxApproximate: boolean;
  bounds:        number[];
  buckets:       AgingDistributionBucket[];
  /** Créances non PAID par statut : OPEN, PARTIALLY_PAID, DISPUTED, CONTENTIOUS, WRITTEN_OFF. */
  statusCounts:  Record<string, number>;
  totalCount:    number;
  totalAmount:   number;
}
