import type { ReceiptFields } from '../payments/recouvrement-receipts/receipt.model';
export interface PageResponse<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  size: number;
  number: number;
}

export type AffaireStatut = 'EN_COURS' | 'SUSPENDUE' | 'CLOTUREE' | 'ARCHIVEE';
/**
 * `affaires.type_affaire`, as CK_Affaire_Type actually allows it. The old union
 * ('FORFAIT' | 'REGIE' | 'LUMP_SUM') listed two codes the database rejects and omitted the
 * two it uses most — the constraint lives only in the DB, so nothing here ever caught it.
 */
export type AffaireType    = 'LUMP_SUM' | 'MILESTONE' | 'TIME_AND_MATERIALS';
export type TsStatut       = 'CREATED' | 'VALID_TECHNIQUE' | 'VALID_COMMERCIALE' | 'INTEGRE' | 'FACTURE' | 'ANNULE';

/**
 * Ligne de facture vue depuis l'affaire.
 *
 * L'endpoint `/invoices` renvoie déjà `InvoiceResponseDto` en entier : les champs
 * ajoutés ici étaient donc **déjà sur le réseau**, simplement non déclarés, donc
 * invisibles. Ils portent l'essentiel de ce qu'on vient chercher en ouvrant une
 * facture : à qui, sur quelle période, quel HT et quelle TVA, où elle en est de son
 * parcours (soumise → émise → envoyée), et pourquoi s'il y a un avoir ou un litige.
 */
export interface AffaireInvoiceItem {
  id:            number;
  invoiceNumber: string | null;
  invoiceType:   string | null;
  /** Code de la liste configurable INVOICE_TYPE (STANDARD, ACOMPTE…) — le « type de
   * facture » métier ; `invoiceType` n'est que le marqueur INVOICE / CREDIT_NOTE. */
  invoiceTypeCode?: string | null;
  montantTtc:    number | null;
  devise:        string | null;
  statut:        string | null;
  dateEmission:  string | null;
  dateEcheance:  string | null;

  // ── Ajoutés : déjà servis par l'API, jamais affichés ──────────────────────
  clientNom?:          string | null;
  billingMode?:        string | null;
  montantHt?:          number | null;
  montantTva?:         number | null;
  /** Période couverte — porteuse de sens pour une situation ou un acompte. */
  periodFrom?:         string | null;
  periodTo?:           string | null;
  /** Taux d'avancement facturé (mode AV). */
  progressPct?:        number | null;
  submittedAt?:        string | null;
  sentAt?:             string | null;
  /** Renseigné sur un avoir : sans lui, un avoir est un montant négatif sans raison. */
  creditNoteReason?:   string | null;
  linkedInvoiceId?:    number | null;
  disputeOpenedAt?:    string | null;
  disputeResolvedAt?:  string | null;
  notes?:              string | null;
  /** Suppression logique (V129) — vrai uniquement dans getDeletedInvoices() : brouillon
   * supprimé, gardé en archive (lecture seule, sans restauration). */
  deleted?:            boolean;
  deletedAt?:          string | null;
  deletedBy?:          number | null;
}

// ── Graphiques de la vue d'ensemble (backend AffaireChartsDto) ─────────────
//
// Sur toute l'étendue avec les TS, la somme des trois statuts WIP = la tuile WIP de /kpis,
// et la somme des paiements = kpis.ca. Les `opening*` portent ce qui précède `from`, pour
// la vue « cumulé » qui compte depuis l'origine de l'affaire.

export type ChartGranularity = 'MONTH' | 'QUARTER' | 'YEAR';
export type ChartWipStatus   = 'PENDING' | 'INVOICED' | 'REJECTED';

export interface ChartWipAmounts {
  pending:  number;
  invoiced: number;
  rejected: number;
}

