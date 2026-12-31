import type { AgingDistribution } from '../payment.model';

/**
 * Indicateurs du recouvrement d'une entité (F.06 phase 2, WP2F.6) — `RecouvrementKpiDto` du service
 * facturation (`GET /api/fact/recouvrement/kpi?paysId&currency&from&to`, FACT_VIEW_RECOUVREMENT_KPI).
 *
 * Montants dans `currency` (demandée, sinon celle de l'entité) ; taux en POURCENT (0-100, 4 décimales),
 * `null` quand le dénominateur est nul. Ancienneté, créances ouvertes, litiges et contentieux : photo du
 * jour (`asOf`) ; taux de perte : la période `periodFrom..periodTo` (défaut 12 mois glissants, 36 au plus).
 */
export interface RecouvrementKpiDto {
  paysId:        number;
  currency:      string;
  /** Au moins un montant converti à un taux approché (provisoire) ou ignoré faute de taux : « ≈ ». */
  fxApproximate: boolean;
  asOf:          string | null;
  periodFrom:    string | null;
  periodTo:      string | null;
  /** Même forme que `GET /recouvrement/aging` : réutilisée par la section d'ancienneté du tableau de bord. */
  aging:         AgingDistribution | null;
  open:          KpiTotals | null;
  dispute:       KpiRate | null;
  contentious:   KpiRate | null;
  writeOff:      KpiWriteOff | null;
  /** Dernière proposition de provision de l'entité ; `null` s'il n'y en a aucune. */
  provision:     KpiProvision | null;
  definitions:   KpiDefinition[];
}

export interface KpiTotals { count: number; amount: number | null; }

/** Part des créances ouvertes dans un état (DISPUTED ou CONTENTIOUS — états exclusifs). */
export interface KpiRate {
  count:        number;
  amount:       number | null;
  /** Reste dû de l'état ÷ reste dû des créances ouvertes × 100. */
  rateByAmount: number | null;
  /** Nombre de l'état ÷ nombre de créances ouvertes × 100. */
  rateByCount:  number | null;
}

/** Pertes APPROUVÉES décidées dans la période ÷ net à payer des factures émises dans la période × 100. */
export interface KpiWriteOff {
  from:             string | null;
  to:               string | null;
  count:            number;
  partialCount:     number;
  amountWrittenOff: number | null;
  invoicedCount:    number;
  amountInvoiced:   number | null;
  rate:             number | null;
}

/** Dernière proposition de provision, montants convertis au taux de fin de sa période. */
export interface KpiProvision {
  runId:                       number;
  period:                      string;
  asOfDate:                    string | null;
  /** PROPOSED (à revoir) ou REVIEWED (revue, figée). */
  status:                      string;
  /** Devise d'origine des totaux de la proposition (celle de l'entité). */
  runCurrency:                 string | null;
  total:                       number | null;
  base:                        number | null;
  /** Provision ÷ base × 100. */
  coverageRate:                number | null;
  lineCount:                   number;
  pendingAccountantValidation: boolean;
  approximate:                 boolean;
  reviewedBy:                  number | null;
  reviewedByName:              string | null;
  reviewedAt:                  string | null;
}

/** Définition d'un indicateur en français et en anglais, fournie par le serveur. */
export interface KpiDefinition {
  code:         string;
  labelFr:      string;
  labelEn:      string;
  definitionFr: string;
  definitionEn: string;
}

/** Les trois exports Excel pour le cabinet comptable (FACT_EXPORT_ACCOUNTING). */
export type AccountingExportKind = 'receipts' | 'writeOffs' | 'provisions';
