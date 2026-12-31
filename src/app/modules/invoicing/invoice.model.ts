import type { ReceiptChannelDetails, ReceiptFields } from '../payments/recouvrement-receipts/receipt.model';
import { PageResponse } from '../affaires/affaire.model';

export type { PageResponse };

export type InvoiceStatut =
  | 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'APPROVED'
  | 'EMITTED' | 'SENT' | 'PARTIALLY_PAID' | 'PAID'
  | 'DISPUTED' | 'CANCELLED' | 'CREDIT_NOTED';

export interface InvoiceLine {
  id?:          number;
  description:  string;
  quantity:     number;
  unitRate:     number;
  vatRatePct:   number;
  lineTotal:    number;
  vatAmount:    number;
  // Avancement — présents uniquement en mode AV (Forfaitaire), voir InvoiceLineRequest
  budgetAffaire?: number;
  pctFacture?:    number;
  pctAvancement?: number;
  pctAFacturer?:  number;
  // RMB — présent uniquement quand la ligne provient d'un frais remboursable pické
  sourceExpenseId?: number;
  // Combined (multi-affaire) invoices only -- which affaire/mode this specific line
  // belongs to. null/absent for every standard single-affaire invoice, where the whole
  // invoice's own affaireId/billingMode already apply to every line.
  affaireId?:   number | null;
  billingMode?: string | null;
  // Which TS this line belongs to -- null except for a TS-dedicated invoice line. Round-
  // trips through the edit/reopen wizard (see step-lines.component.ts's
  // seedFromInitialLines/lineMatchesContract).
  tsId?:        number | null;
  // WIP carry-forward sources attributed to this line — zero for a plain line, one for the
  // common case, several when same-contract picks were merged (see
  // step-lines.component.ts's addSelectedCarryForward).
  sourceCarryForwards?: { sourceBillingLineId: number; amount: number }[];
  // Colonnes de déduction personnalisées — position fixe (1/2/3), voir
  // StepLinesValue.deductionColumns côté step-lines.component.ts pour le détail.
  deductionPct1?:    number;
  deductionAmount1?: number;
  deductionPct2?:    number;
  deductionAmount2?: number;
  deductionPct3?:    number;
  deductionAmount3?: number;
}

/** Type de client (V117) : client externe (3rd) ou entité du groupe (Interco). */
export type ClientType = 'THIRD_PARTY' | 'INTER_COMPANY';

export interface InvoiceListItem {
  id:               number;
  invoiceNumber:    string | null;
  affaireId:        number | null;
  affaireRef:       string | null;
  affaireIntitule:  string | null;
  clientId:         number | null;
  clientNom:        string;
  /** Type du client : THIRD_PARTY (3rd) | INTER_COMPANY (Interco) ; null sans client. */
  clientType?:      ClientType | null;
  billingMode:      string;
  montantHt:        number;
  montantTva:       number;
  montantTtc:       number;
  devise:           string;
  statut:           InvoiceStatut | string;
  invoiceType:      string | null;
  dateEmission:     string | null;
  dateEcheance:     string | null;
  datePaiementFinal:string | null;
  // T&M — période facturée ; toujours envoyés par le backend (InvoiceResponseDto),
  // manquaient ici — null hors mode T&M.
  periodFrom:       string | null;
  periodTo:         string | null;
  paysId:           number;
  createdAt:        string;
  updatedAt:        string | null;
  deductionLabel1:  string | null;
  deductionTotal1:  number;
  deductionLabel2:  string | null;
  deductionTotal2:  number;
  deductionLabel3:  string | null;
  deductionTotal3:  number;
  montantNetAPayer: number;
  // Currency-safe EUR conversions for cross-currency KPI sums — nullable when the backend
  // couldn't resolve an exchange rate for this invoice's currency; treat as 0 in a sum.
  montantTtcEur:        number | null;
  montantNetAPayerEur:  number | null;
}