export interface AffaireChartBucket {
  /** « 2026-03 », « 2026-Q1 » ou « 2026 ». */
  key:          string;
  start:        string;
  end:          string;
  /** Factures émises dans la période, TTC — le graphique « Facturation » d'origine. */
  invoiced:     number;
  invoiceCount: number;
  wip:          ChartWipAmounts;
  payments:     number;
  paymentCount: number;
  /** Part des TS dans `wip` (WIP de l'affaire seule = wip − tsWip) ; absent sur un ancien serveur. */
  tsWip?:       ChartWipAmounts;
  /** Part des factures de TS dans `invoiced` ; absente sur un ancien serveur. */
  tsInvoiced?:  number;
  /** Part des paiements de factures de TS dans `payments`. */
  tsPayments?:  number;
}

export interface AffaireChartsDto {
  affaireId:         number;
  granularity:       ChartGranularity;
  from:              string;
  to:                string;
  includeTs:         boolean;
  dataFrom:          string;
  dataTo:            string;
  openingInvoiced:   number;
  openingWip:        ChartWipAmounts;
  openingPayments:   number;
  buckets:           AffaireChartBucket[];
  totalInvoiced:     number;
  totalInvoiceCount: number;
  totalWip:          ChartWipAmounts;
  totalPayments:     number;
  totalPaymentCount: number;
  /** Part des TS dans `openingWip` / `totalWip` ; absents sur un ancien serveur. */
  openingTsWip?:     ChartWipAmounts;
  totalTsWip?:       ChartWipAmounts;
  /** Part des factures de TS dans `openingInvoiced` / `totalInvoiced`. */
  openingTsInvoiced?: number;
  totalTsInvoiced?:   number;
  openingTsPayments?: number;
  totalTsPayments?:   number;
}

/** Les filtres des graphiques — `from` / `to` au format `yyyy-MM`, null = toute l'étendue. */
export interface AffaireChartsQuery {
  from:        string | null;
  to:          string | null;
  granularity: ChartGranularity;
  includeTs:   boolean;
}

// Affaire-scoped payment row (backend PaymentResponseDto).
/** Champs WP1.6 (canal, statut de validation) : voir `ReceiptFields`. */
export interface AffairePaymentItem extends ReceiptFields {
  id:            number;
  invoiceId:     number;
  invoiceNumber: string | null;
  paymentDate:   string | null;
  amountLocal:   number | null;
  currency:      string | null;
  paymentMethod: string | null;
  bankReference: string | null;
  recordedAt:    string | null;
  notes:         string | null;
  /** Suppression logique (V131) — présents sur les paiements supprimés seulement. */
  deleted?:            boolean;
  deletedAt?:          string | null;
  deletedBy?:          number | null;
  /** Supprimé avec sa facture : ne revient qu'avec elle. */
  deletedWithInvoice?: boolean;
}

/**
 * Une ligne de `affaire_responsables` — la table qui porte VRAIMENT les responsables
 * d'une affaire.
 *
 * `responsableUserId` / `responsableFullName` sur l'affaire ne désignent que le
 * responsable principal : c'est une colonne de compatibilité que la migration V18
 * remplit par recopie. La liste et la fiche n'affichaient que celle-là, donc un seul
 * nom quel que soit le nombre réel de responsables.
 *
 * Depuis V26 une même personne occupe une ligne PAR ACTIVITÉ : le nombre de lignes
 * n'est donc pas le nombre de personnes — voir `distinctResponsables()`.
 */
export interface AffaireResponsable {
  id:               number;
  userId:           number;
  fullName:         string;
  role:             string | null;
  activiteId:       number | null;
  activiteLabel:    string | null;
  disciplineId:     number | null;
  disciplineLabel:  string | null;
  budgetAllocation: number | null;
  budgetCurrency:   string | null;
}

