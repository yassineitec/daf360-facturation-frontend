import type { DunningOverrideRequestDto } from '../recouvrement-queue/recouvrement-dunning.model';

/**
 * Dossier de recouvrement d'une facture (F.06 WP1F.2 / WP1F.4) — les DTO du service facturation,
 * noms de champs identiques aux records Java :
 *
 * - `DisputeCaseDto`         ← GET  /api/fact/invoices/{id}/disputes
 * - `ContentiousRequestDto`  ← /api/fact/recouvrement/(invoices/{id}/)contentious-requests…
 * - `WriteOffRequestDto`     ← /api/fact/recouvrement/(invoices/{id}/)write-off-requests…
 * - `ApprovalInboxDto`       ← GET  /api/fact/recouvrement/approvals/inbox
 * - `RecouvrementSettingsDto`← GET  /api/fact/recouvrement/settings?paysId=
 *
 * Les montants `BigDecimal` arrivent en nombres JSON, les `OffsetDateTime` en chaînes ISO.
 */

/** OPEN | RESOLVED */
export type DisputeCaseStatus = 'OPEN' | 'RESOLVED' | string;

export interface DisputeCaseDto {
  id:             number;
  invoiceId:      number;
  paysId:         number | null;
  status:         DisputeCaseStatus;
  disputedAmount: number | null;
  currency:       string | null;
  reason:         string | null;
  openedBy:       number | null;
  /** Nom complet (users_ref) de qui a ouvert le litige ; absent sur un ancien serveur. */
  openedByName?:  string | null;
  openedAt:       string | null;
  resolution:     string | null;
  resolvedBy:     number | null;
  resolvedByName?: string | null;
  resolvedAt:     string | null;
}

/** PENDING | APPROVED | REJECTED | CANCELLED */
export type ApprovalRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | string;

/** Côté d'approbation d'un contentieux : responsable régional (RH) ou directeur pays (CD). */
export type ContentiousSide = 'RH' | 'CD';

export interface ContentiousRequestDto {
  id:               number;
  invoiceId:        number;
  invoiceNumber:    string | null;
  paysId:           number | null;
  status:           ApprovalRequestStatus;
  rationale:        string | null;
  dunningEventId:   number | null;
  requestedBy:      number | null;
  requestedByName:  string | null;
  requestedAt:      string | null;
  rhApprovedBy:     number | null;
  rhApprovedByName: string | null;
  rhApprovedAt:     string | null;
  rhNote:           string | null;
  cdApprovedBy:     number | null;
  cdApprovedByName: string | null;
  cdApprovedAt:     string | null;
  cdNote:           string | null;
  rejectedBy:       number | null;
  rejectedByName:   string | null;
  rejectedAt:       string | null;
  rejectedNote:     string | null;
  cancelledAt:      string | null;
  /** Dans la boîte d'approbation : côtés que l'appelant peut encore approuver ; vide ailleurs. */
  actionableSides:  ContentiousSide[] | string[] | null;
}

export interface WriteOffRequestDto {
  id:               number;
  invoiceId:        number;
  invoiceNumber:    string | null;
  paysId:           number | null;
  currency:         string | null;
  amount:           number;
  partial:          boolean;
  status:           ApprovalRequestStatus;
  rationale:        string | null;
  requestedBy:      number | null;
  requestedByName:  string | null;
  requestedAt:      string | null;
  decidedBy:        number | null;
  decidedByName:    string | null;
  decidedAt:        string | null;
  decisionNote:     string | null;
  cancelledAt:      string | null;
  /** Référence de l'enregistrement de perte, une fois approuvée. */
  creditRecordRef:  string | null;
  /** Statut de la créance après la perte — rempli seulement dans la réponse d'une approbation. */
  receivableStatus: string | null;
}

export interface ApprovalInboxDto {
  contentious: ContentiousRequestDto[];
  writeOffs:   WriteOffRequestDto[];
  /** Phase 2 (WP2.3) : demandes de saut d'étape (FACT_APPROVE_DUNNING_OVERRIDE) ; absent en phase 1. */
  overrides?:  DunningOverrideRequestDto[];
}

