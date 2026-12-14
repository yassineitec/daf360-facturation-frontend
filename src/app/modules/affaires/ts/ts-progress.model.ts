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
}