export interface AffaireListItem {
  id:                 number;
  reference:          string;
  intitule:           string;
  clientId:           number | null;
  clientName:         string | null;
  /** Responsable PRINCIPAL uniquement — la liste complète est dans `responsables`. */
  responsableUserId:  number | null;
  responsableFullName:string | null;
  /** Toujours servi par l'API (liste et fiche) ; optionnel ici pour les fixtures. */
  responsables?:      AffaireResponsable[];
  typeAffaire:        AffaireType | string;
  statut:             AffaireStatut | string;
  budgetPrevisionnel: number | null;
  budgetValide:       boolean;
  rafDisponible?:     number | null;
  /** Somme des factures émises (hors annulées/brouillons/retournées). */
  montantFacture?:    number | null;
  /** Liste : WIP déclaré + WIP TS déclaré — la même valeur que `AffaireKpisDto.wip`. */
  wip?:               number | null;
  /** Liste uniquement : tuile Backlog de la fiche (budget + TS intégrés − totalFacture). */
  backlog?:           number | null;
  /** Liste uniquement : tuile « Total facturé » de la fiche (factures non PAID). */
  totalFacture?:      number | null;
  /** Liste uniquement : tuile « Encaissé » de la fiche (factures PAID). */
  totalEncaisse?:     number | null;
  /** Liste uniquement : tuile « Budget TS » de la fiche (TS au statut INTEGRE seuls, depuis le 2026-12-16). */
  totalTs?:           number | null;
  /** Liste uniquement : tuile « WIP restant » de la fiche (WIP non facturé). */
  wipRestant?:        number | null;
  /** Liste uniquement : tuile « Revenue » de la fiche (WIP non facturé et non validé + Total facturé). */
  revenue?:           number | null;
  rafAlerteSeuilPct:  number;
  paysId:             number;
  devise?:            string;
  billingMode?:       string | null;
  dateDebut:          string | null;
  dateFin:            string | null;
  /** Type du client : INTER_COMPANY (entité du groupe) ou THIRD_PARTY (client externe). */
  clientType?:        'INTER_COMPANY' | 'THIRD_PARTY' | null;
  /** V164 — retenue à la source prise en charge par le client. */
  rasClient?:         boolean | null;
  /** V164 — taux de majoration en %, null sans RAS. */
  rasTauxPct?:        number | null;
  /** V164 — budget initial × (1 + taux), null sans RAS : le montant du contrat en facturation. */
  budgetMajore?:      number | null;
  /**
   * Liste uniquement, filtre « Période WIP » actif (null sinon) : ce que l'affaire a fait
   * PENDANT la période, dans sa devise. Les montants ci-dessus restent complets.
   */
  periode?:           AffairePeriode | null;
}

/** Montants « sur la période » d'une carte (option C du 2026-12-25). */
export interface AffairePeriode {
  /** Bornes ISO ; une borne ouverte vaut 1900-01-01 / 9999-12-31. */
  from:     string;
  to:       string;
  /** Avancements forfait / TS (date de fin dans la période) + lignes de WIP de ses mois. */
  wip:      number;
  /** Factures émises dans la période (même base que « Total facturé »). */
  facture:  number;
  /** Factures PAID dont le dernier paiement tombe dans la période. */
  encaisse: number;
}

export interface AffaireDetail extends AffaireListItem {
  notes:             string | null;
  doc360Ref:         string | null;
  erpReference?:     string | null;
  devise:            string;
  rafAlerteSent:     boolean;
  createdAt:         string;
  updatedAt:         string | null;
  billingModeLocked?:boolean;
  contractAmount?:   number | null;
  cpMarginRatePct?:  number | null;
  /** V123 — creation origin, null when not specified. */
  origin?:           AffaireOrigin | null;
}

export type AffaireOrigin = 'DOC360' | 'INTERCO';

export interface RafDetailsDto {
  affaireId:          number;
  reference:          string;
  budgetPrevisionnel: number;
  budgetValide:       boolean;
  montantTsIntegres:  number;
  totalFacturesEmises:number;
  rafDisponible:      number;
  rafPourcentage:     number;
  alerteActive:       boolean;
  /** V164 — sous RAS : budget majoré (null sinon). `rafDisponible` reste sur le budget déclaré
   *  (facturé ramené hors RAS) : c'est le RAF de la fiche affaire. */
  budgetMajore?:      number | null;
  /** RAF en montant de facture (budget + TS majorés − facturé) = celui de RG12 ; égal à
   *  `rafDisponible` sans RAS. Affiché par la création de facture, face au budget majoré. */
  rafFacturable?:     number | null;
}

/**
 * Facteur de retenue à la source d'une affaire (V164) : 1 + taux / 100 quand le client la
 * prend en charge, 1 sinon. Le budget initial reste la référence de l'avancement ; ce facteur
 * ne sert qu'à comparer des montants hors RAS à des montants facturés (déjà majorés).
 */