export interface InvoiceDetail extends InvoiceListItem {
  tsId:                    number | null;
  tsRef:                   string | null;
  lines:                   InvoiceLine[];
  notes:                   string | null;
  bonDeCommande:           string | null;
  conditionsPaiement:      string | null;
  clientValidationDocPath: string | null;
  remindersActive:         boolean;
  /** Non-null only on the response of amendEmittedInvoice(), when the affaire/TS's WIP
   * declaration couldn't be corrected because a later period already exists for it. The amend
   * itself still succeeded -- this is advisory only. */
  wipSyncWarning:          string | null;
  /** Valeur de la liste configurable INVOICE_TYPE (invoices.invoice_type_id). */
  invoiceTypeId?:          number | null;
  /** Code de cette valeur (STANDARD, ACOMPTE…) -- ce que la liste « Type de facture » attend.
   * `invoiceType` reste le marqueur facture/avoir (INVOICE / CREDIT_NOTE). */
  invoiceTypeCode?:        string | null;
}

/**
 * `GET /invoices/{id}/reminders` → `ReminderResponseDto`.
 *
 * Les noms suivent le DTO Java. Les précédents (`scheduledAt`, `suspended`,
 * `recipientEmails`) n'existaient dans aucune réponse : la date planifiée sortait
 * `Invalid Date` et une relance suspendue n'était jamais signalée comme telle.
 */
export interface ReminderDto {
  id:               number;
  /** Code de la règle qui a produit ce palier — la clé, pas un libellé. */
  reminderType:     string;
  invoiceId:        number;
  /**
   * Libellés portés par la règle. `null` quand plus aucune règle ne porte le code —
   * relance envoyée sous un ancien échéancier : l'écran retombe alors sur `reminderType`.
   * Les deux langues voyagent parce que le service n'a pas de locale (voir
   * `ReminderResponseDto`).
   */
  labelFr:          string | null;
  labelEn:          string | null;
  /**
   * Décalage signé du palier, `null` si le code n'a plus de règle. Le nombre brut : la
   * lettre elle-même change de langue (« J+30 » / « D+30 »), donc la mise en forme
   * appartient à l'écran — voir `offsetLabel()` dans `payments-display.ts`.
   */
  offsetDays:       number | null;
  scheduledDate:    string;
  sentAt:           string | null;
  isSent:           boolean;
  isSuspended:      boolean;
  suspensionReason: string | null;
  /** Objet écrit sur la ligne : courriel envoyé, ou marqueur du recouvrement (F.06). */
  emailSubject?:    string | null;
  /**
   * Ce qui a traité la ligne (F.06 phase 1) : `PROPOSAL_CREATED` (devenue une proposition de la
   * file de relance), `STEP_PASSED` (palier dépassé), `SENT` (envoyée, ancien circuit) ;
   * `null` tant qu'elle est en attente. Voir `reminderRowState()`.
   */
  handledBy?:       'PROPOSAL_CREATED' | 'STEP_PASSED' | 'SENT' | string | null;
}

/** `GET /invoices/{id}/payments` → `PaymentResponseDto`. */
/** Champs WP1.6 (canal, pièce, statut de validation) : voir `ReceiptFields`. Un encaissement
 *  PENDING_VALIDATION ou REJECTED ne compte dans aucun total (`isCountedPayment`). */
export interface InvoicePaymentDto extends ReceiptFields {
  id:            number;
  invoiceId:     number;
  paymentDate:   string;
  amountLocal:   number;
  currency:      string;
  paymentMethod: string | null;
  bankReference: string | null;
  recordedBy:    number | null;
  recordedAt:    string | null;
  notes:         string | null;
}

/**
 * `GET /invoices/affaire/{affaireId}/pending-carry-forward` → `PendingCarryForwardDto`.
 *
 * WIP non facturé restant sur une période déjà clôturée (ex. client n'a payé que 20k€
 * sur 50k€ de WIP) — proposé au picker de la facture manuelle suivante pour cette affaire.
 */
