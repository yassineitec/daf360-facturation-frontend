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
  /** Pays (pays_ref, V151) ; `country` porte son libelle, ou l'ancien texte libre a defaut. */
  countryId?: number | null;
  /** Type (V165), comme le type de client : externe au groupe ou entité du groupe. */
  stType?: StType | null;
  /** Devise (V167) : code de la liste CURRENCY de l'admin (EUR, TND…). */
  currency?: string | null;
}

export type StType = 'THIRD_PARTY' | 'INTER_COMPANY';

/** GET /sous-traitants/filtres : affaires et dates de facture d'un sous-traitant, pour les
 *  filtres « Affaire » et « Période (date de facture) » de l'onglet Sous-traitants. */
export interface StFiltreIndexDto {
  sousTraitantId: number;
  affaires: { affaireId: number; reference: string | null; intitule: string | null }[];
  /** `YYYY-MM-DD`, triées. */
  factureDates: string[];
}

/** Contact d'un sous-traitant (V151), calque sur les contacts client. */
export interface StContactDto {
  id: number;
  sousTraitantId: number;
  fullName: string;
  fonction: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
  isActive: boolean;
  notes: string | null;
  /** Sous-traitances qui designent ce contact. */
  ordreCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SaveStContactRequest {
  fullName: string;
  fonction?: string | null;
  email?: string | null;
  phone?: string | null;
  /** null = ne pas toucher au drapeau principal. */
  isPrimary?: boolean | null;
  notes?: string | null;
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
  /** Contact du sous-traitant designe sur la sous-traitance (V151). */
  contactId?: number | null;
  contactName?: string | null;
  /** Type du sous-traitant (V165) : 3rd ou Interco. */
  sousTraitantType?: StType | null;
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
  /** Situation validée dont le coût est issu (chantier 2) — non supprimable à la main. */
  situationId?: number | null;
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
  /** Pays (pays_ref.id) ; toujours envoye, null = aucun pays. */
  countryId?: number | null;
  /** Contacts crees avec la fiche (creation seulement). */
  contacts?: SaveStContactRequest[];
  /** THIRD_PARTY ou INTER_COMPANY ; toujours envoyé par l'assistant. */
  stType?: StType | null;
  /** Code de la liste CURRENCY de l'admin ; null = inchangé en modification. */
  currency?: string | null;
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
  /** Montant demandé par le sous-traitant, facultatif à la création (null = pas encore de demande) ;
   *  en modification, null = inchangé. */
  montantPropose: number | null; devise?: string | null; alerteDepassementPct?: number | null;
  /** Contact du sous-traitant (facultatif). */
  contactId?: number | null;
}
export interface StStepDto {
  id: number; stepOrder: number; roleCode: string; statut: 'EN_ATTENTE' | 'APPROUVE' | 'REFUSE' | 'ANNULE';
  acteurId: number | null; acteurName: string | null; actedAt: string | null; commentaire: string | null;
  noRecipient: boolean;
}
/** NEGOCIATION : validation d'une proposition du sous-traitant (un circuit par tour). */
export type StCircuitPhase = 'INITIALE' | 'FINALE' | 'AVENANT' | 'NEGOCIATION';
export interface StCircuitDto {
  id: number; phase: StCircuitPhase; montant: number; devise: string; montantEur: number;
  statut: 'EN_COURS' | 'APPROUVE' | 'REFUSE'; startedAt: string; closedAt: string | null; steps: StStepDto[];
  /** Phase AVENANT : l'avenant et son numéro. */
  avenantId?: number | null; avenantNumero?: number | null;
  /** Phase NEGOCIATION : le tour validé et son numéro. */
  tourId?: number | null; tourNumero?: number | null;
}
export type StCanal = 'EMAIL' | 'TELEPHONE' | 'AUTRE';
export type StTourReponse = 'ACCEPTE' | 'REFUSE' | 'CONTRE_PROPOSE';
export type StTourDecision = 'ACCEPTE' | 'REFUSE' | 'RELANCE';
/** Partie à la négociation : celle qui propose (initiateur) ou qui relance. */
export type StPartie = 'SOUS_TRAITANT' | 'ARX';
export type StTourIssue = 'EN_COURS' | 'ACCEPTEE' | 'REFUSEE' | 'RELANCEE';
/** Un tour de négociation : proposition de l'initiateur → réponse de l'autre partie → suite donnée
 *  à une contre-proposition (accepter, refuser, relancer) → issue. */
export interface StNegociationTourDto {
  id: number; numero: number; initiateur: StPartie;
  offreMontant: number; offreDate: string; offreCanal: StCanal | null; offreCommentaire: string | null;
  offreParName: string | null; offreAt: string;
  reponse: StTourReponse | null; contreMontant: number | null; reponseDate: string | null; reponseCanal: StCanal | null;
  reponseCommentaire: string | null; reponseParName: string | null; reponseAt: string | null;
  decision: StTourDecision | null; decisionCommentaire: string | null; decisionParName: string | null; decisionAt: string | null;
  issue: StTourIssue; montantRetenu: number | null;
}
export interface UpdateOffreRequest { montant: number; date: string; canal?: StCanal | null; commentaire?: string | null; }
export interface ReponseTourRequest {
  reponse: StTourReponse; contreMontant?: number | null; date: string; canal?: StCanal | null; commentaire?: string | null;
}
export interface DecisionTourRequest {
  decision: StTourDecision; commentaire?: string | null;
  /** Obligatoire pour RELANCE : initiateur du tour suivant. */
  relancePar?: StPartie | null;
  nouvelleOffre?: UpdateOffreRequest | null;
}
export interface StContratDto {
  id: number; description: string; fileName: string; fileSize: number | null;
  uploadedByName: string | null; uploadedAt: string;
}
export interface OstDetailDto {
  ordre: OSTDto; circuits: StCircuitDto[]; tours: StNegociationTourDto[];
  contrat: StContratDto | null; actionableStepId: number | null;
}
export interface AffaireStKpiDto {
  count: number; totalRetenu: number; totalRealise: number; partBudgetPct: number | null; currency: string;
  /** Budget de l'affaire, base de `partBudgetPct` — la part est recalculée sur les ordres filtrés. */
  budgetAffaire?: number | null;
}
export interface OstListDto { ordres: OSTDto[]; kpi: AffaireStKpiDto; }
export interface StPendingApprovalDto {
  stepId: number; ordreId: number; referenceOst: string; titre: string | null;
  affaireId: number; affaireReference: string; sousTraitantName: string | null;
  phase: StCircuitPhase; montant: number; devise: string; montantEur: number;
  stepOrder: number; stepCount: number; roleCode: string; submittedAt: string;
  avenantId?: number | null; avenantNumero?: number | null;
  /** Phase NEGOCIATION : le tour dont la proposition est à valider. */
  tourId?: number | null; tourNumero?: number | null;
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

// ── Chantier 2 : paramétrage, situations, budget, avenants ─────────────────

export type StSituationStatut = 'BROUILLON' | 'EN_VALIDATION' | 'REFUSEE' | 'VALIDEE' | 'EN_ATTENTE_PAIEMENT' | 'PAYEE';
export type StAvenantStatut = 'BROUILLON' | 'EN_VALIDATION' | 'APPROUVE' | 'REFUSE';

export interface StTarifLigneDto {
  id: number; typeLigne: 'POSITION' | 'LIVRABLE'; libelle: string; unite: string | null; tarif: number;
  quantitePrevue: number | null; ordreAffichage: number; isActive: boolean;
  /** Utilisée par une situation : tarif et unité figés, désactivation seulement. */
  used: boolean;
}
export interface SaveStTarifLigneRequest {
  libelle: string; unite?: string | null; tarif: number; quantitePrevue?: number | null;
  ordreAffichage?: number | null; isActive?: boolean | null;
}
export interface StSituationLigneDto {
  id: number; tarifLigneId: number | null; libelle: string; unite: string | null;
  tarif: number; quantite: number; montant: number;
}
export interface StSituationVersionDto {
  id: number; numero: number; evenement: 'SOUMISSION' | 'REFUS'; snapshotJson: string;
  motif: string | null; createdByName: string | null; createdAt: string;
}
export interface StSituationDto {
  id: number; ordreId: number;
  /** Mois de rattachement (1er du mois de dateFin) : taux du mois, coût réel, P&L. */
  periode: string;
  /** Période couverte, bornes incluses (V166). */
  dateDebut: string; dateFin: string;
  statut: StSituationStatut;
  pctAvancement: number | null; montantInitial: number;
  modeValidation: 'MONTANT' | 'POURCENTAGE' | null; pctValide: number | null; montantValide: number | null;
  motifRefus: string | null; budgetReference: number | null;
  factureNumero: string | null; factureDate: string | null; factureMontant: number | null; factureFileName: string | null;
  datePaiement: string | null; referencePaiement: string | null;
  validatedByName: string | null; validatedAt: string | null; createdByName: string | null; createdAt: string;
  version: number; lignes: StSituationLigneDto[]; versions: StSituationVersionDto[];
}
/** Onglet « Factures » de la fiche sous-traitant : facture déposée sur une situation
 *  (GET /sous-traitants/{id}/factures). Montants dans la devise de la sous-traitance. */
export interface StFactureDto {
  situationId: number;
  ordreId: number; referenceOst: string; ordreTitre: string | null;
  affaireId: number; affaireReference: string | null; affaireIntitule: string | null;
  factureNumero: string; factureDate: string | null; factureMontant: number | null; factureFileName: string | null;
  devise: string;
  dateDebut: string | null; dateFin: string | null;
  situationStatut: StSituationStatut; montantValide: number | null;
  datePaiement: string | null; referencePaiement: string | null;
  /** Devise d'affichage : montants convertis au taux moyen du mois de la situation. */
  currency: string;
  factureMontantConverti: number | null; montantValideConverti: number | null;
  fxApproximate: boolean;
  /** Taux du mois manquant : montants convertis null. */
  missingFx: boolean;
}
export interface SaveStSituationRequest {
  /** Période couverte (`YYYY-MM-DD`, bornes incluses) ; le serveur rattache la ligne au mois de dateFin. */
  dateDebut: string;
  dateFin: string;
  /** Forfait. */
  pctAvancement?: number | null;
  /** Régie / livrable : quantité par ligne de paramétrage active. */
  lignes?: { tarifLigneId: number; quantite: number }[];
}
export interface ValidateStSituationRequest {
  mode: 'MONTANT' | 'POURCENTAGE'; montant?: number | null; pourcentage?: number | null;
}
export interface PayStSituationRequest { datePaiement: string; referencePaiement?: string | null; }
export interface StBudgetHistoryDto { numero: number | null; date: string | null; montant: number; motif: string | null; }
export interface StBudgetDto {
  devise: string; budgetEnVigueur: number; budgetInitial: number; montantFacture: number;
  montantValide: number; montantPaye: number; resteAFacturer: number; resteAPayer: number;
  pctAvancement: number | null; historique: StBudgetHistoryDto[];
}
export interface StAvenantDto {
  id: number; ordreId: number; numero: number; dateAvenant: string; ancienMontant: number; nouveauMontant: number;
  motif: string; statut: StAvenantStatut; createdByName: string | null; createdAt: string; decidedAt: string | null;
}
export interface SaveStAvenantRequest { dateAvenant: string; nouveauMontant: number; motif: string; }

// ── Chantier 3 : synthèse des sous-traitants ───────────────────────────────

export interface StSyntheseMontantsDto {
  budget: number; valide: number; paye: number; resteAFacturer: number; resteAPayer: number; pctAvancement: number | null;
}
export interface StSyntheseOrdreDto {
  ordreId: number; referenceOst: string; titre: string | null; statut: StStatut; typeContrat: StTypeContrat | null;
  /** `missingFx` : taux de change manquant — `montants` null, exclus des totaux. */
  devise: string; montants: StSyntheseMontantsDto | null; missingFx: boolean;
}
export interface StSyntheseAffaireDto {
  affaireId: number; affaireReference: string | null; affaireIntitule: string | null;
  montants: StSyntheseMontantsDto; ordres: StSyntheseOrdreDto[];
  /** Au moins une sous-traitance de l'affaire sans taux de change (exclue des montants). */
  missingFx: boolean;
}
export interface StSyntheseLigneDto {
  sousTraitantId: number; name: string; paysId: number; isActive: boolean;
  nbAffaires: number; nbSousTraitances: number; montants: StSyntheseMontantsDto;
  /** Au moins une sous-traitance sans taux de change (exclue des montants). */
  missingFx: boolean;
}
export interface StSyntheseDto {
  currency: string; fxApproximate: boolean; sousTraitants: StSyntheseLigneDto[]; total: StSyntheseMontantsDto;
  /** Références des sous-traitances exclues faute de taux de change. */
  missingFxOrdres: string[];
}
export interface StSyntheseDetailDto {
  sousTraitantId: number; name: string; currency: string; fxApproximate: boolean;
  affaires: StSyntheseAffaireDto[]; total: StSyntheseMontantsDto;
  /** Références des sous-traitances exclues faute de taux de change. */
  missingFxOrdres: string[];
}

/** Aperçu d'une situation au forfait (le serveur recalcule) : budget × % / 100, 3 décimales. */
export function forfaitAmount(budget: number, pct: number | null): number {
  if (!pct || !budget) return 0;
  return Math.round(budget * pct * 10) / 1000;
}

/** Aperçu d'une situation régie / livrable : Σ quantité × tarif, 3 décimales. */
export function linesAmount(lines: { quantite: number | null; tarif: number }[]): number {
  const total = lines.reduce((s, l) => s + Math.round((Number(l.quantite) || 0) * l.tarif * 1000) / 1000, 0);
  return Math.round(total * 1000) / 1000;
}

/** `<input type="month">` (`YYYY-MM`) → période (`YYYY-MM-01`). */
export function monthToPeriode(month: string): string { return `${month}-01`; }
export function periodeToMonth(periode: string): string { return periode.slice(0, 7); }

/** Période d'une ligne de facturation : « 15/03/2026 → 12/04/2026 » (V166). Sans dates : le mois entier. */
export function situationPeriodLabel(s: { periode: string; dateDebut?: string | null; dateFin?: string | null }): string {
  const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const from = s.dateDebut ?? s.periode;
  let to = s.dateFin;
  if (!to) {
    const [y, m] = s.periode.split('-').map(Number);
    to = `${s.periode.slice(0, 7)}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  }
  return `${fr(from)} → ${fr(to)}`;
}

/** Situation soumise (EN_VALIDATION) — onglet « Sous-traitance » de /finance/cost/approval.
 *  Montants dans la devise de la sous-traitance ; budget et cumul validé pour l'aperçu (RG-12). */
export interface StPendingSituationDto {
  id: number; ordreId: number; referenceOst: string; titre: string | null;
  affaireId: number; affaireReference: string; sousTraitantName: string | null;
  typeContrat: string | null; ordreStatut: string;
  periode: string; dateDebut: string; dateFin: string; pctAvancement: number | null; montantInitial: number;
  montantBudget: number; cumulValide: number; devise: string;
  createdByName: string | null; submittedAt: string | null;
}