export function rasFactor(a: { rasClient?: boolean | null; rasTauxPct?: number | null } | null | undefined): number {
  return a?.rasClient && a.rasTauxPct != null && a.rasTauxPct > 0 ? 1 + a.rasTauxPct / 100 : 1;
}

/**
 * `GET /affaires/{id}/kpis`. **Aligné champ pour champ sur le record backend**
 * `AffaireKpisDto` — il ne l'était pas : l'interface déclarait `caEncaisse` et
 * `rafDisponible`, deux noms que le backend n'envoie jamais (`ca` et `raf`), donc la
 * tuile « CA encaissé » lisait `undefined` et restait vide en permanence.
 *
 * Deux champs valent 0 en dur côté serveur aujourd'hui, ce n'est pas une donnée
 * manquante mais un calcul non implémenté : `coutsInternes` (placeholder timesheet,
 * donc `margeBrute` = ca − sous-traitance) et `tauxAvancement`.
 */
export interface AffaireKpisDto {
  affaireId:                  number;
  reference:                  string;
  /** Encaissé : somme des paiements reçus sur les factures de l'affaire. */
  ca:                         number;
  /** `somme des WIP déclarés (tous statuts) − totalFacture` : le constaté pas encore passé
   *  en facture. Négatif quand on a facturé plus que ce que l'onglet WIP a déclaré.
   *  0 hors Forfait/Régie/Livrable. */
  wip:                        number;
  raf:                        number;
  /** Toujours 0 côté backend (placeholder timesheet). */
  coutsInternes:              number;
  coutsExternesSousTraitance: number;
  margeBrute:                 number;
  /** % de `ca`, pas du budget — et 0 dès que `ca` vaut 0. */
  margeBrutePct:              number;
  /** Toujours 0 côté backend. */
  tauxAvancement:             number;
  /** WIP non facturé et non validé + Reste à facturer (`raf`) — règle du 2026-11-23.
   *  Négatif = budget dépassé. */
  backlog:                    number;
  /** Somme des factures dont le statut n'est pas `PAID` — le facturé non encore soldé.
   *  Le « facturé » de référence : `backlog` et `wip` se calculent dessus. */
  totalFacture:               number;
  /** Somme des factures au statut `PAID` — la tuile « Total encaissé ». À ne pas confondre
   *  avec `ca` (somme des règlements reçus), qui alimente la marge et la jauge « Santé du
   *  projet » : les deux divergent dès qu'une facture est partiellement réglée. */
  totalEncaisse:              number;
  /** Somme des montants estimés des TS de l'affaire au statut INTEGRE (2026-12-16) —
   *  la tuile « TS ». */
  totalTs:                    number;
  /** Tuile « Revenue » : WIP en attente (ni validé, ni facturé, ni rejeté) des onglets WIP
   *  et TS WIP + `totalFacture`. Optionnel : absent d'un backend antérieur au 2026-11-23. */
  revenue?:                   number | null;
  /** Tuile « WIP restant » : WIP non facturé (en attente + validé non facturé) des onglets
   *  WIP et TS WIP. Optionnel : absent d'un backend antérieur au 2026-11-23. */
  wipRestant?:                number | null;
  /** Part TS WIP de `wipRestant` — affichée « / TS » sur la tuile WIP restant. */
  wipRestantTs?:              number | null;
  /** Un montant de la fiche a été converti par le serveur avec un taux provisoire (taux mensuel
   *  non confirmé, ou repli) : les tuiles l'affichent « ≈ ». */
  fxApproximate?:             boolean;
}

