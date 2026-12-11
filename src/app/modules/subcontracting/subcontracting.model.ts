import { currencyFractionDigits } from '../../shared/currency-decimals.util';

export interface SousTraitantDto {
  id: number;
  paysId: number;
  name: string;
  contactEmail: string | null;
  contactPhone: string | null;
  taxId: string | null;
  country: string | null;
  isActive: boolean;
  createdAt: string;
  /** Fournisseur associé (V145), facultatif. */
  supplierId: number | null;
  supplierName: string | null;
  contactName?: string | null;
  address?: string | null;
  city?: string | null;
  postalCode?: string | null;
}

export interface OSTDto {
  id: number;
  affaireId: number;
  sousTraitantId: number;
  sousTraitantName: string;
  referenceOst: string;
  perimetre: string;
  montantBudget: number;
  montantRealise: number;
  // Currency-safe conversions to the parent affaire's own currency — for cross-OST KPI
  // sums, since each OST can carry its own `devise`.
  montantBudgetAffaireCcy: number;
  montantRealiseAffaireCcy: number;
  /** Devise des deux montants « AffaireCcy » (devise d'affichage demandée, sinon celle de l'affaire) :
   *  budget au taux de fin du mois en cours, réalisé coût par coût au taux de son mois. */
  convertedCurrency?: string | null;
  /** Au moins un taux provisoire dans les montants convertis : « ≈ ». */
  fxApproximate?: boolean;
  devise: string;
  statut: StStatut;
  alerteDepassementPct: number;
  createdBy: number;
  createdAt: string;
  titre: string | null;
  dateDebut: string | null;
  dateFin: string | null;
  typeContrat: StTypeContrat | null;
  montantPropose: number | null;
  montantValide: number | null;
  currentStepLabel: string | null;
}

export interface CoutSTDto {
  id: number;
  ordreId: number;
  dateCout: string;
  montant: number;
  devise: string;
  justificatifUrl: string | null;
  description: string | null;
  saisiePar: number;
  saisieAt: string;
  /** Facture fournisseur dont le coût est issu (V145) — null pour un coût saisi à la main. */
  costInvoiceId: number | null;
  costInvoiceReference: string | null;
}

/** Facture fournisseur rattachable à un OST. */
export interface LinkableCostInvoiceDto {
  id: number;
  reference: string;
  supplierId: number | null;
  supplierName: string | null;
  supplierInvoiceNumber: string | null;
  invoiceDate: string;
  netAmount: number;
  currency: string;
  status: string;
  matchesSupplier: boolean;
}

/** Le coût ST issu d'une facture fournisseur, vu depuis la facture. */
export interface CostInvoiceOstLinkDto {
  coutId: number;
  ordreId: number;
  referenceOst: string;
  ostStatut: string;
  affaireId: number;
  affaireReference: string;
  affaireIntitule: string | null;
  sousTraitantName: string | null;
  montant: number;
  devise: string;
  dateCout: string;
}

/** OST en cours auquel une facture fournisseur peut être imputée. */
export interface OstCandidateDto {
  ordreId: number;
  referenceOst: string;
  perimetre: string | null;
  affaireId: number;
  affaireReference: string;
  affaireIntitule: string | null;
  sousTraitantName: string | null;
  matchesSupplier: boolean;
}

/** Statuts de facture fournisseur qu'on ne rattache pas (miroir du serveur). */
export const NOT_LINKABLE_INVOICE_STATUSES = ['DRAFT', 'RETURNED', 'REJECTED'];

export interface MarginDto {
  affaireId: number;
  reference: string;
  /** HT des factures émises — la base de la marge. */
  facture: number;
  /** Paiements reçus, pour information. */
  encaisse: number;
  /** Heures Timesheet × coût de base, converties dans `currency`. */
  coutsInternes: number;
  heuresInternes: number;
  /** Heures sans coût enregistré, comptées à 0 dans `coutsInternes`. */
  heuresNonValorisees: number;
  coutsST: number;
  margeBrute: number;
  margeBrutePct: number | null;
  /** Devise des montants : la devise d'affichage demandée, sinon celle de l'affaire. */
  currency: string;
  /** Au moins un taux provisoire dans les montants : « ≈ ». */
  fxApproximate?: boolean;
}

export interface CreateSousTraitantRequest {
  paysId: number;
  name: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
  taxId?: string | null;
  country?: string | null;
  /** Fournisseur associé ; sur une mise à jour, null le détache. */
  supplierId?: number | null;
  contactName?: string | null;
  address?: string | null;
  city?: string | null;
  postalCode?: string | null;
}

