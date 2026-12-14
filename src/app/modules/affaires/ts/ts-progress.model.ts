import { WipHoursDiagnostics, WipTmHourDto } from '../wip/wip.model';

// Field-for-field match of the new TsProgressBillingController DTOs — mirrors
// ../wip/wip.model.ts's WipTauxDto exactly, scoped by tsId instead of affaireId.

export type TsTauxStatut = 'EN_ATTENTE' | 'VALIDE' | 'REFUSE';

export interface TsTauxDto {
  id: number;
  tsId: number;
  periodDateFrom: string;
  periodDateTo: string;
  tauxPrecedent: number;
  tauxSaisi: number;
  montantIncremental: number;
  commentaire: string | null;
  statut: TsTauxStatut;
  submittedBy: number;
  submittedAt: string;
  validatedBy: number | null;
  validatedAt: string | null;
  motifRefus: string | null;
  billingLineId: number | null;
  /** Suppression logique (is_deleted) ; deletedAt / deletedBy renseignés seulement dans
   * `getDeletedTauxHistory`. */
  deleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: number | null;
}

/** One row of the TS WIP tab's selector list — every INTEGRE/FACTURE TS of the affaire, with
 * its cumulative declared progress. Mirrors the backend's TsProgressSummaryDto. */
export interface TsProgressSummaryDto {
  tsId: number;
  referenceTs: string;
  intitule: string;
  montantEstime: number;
  devise: string;
  statut: 'INTEGRE' | 'FACTURE';
  cumulTauxValide: number;
  cumulMontantValide: number;
  remainingMontant: number;
  /** Mois « YYYY-MM » d'intégration au budget (sinon de création) : mois de conversion du montant
   *  estimé, comme la tuile TS de la fiche affaire. Absent sur un ancien serveur. */
  fxMonth?: string | null;
  /** FORFAIT | REGIE (V149) ; null/absent = TS antérieur, traité comme un forfait. En régie,
   *  cumulMontantValide = montant facturé, cumulTauxValide = sa part de l'enveloppe et
   *  remainingMontant peut être négatif (dépassement signalé, pas bloqué). */
  billingMode?: 'FORFAIT' | 'REGIE' | null;
  /** Régie : heures portées par les lignes WIP du TS. */
  hoursInWip?: number | null;
  /** Dates du TS — bornes du calendrier en régie. */
  dateDebut?: string | null;
  dateFin?: string | null;
}

/** `TsRegieWipPreviewDto.java` — WIP calculé d'un TS en régie sur une période. */
export interface TsRegieWipPreview {
  /** La période réellement retenue : celle demandée, ramenée aux dates du TS. */
  dateFrom: string;
  dateTo: string;
  totalCost: number;
  totalSell: number;
  hours: WipTmHourDto[];
  carriedForwardAmount: number;
  carriedForwardFromLineId: number | null;
  montantEstime: number;
  /** Lignes du TS non annulées (en attente ou facturées). */
  engagedAmount: number;
  /** engagé + ce calcul + reliquat > enveloppe — alerte seulement. */
  overBudget: boolean;
  /** Heures trouvées / écartées et état du timesheet. */
  diagnostics?: WipHoursDiagnostics | null;
}

/** `TsRegieWipLineDto.java` — une ligne WIP d'un TS en régie. */
export interface TsRegieWipLine {
  id: number;
  tsId: number;
  periodDateFrom: string;
  periodDateTo: string;
  /** Calculé tant que le client n'a pas répondu, puis le montant qu'il a confirmé. */
  montantHt: number;
  /** Coût des heures. */
  wipAmount: number | null;
  hours: number;
  devise: string;
  statut: string;
  clientApprovedAmount: number | null;
  wipCarriedForward: number | null;
  carriedForwardFromLineId: number | null;
  clientNotifiedAt: string | null;
  dfMotif: string | null;
  invoiceId: number | null;
  createdAt: string;
}