export interface TsDto {
  id:                  number;
  referenceTs:         string;
  affaireId:           number;
  intitule:            string;
  montantEstime:       number;
  devise:              string;
  perimetre:           string | null;
  description:         string | null;
  impactBudgetaire:    string | null;
  statut:              TsStatut | string;
  validTechniqueNotes: string | null;
  validCommercialeNotes: string | null;
  validTechniqueAt:    string | null;
  validCommercialeAt:  string | null;
  integreAuBudgetAt:   string | null;
  createdAt:           string;
  /** Set once this TS is actually billed through the TS WIP tab — null until FACTURE. */
  invoiceId:           number | null;
  createdBy?:          number | null;
  /** Nom complet du créateur (users_ref). */
  createdByName?:      string | null;
  /** Configuration « sous-affaire » (V149) ; null sur un TS créé avant. */
  config?:             TsConfigDto | null;
  /** Auteurs des deux validations (users_ref), pour la fenêtre « Consulter ». */
  validTechniqueParName?:   string | null;
  validCommercialeParName?: string | null;
  /** Suppression logique (is_deleted) — distincte du statut ANNULE. deletedAt / deletedBy
   * ne sont renseignés que dans la liste des TS supprimés (`getDeletedTS`). */
  deleted?:            boolean;
  deletedAt?:          string | null;
  deletedBy?:          number | null;
}

/** Mode d'un TS : les deux modes d'affaire qu'un TS peut prendre. */
export type TsBillingMode = 'FORFAIT' | 'REGIE';

/** `TsConfigDto.java` — la configuration d'un TS telle que relue, libellés résolus. */
export interface TsConfigDto {
  billingMode:          TsBillingMode;
  dateDebutFacturation: string | null;
  dureeMois:            number | null;
  dateFinContractuelle: string | null;
  datePremiereEcheance: string | null;
  repartitions: { repartitionTypeId: number; label: string | null; percentage: number }[];
  ressources:   { userId: number; fullName: string | null; rateType: string; rateAmount: number;
                  rateCurrency: string; costAmount: number | null }[];
  responsables: { userId: number; fullName: string | null; role: string | null; budgetAllocation: number;
                  activiteId: number | null; activiteLabel: string | null;
                  disciplineId: number | null; disciplineLabel: string | null }[];
}

/**
 * `GET /affaires/{id}/ts/regie-consumption` — heures APPROUVÉES du timesheet des
 * collaborateurs d'un TS en régie, sur l'affaire parente, pendant la période du TS, et leur
 * coût. Information seulement : ces heures comptent aussi dans le WIP régie de l'affaire.
 */
export interface TsRegieConsumption {
  tsId:           number;
  periodFrom:     string;
  periodTo:       string;
  hours:          number;
  cost:           number;
  /** Null quand les coûts sont dans plusieurs devises : le total n'est alors pas affiché. */
  costCurrency:   string | null;
  /** Au moins une heure sans coût de référence, comptée à 0. */
  costIncomplete: boolean;
  /** Le même calcul par collaborateur ; un collaborateur sans heure n'y figure pas. */
  byUser?: { userId: number; hours: number; cost: number; costCurrency: string | null;
             costIncomplete: boolean }[];
}

/** `TsConfigRequest.java` — envoyée avec la création / modification, en une fois. */
export interface TsConfigRequest {
  billingMode:  TsBillingMode;
  repartitions: { repartitionTypeId: number; percentage: number }[];
  ressources:   { userId: number; rateType: string; rateAmount: number; rateCurrency: string;
                  costAmount: number | null }[];
  responsables: { userId: number; role: string | null; budgetAllocation: number;
                  activiteId: number | null; disciplineId: number | null; disciplineLabel: string | null }[];
  planning: {
    dateDebutFacturation: string;
    dureeMois:            number;
    dateFinContractuelle: string | null;
    datePremireEcheance:  string | null;
  };
}

// Correspond exactement à UpdateAffaireRequest.java côté backend (PATCH
// /affaires/{id}) — pas de reference/paysId/typeAffaire, cette route ne les
// accepte pas. Aucun appelant frontend aujourd'hui (la bascule de l'entité
// propriétaire passe par sa propre route). Seuls les champs envoyés sont
// modifiés, les autres restent inchangés côté serveur.
export interface UpdateAffaireRequest {
  intitule?:           string | null;
  clientId?:           number | null;
  responsableUserId?:  number | null;
  dateDebut?:          string | null;
  dateFin?:            string | null;
  budgetPrevisionnel?: number | null;
  rafAlerteSeuilPct?:  number | null;
  notes?:              string | null;
  doc360Ref?:          string | null;
  erpReference?:       string | null;
  contractCurrency?:   string | null;
  billingPeriod?:      string | null;
  /** V164 — null/absent = inchangée ; cochée → rasTauxPct obligatoire ; décochée → taux effacé. */
  rasClient?:          boolean | null;
  rasTauxPct?:         number | null;
}