export interface CreateCoutSTRequest {
  montant: number;
  dateCout: string;
  devise?: string | null;
  justificatifUrl?: string | null;
  description?: string | null;
}

export type StStatut = 'BROUILLON' | 'VALIDATION_INITIALE' | 'EN_NEGOCIATION' | 'VALIDATION_FINALE'
  | 'CONTRAT_EN_ATTENTE' | 'ACTIVE' | 'SUSPENDUE' | 'REFUSEE' | 'CLOTUREE';
export type StTypeContrat = 'FORFAIT' | 'REGIE' | 'LIVRABLE';

/** Clé i18n du libellé : `SUBCONTRACTING.WF.STATUT.<code>`. */
export const ST_STATUTS: StStatut[] = ['BROUILLON', 'VALIDATION_INITIALE', 'EN_NEGOCIATION', 'VALIDATION_FINALE',
  'CONTRAT_EN_ATTENTE', 'ACTIVE', 'SUSPENDUE', 'REFUSEE', 'CLOTUREE'];

export interface SaveSousTraitanceRequest {
  sousTraitantId: number; titre: string; perimetre: string;
  dateDebut: string; dateFin: string; typeContrat: StTypeContrat;
  montantPropose: number; devise?: string | null; alerteDepassementPct?: number | null;
}
export interface StStepDto {
  id: number; stepOrder: number; roleCode: string; statut: 'EN_ATTENTE' | 'APPROUVE' | 'REFUSE' | 'ANNULE';
  acteurId: number | null; acteurName: string | null; actedAt: string | null; commentaire: string | null;
  noRecipient: boolean;
}
export interface StCircuitDto {
  id: number; phase: 'INITIALE' | 'FINALE'; montant: number; devise: string; montantEur: number;
  statut: 'EN_COURS' | 'APPROUVE' | 'REFUSE'; startedAt: string; closedAt: string | null; steps: StStepDto[];
}
export interface StPropositionDto {
  id: number; emetteur: 'ARX' | 'SOUS_TRAITANT'; montant: number; canal: 'EMAIL' | 'TELEPHONE' | 'AUTRE';
  dateProposition: string; commentaire: string | null;
  issue: 'EN_ATTENTE' | 'CONTRE_PROPOSEE' | 'ACCEPTEE' | 'REFUSEE_DEFINITIVEMENT';
  saisiParName: string | null; createdAt: string;
}
export interface StContratDto {
  id: number; description: string; fileName: string; fileSize: number | null;
  uploadedByName: string | null; uploadedAt: string;
}
export interface OstDetailDto {
  ordre: OSTDto; circuits: StCircuitDto[]; propositions: StPropositionDto[];
  contrat: StContratDto | null; actionableStepId: number | null;
}
export interface AffaireStKpiDto {
  count: number; totalRetenu: number; totalRealise: number; partBudgetPct: number | null; currency: string;
}
export interface OstListDto { ordres: OSTDto[]; kpi: AffaireStKpiDto; }
export interface CreatePropositionRequest {
  emetteur: 'ARX' | 'SOUS_TRAITANT'; montant: number; canal: 'EMAIL' | 'TELEPHONE' | 'AUTRE';
  dateProposition: string; commentaire?: string | null;
}
export interface StPendingApprovalDto {
  stepId: number; ordreId: number; referenceOst: string; titre: string | null;
  affaireId: number; affaireReference: string; sousTraitantName: string | null;
  phase: 'INITIALE' | 'FINALE'; montant: number; devise: string; montantEur: number;
  stepOrder: number; stepCount: number; roleCode: string; submittedAt: string;
}
export interface StApprovalTierDto {
  id: number | null; paysId: number; minAmountEur: number; maxAmountEur: number | null;
  isActive: boolean; roles: string[];
}

export function ostBudgetPct(ost: OSTDto): number {
  if (!ost.montantBudget) return 0;
  return Math.min(100, (ost.montantRealise / ost.montantBudget) * 100);
}

export function ostIsOver(ost: OSTDto): boolean {
  if (!ost.montantBudget || ost.alerteDepassementPct == null) return false;
  return ost.montantRealise > ost.montantBudget * (1 + ost.alerteDepassementPct / 100);
}

export function fmtAmt(v: number | null, devise = 'EUR'): string {
  if (v == null) return '—';
  try {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency', currency: devise,
    }).format(v);
  } catch {
    const digits = currencyFractionDigits(devise);
    return `${v.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${devise}`;
  }
}

/** Pourcentage au format français (« 0,6 % »), même convention `fr-FR` que {@link fmtAmt}. */
export function fmtPct(v: number | null, digits = 1): string {
  if (v == null) return '—';
  return `${v.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`;
}