export interface PendingCarryForwardDto {
  id:                 number;
  affaireId:          number;
  billingMode:        string;
  periodDateTo:       string | null;
  wipCarriedForward:  number;
  // Avancement — `null` en mode RÉGIE (pas de notion de "% d'un budget"). En FORFAIT :
  // budget contractuel de l'affaire + % cumulé avant/après la soumission WIP d'origine.
  // En LIVRABLE : budget alloué du document lié + ses propres % avant/après enregistrés.
  budgetAffaire:      number | null;
  pctFacture:         number | null;
  pctAvancement:      number | null;
  // Le TS auquel ce reliquat appartient -- null sauf en mode TS. Une affaire peut avoir
  // plusieurs TS indépendants, ce champ permet de distinguer le solde de l'un de celui
  // d'un autre (voir lineMatchesContract dans step-lines.component.ts).
  tsId:               number | null;
  // Retenue à la source (V164) : 1 + taux / 100 de l'affaire, 1 sans RAS. Le solde et le
  // montant repris restent hors RAS ; la ligne de facture vaut montant repris × rasFacteur.
  // `budgetAffaire` ci-dessus est déjà majoré par le serveur. Optionnel : ancien backend = 1.
  rasFacteur?:        number | null;
}

// ── Request types ─────────────────────────────────────────────────────────────

export interface InvoiceLineRequest {
  description:    string;
  quantity:       number;
  unitRate:       number;
  vatRatePct:     number;
  // Avancement — présents uniquement en mode AV (Forfaitaire)
  budgetAffaire?: number;
  pctFacture?:    number;
  pctAvancement?: number;
  pctAFacturer?:  number;
  // RMB — présent uniquement quand la ligne provient d'un frais remboursable pické
  sourceExpenseId?: number;
  // Combined (multi-affaire) invoices only -- which affaire/mode this specific line
  // belongs to. null/absent for every standard single-affaire invoice, where the whole
  // invoice's own affaireId/billingMode already apply to every line.
  affaireId?:   number | null;
  billingMode?: string | null;
  // TS-dedicated invoices only -- see InvoiceLine.tsId above.
  tsId?:        number | null;
  // WIP carry-forward sources attributed to this line — see InvoiceLine above.
  sourceCarryForwards?: { sourceBillingLineId: number; amount: number }[];
  // T&M — collaborateur associé à cette ligne, présent uniquement en mode T&M
  profileUserId?: number;
  // Edit/amend only: id of the stored line this one re-submits (InvoiceLine.id). Lets the
  // backend pair it exactly with its previous version and keep its avancement context.
  sourceLineId?: number;
}

export interface CreateDraftRequest {
  paysId:              number;
  affaireId:           number | null;
  clientId:            number | null;
  invoiceType:         string;
  billingMode:         string;
  currency:            string;
  tsId?:               number | null;
  lines:               InvoiceLineRequest[];
  notes?:              string | null;
  // VIREMENT / CHEQUE / COMPTANT / 30_JOURS / 60_JOURS / 90_JOURS (see CONDITIONS_PAIEMENT
  // below) — already computed by step-conditions.component.ts's next(), this was simply
  // never forwarded into the outbound payload until now.
  conditionsPaiement?: string | null;
  bonDeCommande?:      string | null;
  // Amend mode only (UpdateDraftRequest sent to PATCH /invoices/{id}/amend) — corrects the
  // calendar day of an already-EMITTED invoice's issue date. createDraft/updateDraft ignore it.
  emittedAt?:          string | null;
  dueDate?:            string | null;
  // T&M — période facturée, source des heures récupérées ; présents uniquement en mode T&M
  periodFrom?:         string | null;
  periodTo?:           string | null;
  // Amend mode only — overrides an already-emitted invoice's number. createDraft/updateDraft
  // ignore it (a DRAFT has no number to correct).
  invoiceNumber?:      string | null;
}

export type UpdateDraftRequest = CreateDraftRequest;

export interface ApproveDecisionRequest {
  decision: 'APPROVE' | 'RETURN' | 'REJECT';
  comment?: string | null;
}

/** Détails de canal F.06 WP1.6 facultatifs (`ReceiptChannelDetails`) ; absents = canal déduit du mode. */
export interface RecordPaymentRequest extends ReceiptChannelDetails {
  paymentDate:    string;
  amountLocal:    number;
  paymentMethod:  string;
  bankReference?: string | null;
  notes?:         string | null;
}

/**
 * Réponse de `POST /invoices/{id}/payment` (InvoiceResponseDto) — seuls les champs lus par l'écran.
 * `recordedPaymentId` / `recordedPaymentValidationStatus` : backend recouvrement round 2 ; absents
 * (ou null) sur un backend plus ancien.
 */
