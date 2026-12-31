/**
 * Encaissements manuels (F.06 WP1F.3) — miroir des DTO du service facturation
 * (`ReceiptChannel`, `PendingReceiptDto`, champs WP1.6 de `PaymentResponseDto` / `RecordPaymentRequest`).
 */

/** Canal d'un encaissement (`payments.channel`, V185). */
export type ReceiptChannel = 'SWIFT_INTL' | 'DOMESTIC_WIRE' | 'CHEQUE' | 'OTHER';

export const RECEIPT_CHANNELS: readonly ReceiptChannel[] = ['SWIFT_INTL', 'DOMESTIC_WIRE', 'CHEQUE', 'OTHER'];

/**
 * Statut de validation d'un encaissement. `PENDING_VALIDATION` (saisie manuelle au-dessus du
 * seuil de l'entité) et `REJECTED` ne comptent dans aucun total ; `null` = ligne d'avant WP1.6,
 * comptée comme validée (même règle que `PaymentResponseDto.counted()` côté serveur).
 */
export type ReceiptValidationStatus = 'VALIDATED' | 'PENDING_VALIDATION' | 'REJECTED';

/** Champs WP1.6 que portent les encaissements listés (facture, affaire). Tous facultatifs : les
 *  anciens appelants et les tests n'en connaissent aucun. */
export interface ReceiptFields {
  channel?:           ReceiptChannel | string | null;
  mt103Reference?:    string | null;
  wireDetails?:       string | null;
  chequeNumber?:      string | null;
  chequeBank?:        string | null;
  chequeDate?:        string | null;
  sourceDocumentRef?: string | null;
  hasSourceDocument?: boolean;
  validationStatus?:  ReceiptValidationStatus | string | null;
  validatedBy?:       number | null;
  validatedAt?:       string | null;
  validationNote?:    string | null;
}

/** Détails de canal envoyés avec `POST /invoices/{id}/payment` et `PUT /payments/{id}`. */
export interface ReceiptChannelDetails {
  channel?:           ReceiptChannel | null;
  mt103Reference?:    string | null;
  wireDetails?:       string | null;
  chequeNumber?:      string | null;
  chequeBank?:        string | null;
  chequeDate?:        string | null;
  sourceDocumentRef?: string | null;
}

/** `GET /recouvrement/receipts/pending` (et réponse de validate / reject / document). */
export interface PendingReceiptDto {
  paymentId:         number;
  invoiceId:         number;
  invoiceNumber:     string | null;
  paysId:            number | null;
  paymentDate:       string | null;
  amountLocal:       number | null;
  currency:          string | null;
  paymentMethod:     string | null;
  channel:           ReceiptChannel | string | null;
  bankReference:     string | null;
  mt103Reference:    string | null;
  wireDetails:       string | null;
  chequeNumber:      string | null;
  chequeBank:        string | null;
  chequeDate:        string | null;
  sourceDocumentRef: string | null;
  hasSourceDocument: boolean;
  notes:             string | null;
  recordedBy:        number | null;
  recordedAt:        string | null;
  validationStatus:  ReceiptValidationStatus | string | null;
  validatedBy:       number | null;
  validatedAt:       string | null;
  validationNote:    string | null;
  /** Nom du client de la facture (backend round 2) ; absent sur un backend plus ancien. */
  clientNom?:        string | null;
  /** Nom de l'auteur de la saisie, résolu côté serveur ; absent sur un backend plus ancien. */
  recordedByName?:   string | null;
}

/** Limites de saisie (`RecordPaymentRequest`, `ReceiptDecisionRequest`). */
export const RECEIPT_LIMITS = {
  mt103Reference:    100,
  wireDetails:       500,
  chequeNumber:      50,
  chequeBank:        150,
  sourceDocumentRef: 500,
  note:              500,
  /** `spring.servlet.multipart.max-file-size`. */
  fileMb:            10,
} as const;