export interface CreateContentiousRequest { rationale: string; dunningEventId?: number | null; }
export interface CreateWriteOffRequest    { amount: number; rationale: string; }
export interface ApprovalDecisionRequest  { note: string | null; }
export interface OpenDisputeRequest       { reason: string; disputedAmount?: number | null; }

export interface RecouvrementSettingsDto {
  paysId:                    number;
  isoCode:                   string | null;
  agingBounds:               number[];
  manualReceiptThresholdEur: number | null;
  defaultLanguage:           string | null;
  defaults:                  boolean;
  updatedAt:                 string | null;
  updatedBy:                 number | null;
}

/** Statuts de créance (V183) : les quatre premiers suivent la facture, les deux derniers les approbations. */
export type ReceivableStatus = 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'DISPUTED' | 'CONTENTIOUS' | 'WRITTEN_OFF';

/**
 * Une section de la fiche lue à part : `forbidden` quand l'API répond 403 (la section est alors
 * masquée avec une courte note), `failed` pour toute autre erreur.
 */
export interface SectionResult<T> {
  data:      T;
  forbidden: boolean;
  failed:    boolean;
}

// ── Fiche recouvrement : créance et chronologie de relance (backend 40927f2a) ──────

/** `GET /recouvrement/invoices/{id}/receivable` — 404 quand la facture n'a pas de créance. */
export interface ReceivableSummaryDto {
  invoiceId:        number;
  paysId:           number | null;
  status:           ReceivableStatus | string;
  amountTotal:      number | null;
  amountPaid:       number | null;
  amountWrittenOff: number | null;
  amountDue:        number | null;
  currency:         string | null;
  dueDate:          string | null;
  /** `null` pour une créance soldée. */
  agingBucket:      string | null;
  agingLabelFr:     string | null;
  agingLabelEn:     string | null;
  disputeFlag:      boolean | null;
  writtenOffAt:     string | null;
  contentiousAt:    string | null;
}

/** PROPOSED | DONE | SUPERSEDED | OVERRIDDEN (phase 2 : étape sautée sur approbation du Country Director) */
export type DunningEventStatus = 'PROPOSED' | 'DONE' | 'SUPERSEDED' | 'OVERRIDDEN' | string;

/** `GET /recouvrement/invoices/{id}/dunning-events` — le plus récent d'abord. */
export interface DunningEventHistoryDto {
  id:               number;
  invoiceId:        number;
  paysId:           number | null;
  stepCode:         string;
  stepLabelFr:      string | null;
  stepLabelEn:      string | null;
  status:           DunningEventStatus;
  triggerDate:      string | null;
  proposedAt:       string | null;
  ownerRoles:       string | null;
  ownerUserId:      number | null;
  action:           string | null;
  actorUserId:      number | null;
  actorName:        string | null;
  actedAt:          string | null;
  channel:          string | null;
  templateLanguage: string | null;
  emailSubject:     string | null;
  emailBody:        string | null;
  notes:            string | null;
  evidenceRef:      string | null;
  mailOutcome:      string | null;
  recipientsCount:  number | null;
}

// ── Historique des décisions (backend 5a33c28e ; sauts d'étape : lot BG-P2) ───────

/** OVERRIDE : décisions de saut d'étape (phase 2) — un approbateur des seuls sauts n'en reçoit que celles-là. */
export type ApprovalHistoryType = 'CONTENTIOUS' | 'WRITE_OFF' | 'OVERRIDE';

export interface ApprovalHistoryItemDto {
  type:        ApprovalHistoryType | string;
  id:          number;
  invoiceId:   number;
  paysId:      number | null;
  status:      ApprovalRequestStatus;
  decidedAt:   string | null;
  contentious: ContentiousRequestDto | null;
  writeOff:    WriteOffRequestDto | null;
  /** Rempli pour `OVERRIDE`, `null` sinon ; absent d'un ancien serveur. */
  override?:   DunningOverrideRequestDto | null;
}

export interface ApprovalHistoryDto {
  items: ApprovalHistoryItemDto[];
  total: number;
  page:  number;
  size:  number;
}

/** Filtres de `GET /recouvrement/approvals/history` ; dates ISO `yyyy-MM-dd`. */
export interface ApprovalHistoryQuery {
  paysId?: number | null;
  from?:   string | null;
  to?:     string | null;
  page?:   number;
  size?:   number;
}