export interface RecordPaymentResponse {
  id?: number;
  recordedPaymentId?: number | null;
  recordedPaymentValidationStatus?: 'VALIDATED' | 'PENDING_VALIDATION' | string | null;
}

export interface DisputeRequest { reason: string; }

// Field names must match CreateCreditNoteRequest on the backend exactly — Jackson
// silently ignores unknown JSON properties (fail-on-unknown-properties: false), so a
// mismatch here doesn't fail to deserialize, it lands as a null creditNoteReason and
// fails @NotBlank instead, producing a confusing "ne doit pas être vide" 400.
export interface CreditNoteRequest {
  creditNoteReason: string;
  creditNoteReasonFree?: string | null;
  // NOT YET SUPPORTED by the backend: CreateCreditNoteRequest has no amount field, and
  // an empty `lines` always credits the ORIGINAL invoice's lines in full (see
  // InvoiceService.createCreditNote). Kept on the DTO so the form value has somewhere
  // to go once partial credit notes are implemented, but the backend ignores it today —
  // see the TODO on the modal's amount field.
  montantTtc?: number | null;
}

/** Tuiles KPI de la liste, sur toutes les factures filtrées (GET /invoices/summary). */
export interface InvoiceListSummary {
  count:         number;
  pendingCount:  number;
  overdueCount:  number;
  disputedCount: number;
  totalTtcEur:   number;
  pendingEur:    number;
  overdueEur:    number;
  disputedEur:   number;
  /** false : au moins une devise sans taux EUR — ses montants manquent aux totaux. */
  eurComplete:   boolean;
  /** Devise des montants (devise d'affichage demandée) ; les noms « …Eur » sont historiques. */
  currency?:     string;
  /** Au moins un taux mensuel provisoire (non confirmé, ou repli) : « ≈ ». */
  fxApproximate?: boolean;
}

export interface CurrencyAmount {
  currency: string;
  amount:   number;
  /** « YYYY-MM » des factures émises ce mois-là (facturé) ; absent = montant encore dû. */
  month?:   string | null;
}

/** Une affaire de la vue « Par affaire » (GET /invoices/by-affaire) ; affaireId null = sans affaire. */
export interface InvoiceAffaireGroup {
  affaireId:       number | null;
  affaireRef:      string | null;
  affaireIntitule: string | null;
  clients:         string[];
  invoiceCount:    number;
  overdueCount:    number;
  billed:          CurrencyAmount[];
  /** Net à payer − règlements des factures ouvertes ou en litige. */
  toCollect:       CurrencyAmount[];
}

export interface InvoiceFilter {
  /** Pays (pays_id) du drapeau de la navbar ; absent = tous les pays de la portée. */
  paysId?:    number | string | null;   // ou plusieurs ids séparés par des virgules (`178,63`)
  /** Un statut, ou plusieurs (choix multiple de la liste — paramètres répétés). */
  statut?:    string | string[] | null;
  affaireId?: number | number[] | null;
  clientId?:  number | number[] | null;
  /** Type(s) du client : THIRD_PARTY (3rd) | INTER_COMPANY (Interco) ; absent = tous. */
  clientType?: ClientType | string | string[] | null;
  /** Issue-date bounds (`emittedAt`), `YYYY-MM-DD`, inclusive. */
  from?:      string | null;
  to?:        string | null;
  /** Due-date bounds, `YYYY-MM-DD`, inclusive. */
  dueFrom?:   string | null;
  dueTo?:     string | null;
  /** TTC amount bounds (`totalLocal`), inclusive. */
  minTtc?:    number | null;
  maxTtc?:    number | null;
  /** Open (EMITTED/SENT/PARTIALLY_PAID), non-credit-note, due before today. */
  overdueOnly?: boolean;
  search?:    string | null;
  page?:      number;
  size?:      number;
  /** `colonne,asc|desc` — clé de colonne du tableau, traduite côté serveur (InvoiceService.LIST_SORT_COLUMNS). */
  sort?:      string | null;
}

// ── Display config ─────────────────────────────────────────────────────────────