export interface ChangerStatutRequest {
  newStatut: string;
  reason?: string | null;
}

export interface CreateTsRequest {
  intitule:          string;
  montantEstime:     number;
  devise?:           string;
  perimetre?:        string | null;
  description?:      string | null;
  impactBudgetaire?: string | null;
  /** Mode, facturation, responsables et planning — la page TS les envoie toujours. */
  config:            TsConfigRequest;
}

/** Mêmes champs que la création : la référence, le statut et les validations ne bougent pas. */
export type UpdateTsRequest = CreateTsRequest;

/** Une ligne de `GET /ts/{id}/historique` (fact_audit_log), du plus récent au plus ancien. */
export interface TsHistoryEntry {
  id:        number;
  action:    'CREATE_TS' | 'MODIFIER_TS' | 'VALIDER_TS_TECHNIQUE' | 'VALIDER_TS_COMMERCIALE' | 'ANNULER_TS' | string;
  timestamp: string;
  userId:    number | null;
  userName:  string | null;
  changes:   { field: string; before: string | null; after: string | null }[];
}

/**
 * Une ligne de `GET /affaires/{id}/historique`, du plus récent au plus ancien. Le serveur
 * rassemble trois journaux (affaire, circuit de facturation, factures / sous-traitance) :
 * `id` est préfixé par sa source (« E-12 », « B-34 », « A-56 »). `userId` vaut 0 (ou null)
 * pour une action du système.
 */
export interface AffaireHistoryEntry {
  id:          string;
  /** AFFAIRE | CONFIGURATION | RESSOURCES | TS | WIP | LIVRABLES | FRAIS | FACTURES | PAIEMENTS | SOUS_TRAITANCE */
  category:    string;
  /** Type d'affaire_events (CREATION…) ou « ENTITÉ__ACTION » (BILLING_LINE__VALIDATE_DF, INVOICE__EMIT_INVOICE…). */
  eventType:   string;
  performedAt: string;
  userId:      number | null;
  userName:    string | null;
  /** L'objet concerné quand il en a un : n° de facture, référence TS / OST. */
  reference:   string | null;
  comment:     string | null;
  changes:     { field: string; before: string | null; after: string | null }[];
  /** Objet ouvrable depuis le fil d'activité (INVOICE, TS) et son id, sinon null. */
  linkType?:   string | null;
  linkId?:     number | null;
}

export interface ValiderTsRequest {
  notes?: string | null;
}

/**
 * Agrégats des tuiles, calculés côté serveur sur TOUT le jeu filtré.
 * Ils ne se déduisent pas de la page reçue : `GET /affaires` n'en renvoie que 20 lignes.
 */
export interface AffairesSummary {
  total:       number;
  actives:     number;
  suspendues:  number;
  budgetTotal: number;
  rafTotal:    number;
  /** Devise des deux montants : toujours 'EUR', converti côté serveur. */
  devise:      string;
  /** Devises écartées faute de taux `RATE_EUR_*` — leurs montants ne sont dans aucun total. */
  devisesIgnorees: string[];
  /** Tuiles de la fiche (vue générale), sommées sur tout le jeu filtré, en EUR. */
  backlogTotal:  number;
  factureTotal:  number;
  encaisseTotal: number;
  wipTotal:      number;
  tsTotal:       number;
  /** Σ WIP restant (WIP non facturé). Optionnel : absent d'un backend antérieur au 2026-11-23. */
  wipRestantTotal?: number | null;
  /** Σ Revenue (WIP non facturé et non validé + Total facturé). Même remarque. */
  revenueTotal?:    number | null;
  /** Un des totaux repose sur un taux provisoire (non confirmé, ou repli) : « ≈ ». */
  fxApproximate?:   boolean;
  /** Filtre « Période WIP » actif uniquement : Σ des montants « sur la période », en EUR. */
  periodeWipTotal?:      number | null;
  periodeFactureTotal?:  number | null;
  periodeEncaisseTotal?: number | null;
}

