/**
 * Plans de paiement (F.06 phase 2, WP2F.3) — miroir exact des DTO du service facturation
 * `modules/payments/recouvrement/plan` (PaymentPlanDto, CreatePaymentPlanRequest,
 * CancelPaymentPlanRequest) :
 *
 * - GET  /recouvrement/invoices/{invoiceId}/payment-plans   historique de la facture (plus récent d'abord)
 * - POST /recouvrement/invoices/{invoiceId}/payment-plans   consigner un plan (FACT_MANAGE_PAYMENT_PLAN)
 * - GET  /recouvrement/payment-plans/{id}
 * - POST /recouvrement/payment-plans/{id}/cancel            motif obligatoire (FACT_MANAGE_PAYMENT_PLAN)
 * - GET  /recouvrement/payment-plans?paysId=&status=        plans d'UNE entité
 *
 * Montants dans la devise de la facture. Les encaissements VALIDÉS sont affectés aux échéances par
 * le serveur (dans l'ordre), à chaque recalcul de la créance.
 */

/** ACTIVE (relance suspendue) → COMPLETED (tout payé) | BROKEN (échéance manquée) | CANCELLED. */
export type PaymentPlanStatus = 'ACTIVE' | 'COMPLETED' | 'BROKEN' | 'CANCELLED';

/** PLANNED → PAID (affectation) ou MISSED (échéance + grâce dépassées, passage quotidien). */
export type InstalmentStatus = 'PLANNED' | 'PAID' | 'MISSED';

export interface PaymentPlanInstalmentDto {
  id:         number;
  seq:        number;
  /** `AAAA-MM-JJ`. */
  dueDate:    string;
  amount:     number;
  /** Part déjà affectée (peut être partielle sur une échéance PLANNED). */
  paidAmount: number | null;
  status:     InstalmentStatus | string;
  paidAt:     string | null;
  missedAt:   string | null;
}

export interface PaymentPlanDto {
  id:              number;
  invoiceId:       number;
  invoiceNumber:   string | null;
  paysId:          number | null;
  currency:        string | null;
  /** Le reste dû de la créance à la création. */
  totalAmount:     number | null;
  /** Somme affectée aux échéances. */
  allocatedAmount: number | null;
  remainingAmount: number | null;
  status:          PaymentPlanStatus | string;
  /** Palier de relance courant à la création (repris en cas d'échéance manquée / d'annulation). */
  stepAtCreation:  string | null;
  graceDays:       number;
  notes:           string | null;
  createdBy:       number | null;
  createdByName:   string | null;
  createdAt:       string | null;
  completedAt:     string | null;
  brokenAt:        string | null;
  cancelledAt:     string | null;
  cancelledBy:     number | null;
  cancelReason:    string | null;
  /** Palier reproposé à la rupture / à l'annulation, et le jour de la reprise. */
  resumeStepCode:  string | null;
  resumedOn:       string | null;
  resumeEventId:   number | null;
  instalments:     PaymentPlanInstalmentDto[];
}

/** `POST …/payment-plans` — échéances (date, montant) dont la somme = reste dû ; note facultative. */
export interface CreatePaymentPlanRequest {
  instalments: { dueDate: string; amount: number }[];
  notes?:      string | null;
}