export const INVOICE_STATUT_CONFIG: Record<string, { label: string; bg: string; color: string; border: string }> = {
  DRAFT:           { label: 'INVOICING.STATUS.DRAFT',          bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1' },
  SUBMITTED:       { label: 'INVOICING.STATUS.SUBMITTED',      bg: '#dbeafe', color: '#1d4ed8', border: '#93c5fd' },
  RETURNED:        { label: 'INVOICING.STATUS.RETURNED',       bg: '#fff7ed', color: '#c2410c', border: '#fdba74' },
  APPROVED:        { label: 'INVOICING.STATUS.APPROVED',       bg: '#e0e7ff', color: '#3730a3', border: '#a5b4fc' },
  EMITTED:         { label: 'INVOICING.STATUS.EMITTED',        bg: '#ccfbf1', color: '#0f766e', border: '#5eead4' },
  SENT:            { label: 'INVOICING.STATUS.SENT',           bg: '#99f6e4', color: '#065f46', border: '#2dd4bf' },
  PARTIALLY_PAID:  { label: 'INVOICING.STATUS.PARTIALLY_PAID', bg: '#fef3c7', color: '#92400e', border: '#fcd34d' },
  PAID:            { label: 'INVOICING.STATUS.PAID',           bg: '#d1fae5', color: '#065f46', border: '#34d399' },
  DISPUTED:        { label: 'INVOICING.STATUS.DISPUTED',       bg: '#fee2e2', color: '#991b1b', border: '#fca5a5' },
  CANCELLED:       { label: 'INVOICING.STATUS.CANCELLED',      bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' },
  CREDIT_NOTED:    { label: 'INVOICING.STATUS.CREDIT_NOTED',   bg: '#f3e8ff', color: '#7c3aed', border: '#c4b5fd' },
};

export const INVOICE_TIMELINE_STEPS = [
  'DRAFT', 'SUBMITTED', 'APPROVED', 'EMITTED', 'SENT', 'PARTIALLY_PAID', 'PAID',
];

export const OVERDUE_STATUTS = new Set(['EMITTED', 'SENT', 'PARTIALLY_PAID']);

export const CREDIT_NOTE_REASONS: Record<string, string> = {
  ERREUR_FACTURATION: 'INVOICING.CREDIT_REASON.BILLING_ERROR',
  ANNULATION:         'INVOICING.CREDIT_REASON.CANCELLATION',
  REMISE_COMMERCIALE: 'INVOICING.CREDIT_REASON.DISCOUNT',
  AUTRE:              'INVOICING.CREDIT_REASON.OTHER',
};

export const PAYMENT_MODES: Record<string, string> = {
  VIREMENT: 'INVOICING.PAYMENT_MODE.TRANSFER',
  CHEQUE:   'INVOICING.PAYMENT_MODE.CHECK',
  ESPECES:  'INVOICING.PAYMENT_MODE.CASH',
  AUTRE:    'INVOICING.PAYMENT_MODE.OTHER',
};

export const CONDITIONS_PAIEMENT: Record<string, string> = {
  VIREMENT:  'INVOICING.CONDITIONS.TRANSFER_30',
  CHEQUE:    'INVOICING.CONDITIONS.CHECK_RECEIPT',
  COMPTANT:  'INVOICING.CONDITIONS.CASH',
  '30_JOURS':'INVOICING.CONDITIONS.30_DAYS',
  '60_JOURS':'INVOICING.CONDITIONS.60_DAYS',
  '90_JOURS':'INVOICING.CONDITIONS.90_DAYS',
};

/** Days to add to the relevant anchor date (today's date while still a DRAFT, the entered
 * emission date in amend mode) to auto-fill "Date d'échéance" once a condition is picked —
 * see StepConditionsComponent.recalcDueDate(). Kept alongside CONDITIONS_PAIEMENT since the
 * two are always edited together. */
export const CONDITIONS_PAIEMENT_DAYS: Record<string, number> = {
  VIREMENT:   30,
  CHEQUE:      0,
  COMPTANT:    0,
  '30_JOURS': 30,
  '60_JOURS': 60,
  '90_JOURS': 90,
};

export const TVA_RATES = [0, 7, 13, 19];