export interface AffaireFilter {
  /** Un id finance, ou plusieurs séparés par des virgules (`178,63`, drapeaux de la barre). */
  paysId?:   number | string | null;
  /** Choix multiple (2026-12-30) : une valeur ou une liste, envoyée en paramètres répétés. */
  statut?:   string | string[] | null;
  clientId?: number | number[] | null;
  search?:   string | null;
  /** Manager — `affaire_responsables` ou, en repli, `responsable_user_id`. */
  responsableId?: number | number[] | null;
  /** Mode de facturation (`FORFAIT` | `REGIE` | `LIVRABLE`). */
  billingMode?:   string | string[] | null;
  /** Type du client de l'affaire (`THIRD_PARTY` = 3rd | `INTER_COMPANY` = Interco). */
  clientType?:    string | string[] | null;
  /** Date de début de l'affaire, bornes incluses, jours ISO `yyyy-MM-dd`. */
  dateDebutFrom?: string | null;
  dateDebutTo?:   string | null;
  /** Période WIP : affaires ayant au moins une saisie WIP sur ces dates (bornes incluses). */
  wipFrom?:       string | null;
  wipTo?:         string | null;
  /**
   * Tri serveur, `champ,asc|desc` (champ de l'entité `Affaire`) — lu par le `Pageable`
   * de `GET /affaires`. Absent = l'ordre du serveur. Sans effet sur `/affaires/summary`.
   */
  sort?:     string | null;
  page?:     number;
  size?:     number;
}

export interface ClientDto {
  id:              number;
  clientName:      string;
  clientCode:      string | null;
  isKycDone:       boolean;
  defaultCurrency: string | null;
}

export interface UserRefDto {
  id:       number;
  fullName: string;
  email:    string;
  paysId:   number;
  roleName: string | null;
}

export interface TmWorkedHoursLine {
  collaboratorId:       number;
  collaboratorFullName: string;
  // Ces trois champs sont réellement nullable côté API — confirmé par appel live le
  // 2026-08-19 (ex: wbsId=null pour la majorité des documents réels d'une affaire réelle).
  // Précédemment typés comme des string non-nullable, ce qui masquait un vrai risque
  // d'interpolation de "null" littéral dans les descriptions générées côté UI.
  document:             string | null;
  wbsId:                string | null;
  wbsName:              string | null;
  totalHours:           number;
}

export interface AffaireRessourceRef {
  userId:       number;
  rateType:     string;
  rateAmount:   number;
  rateCurrency: string;
}

/** Richer than AffaireRessourceRef (name/email/active/lock status) — feeds the affaire
 * detail page's "Ressources" management tab. */
export interface AffaireRessourceManageDto {
  id:           number;
  userId:       number;
  userFullName: string | null;
  userEmail:    string | null;
  rateAmount:   number;
  rateCurrency: string | null;
  rateType:     string | null;
  isActive:     boolean;
  rateLocked:   boolean | null;
  /** Suppression logique (V128) — vrai uniquement dans getDeletedRessources(). */
  deleted?:     boolean;
  deletedAt?:   string | null;
  deletedBy?:   number | null;
}

export interface AddAffaireRessourceRequest {
  userId:       number;
  rateAmount:   number;
  rateCurrency?: string | null;
  rateType?:    string | null;
}

export interface UpdateResourceRateRequest {
  newRate:      number;
  rateCurrency?: string | null;
}

/** One real Timesheet collaborator with hours on this affaire — feeds the Ressources
 * tab's "add" flow so a manager picks from people who actually worked here. */
export interface AffaireWorkedHoursSummaryDto {
  email:        string;
  fullName:     string | null;
  userId:       number | null;
  totalHours:   number;
  isRessource:  boolean;
}

