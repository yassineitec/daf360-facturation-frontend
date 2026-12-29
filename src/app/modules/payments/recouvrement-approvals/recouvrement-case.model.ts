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
  /** Id utilisateur seulement : le DTO ne porte pas (encore) le nom. */
  openedBy:       number | null;
  openedAt:       string | null;
  resolution:     string | null;
  resolvedBy:     number | null;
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
