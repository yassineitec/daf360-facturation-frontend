/**
 * Provisions des créances (F.06 phase 2, WP2F.2) — miroir exact des DTO du service facturation
 * `modules/payments/recouvrement/provision` :
 *
 * - `ProvisionRatesDto`              ← GET  /recouvrement/provisions/rates?paysId=
 * - `ProvisionRateChangeRequestDto`  ← PUT  /recouvrement/provisions/rates/{paysId}, GET …/rate-requests,
 *                                      POST …/rate-requests/{id}/approve|reject|cancel
 * - `ProvisionRunDto`                ← GET  /recouvrement/provisions/periods, POST …/review
 * - `ProvisionSnapshotDto`           ← GET  /recouvrement/provisions/snapshot?paysId&period&bucket&page&size
 * - `ProvisionRunResult`             ← POST /recouvrement/provisions/run?paysId&period (409 = période revue, figée)
 *
 * Taux en POURCENT (0..100, 4 décimales au plus). Les `BigDecimal` arrivent en nombres JSON, les
 * dates `LocalDate` en `AAAA-MM-JJ` et les `OffsetDateTime` en chaînes ISO.
 */

/** PROPOSED (recalculable) → REVIEWED (revue du Finance Manager, figée). */
export type ProvisionRunStatus = 'PROPOSED' | 'REVIEWED';

/** Une tranche de provision : bornes en jours de retard (incluses ; `maxDays` null = ouverte), taux en %. */
export interface ProvisionRate {
  code:      string;
  sortOrder: number;
  minDays:   number;
  maxDays:   number | null;
  rate:      number;
}

export interface ProvisionRatesDto {
  paysId:                      number;
  /** Taux « en attente de validation par l'expert-comptable ». */
  pendingAccountantValidation: boolean;
  rates:                       ProvisionRate[];
  /** Vrai si l'entité n'a jamais eu de taux enregistrés (valeurs DEC5 appliquées). */
  defaults:                    boolean;
  updatedAt:                   string | null;
  updatedBy:                   number | null;
  /** La demande de changement en attente, s'il y en a une (une seule par entité). */
  pendingRequest:              ProvisionRateChangeRequestDto | null;
}

/** PENDING | APPROVED | REJECTED | CANCELLED */
export type ProvisionRateRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ProvisionRateChangeRequestDto {
  id:                        number;
  paysId:                    number;
  status:                    ProvisionRateRequestStatus | string;
  /** Code de tranche → taux en %. */
  proposedRates:             Record<string, number> | null;
  proposedPendingValidation: boolean;
  previousRates:             Record<string, number> | null;
  previousPendingValidation: boolean | null;
  rationale:                 string | null;
  requestedBy:               number | null;
  requestedByName:           string | null;
  requestedAt:               string | null;
  decidedBy:                 number | null;
  decidedByName:             string | null;
  decidedAt:                 string | null;
  decisionNote:              string | null;
  cancelledAt:               string | null;
}

/** `PUT /recouvrement/provisions/rates/{paysId}` — les 7 tranches, le drapeau, une justification (≥ 20 car.). */
export interface CreateProvisionRateChangeRequest {
  rates:                       Record<string, number>;
  pendingAccountantValidation: boolean;
  rationale:                   string;
}

/** En-tête d'une proposition (entité × période `AAAA-MM`). Montants en devise de l'entité. */
export interface ProvisionRunDto {
  id:                          number;
  paysId:                      number;
  period:                      string;
  asOfDate:                    string | null;
  status:                      ProvisionRunStatus | string;
  currency:                    string | null;
  totalBaseEntity:             number | null;
  totalProvisionEntity:        number | null;
  /** Un taux de change manquait ou était provisoire : totaux approchés. */
  approximate:                 boolean;
  lineCount:                   number;
  ratesApplied:                Record<string, number> | null;
  pendingAccountantValidation: boolean;
  computedAt:                  string | null;
  computedBy:                  number | null;
  reviewedBy:                  number | null;
  reviewedByName:              string | null;
  reviewedAt:                  string | null;
  reviewNote:                  string | null;
}

/** Total d'une tranche de LIGNE (les 7 tranches puis CONTENTIOUS et WRITTEN_OFF, zéros compris). */
export interface ProvisionBucketTotal {
  bucketCode:            string;
  /** Taux de la tranche ; `null` pour CONTENTIOUS / WRITTEN_OFF (taux de leur tranche d'âge). */
  rate:                  number | null;
  lineCount:             number;
  baseAmountEntity:      number | null;
  provisionAmountEntity: number | null;
}

/** Une ligne de proposition (une créance). Montants dans la devise de la créance, puis de l'entité. */
export interface ProvisionLine {
  id:                    number;
  invoiceId:             number;
  invoiceNumber:         string | null;
  receivableStatus:      string | null;
  /** Tranche de la ligne : tranche d'âge, ou CONTENTIOUS / WRITTEN_OFF. */
  bucketCode:            string;
  /** Tranche d'âge, toujours (le taux appliqué est le sien). */
  ageBucketCode:         string | null;
  daysPastDue:           number;
  currency:              string | null;
  baseAmount:            number | null;
  rate:                  number | null;
  provisionAmount:       number | null;
  baseAmountEntity:      number | null;
  provisionAmountEntity: number | null;
}

export interface ProvisionSnapshotDto {
  run:        ProvisionRunDto;
  totals:     ProvisionBucketTotal[];
  lines:      ProvisionLine[];
  page:       number;
  size:       number;
  totalLines: number;
}

/** Réponse de `POST …/run` ; le 409 (période revue) porte le même corps avec `outcome = FROZEN` et `message`. */
export interface ProvisionRunResult {
  outcome:  'COMPUTED' | 'FROZEN' | string;
  created:  boolean;
  run:      ProvisionRunDto;
  message?: string | null;
}

export interface ProvisionSnapshotQuery {
  paysId?: number | null;
  period?: string | null;
  bucket?: string | null;
  page?:   number;
  size?:   number;
}