export interface PaysRefDto {
  id:           number;
  isoCode:      string;
  frenchLabel:  string;
  /** `pays_ref.english_label` — display-only; blank falls back to `frenchLabel`. */
  englishLabel?: string | null;
  /**
   * The country's default currency code (`pays_ref.devise`, the ARX accounting currency --
   * e.g. Tunisia=EUR, Egypt=USD, never the national one). Populated by every /ref/pays*
   * endpoint (RefController maps PaysRef.devise unconditionally in all three), still
   * optional/nullable here only because the underlying DB column itself is nullable for a
   * pays that was never seeded with one.
   */
  devise?: string | null;
}

/** The country name in the UI language (`lang` = `translate.currentLang()`). */
export function paysLabel(p: PaysRefDto, lang: string | null | undefined): string {
  return ((lang ?? '').startsWith('en') && p.englishLabel) || p.frenchLabel;
}

/**
 * Les statuts d'affaire, dans l'ordre du cycle de vie — et c'est un ordre d'AFFICHAGE, pas
 * une contrainte : depuis la décision du 2026-09-17, la fiche affaire permet d'aller de
 * n'importe quel statut vers n'importe quel autre.
 *
 * <p>Le graphe de transitions qui vivait ici (EN_COURS → SUSPENDUE|CLOTUREE, CLOTUREE →
 * ARCHIVEE seulement) n'avait aucune porte de sortie : une affaire archivée par erreur, ou
 * clôturée trop tôt, ne pouvait plus jamais revenir en arrière et il fallait une écriture
 * en base pour la rattraper.
 *
 * <p>La même liste est répliquée côté serveur (`AffaireService.AFFAIRE_STATUTS`) : ce que
 * cet écran propose et ce que le serveur accepte doivent rester la même chose. Elle doit
 * aussi rester alignée sur la contrainte `CK_Affaire_Statut` (V22), qui refuse tout
 * statut hors de ces six valeurs.
 */
export const AFFAIRE_STATUTS: string[] = [
  'DRAFT', 'CONFIGURED', 'EN_COURS', 'SUSPENDUE', 'CLOTUREE', 'ARCHIVEE',
];

export const TYPE_LABELS: Record<string, string> = {
  LUMP_SUM:           'Forfaitaire',
  MILESTONE:          'Livrables / Jalons',
  TIME_AND_MATERIALS: 'Régie / Coûts',
};

export const STATUT_LABELS: Record<string, string> = {
  DRAFT:     'AFFAIRES.LIST.TABLE.STATUS.DRAFT',
  CONFIGURED:'AFFAIRES.LIST.TABLE.STATUS.CONFIGURED',
  EN_COURS:  'AFFAIRES.LIST.TABLE.STATUS.EN_COURS',
  SUSPENDUE: 'AFFAIRES.LIST.TABLE.STATUS.SUSPENDUE',
  CLOTUREE:  'AFFAIRES.LIST.TABLE.STATUS.CLOTUREE',
  ARCHIVEE:  'AFFAIRES.LIST.TABLE.STATUS.ARCHIVEE',
};

export const TS_STATUT_CONFIG: Record<string, { label: string; bg: string; color: string; border: string }> = {
  CREATED:           { label: 'Créé',           bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1' },
  VALID_TECHNIQUE:   { label: 'Validé Tech.',    bg: '#dbeafe', color: '#1d4ed8', border: '#93c5fd' },
  VALID_COMMERCIALE: { label: 'Validé Comm.',    bg: '#e0e7ff', color: '#3730a3', border: '#a5b4fc' },
  INTEGRE:           { label: 'Intégré',         bg: '#d1fae5', color: '#065f46', border: '#34d399' },
  FACTURE:           { label: 'Facturé',         bg: '#ccfbf1', color: '#0f766e', border: '#5eead4' },
  ANNULE:            { label: 'Annulé',          bg: '#fee2e2', color: '#991b1b', border: '#fca5a5' },
};

/** Brouillon d'affaire supprimé (GET /affaires/deleted). */
export interface DeletedAffaireItem {
  id: number;
  reference: string;
  intitule: string;
  clientName?: string | null;
  responsableFullName?: string | null;
  paysId?: number | null;
  deleted: boolean;
  deletedAt: string | null;
  deletedBy: number | null;
  deletedByName: string | null;
}
