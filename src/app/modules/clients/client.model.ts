import type { PageResponse } from '../affaires/affaire.model';
export type { PageResponse };

export interface ClientListItemDto {
  id:                number;
  clientCode:        string;
  clientName:        string;
  /** Le pays du CLIENT (adresse) — à ne pas confondre avec l'entité qui le facture. */
  countryId:         number | null;
  countryLabel:      string | null;
  address:           string | null;
  city:              string | null;
  postalCode:        string | null;
  /** Valeur CLIENT_SECTOR (liste configurable, Administration → Listes). */
  sectorId:          number | null;
  /** Libellé FR de `sectorId`, résolu par le serveur. */
  sector:            string | null;
  paymentTermsDays:  number | null;
  defaultCurrency:   string | null;
  isKycDone:         boolean;
  isActive:          boolean;
  /** INTER_COMPANY (entité du groupe) ou THIRD_PARTY (client externe). */
  clientType:        ClientType;
  activeAffaireCount:number;
  totalCA:           number;
  /** CA dans la devise d'affichage demandée (`caCurrency`, EUR par défaut — nom historique) :
   *  chaque mois d'émission converti à son taux mensuel, comme le P&L. */
  totalCaEur:        number;
  caCurrency?:       string;
  /** Au moins un taux provisoire dans le CA : « ≈ ». */
  fxApproximate?:    boolean;
}

export type ClientType = 'INTER_COMPANY' | 'THIRD_PARTY';

export interface ClientDetailDto {
  id:                number;
  paysId:            number;
  paysLabel:         string | null;
  clientCode:        string;
  clientName:        string;
  countryId:         number | null;
  countryLabel:      string | null;
  taxId:             string | null;
  paymentTermsDays:  number | null;
  defaultCurrency:   string | null;
  isKycDone:         boolean;
  isActive:          boolean;
  address:           string | null;
  city:              string | null;
  postalCode:        string | null;
  website:           string | null;
  /** INTER_COMPANY (entité du groupe) ou THIRD_PARTY (client externe). */
  clientType:        ClientType;
  /** Valeur CLIENT_SECTOR (liste configurable, Administration → Listes). */
  sectorId:          number | null;
  /** Code de `sectorId` : retrouve la surcharge de l'entité quand l'admin a renommé la valeur. */
  sectorCode:        string | null;
  /** Libellé FR de `sectorId`, résolu par le serveur. */
  sector:            string | null;
  notes:             string | null;
  kycApprovedByName: string | null;
  kycApprovedAt:     string | null;
  activeAffaireCount:number;
  createdAt:         string | null;
  updatedAt:         string | null;
}

export interface ClientDropdownItemDto {
  id:               number;
  clientCode:       string;
  clientName:       string;
  isKycDone:        boolean;
  defaultCurrency:  string | null;
  paymentTermsDays: number | null;
  /**
   * Pays d'ADRESSE du client (`clients.country_id`), pas l'entité qui le facture. Nul quand
   * le client n'a pas de pays connu. L'assistant d'affaire y lit le référentiel des types
   * de répartition contractuelle.
   */
  countryId:        number | null;
}

export interface ClientStatsDto {
  clientId:                number;
  clientName:              string;
  totalAffaires:           number;
  activeAffaires:          number;
  totalInvoiced:           number;
  totalPaid:               number;
  pendingAmount:           number;
  averagePaymentDelayDays: number | null;
  lastActivityDate:        string | null;
  /** Devise des montants (devise d'affichage demandée, sinon celle du client). */
  currency?:               string;
  /** Au moins un taux provisoire : « ≈ ». */
  fxApproximate?:          boolean;
}

export interface CreateClientRequest {
  paysId:            number;
  clientCode?:       string | null;
  clientName:        string;
  countryId?:        number | null;
  taxId?:            string | null;
  paymentTermsDays?: number | null;
  defaultCurrency?:  string | null;
  address?:          string | null;
  city?:             string | null;
  postalCode?:       string | null;
  website?:          string | null;
  clientType?:       ClientType | null;
  sectorId?:         number | null;
  notes?:            string | null;
  /**
   * Contacts créés AVEC le client, dans la même transaction. AU MOINS UN à la création :
   * le contact principal est désormais la seule source d'un destinataire de facture,
   * les colonnes héritées de `clients` ayant été supprimées (V72). Le serveur refuse une
   * liste vide en création (`@NotEmpty`).
   *
   * Ignoré par le PATCH de
   * modification : passé le premier enregistrement, les contacts ont leurs propres
   * endpoints (`/clients/{id}/contacts`).
   */
  contacts?: {
    fullName:  string;
    fonction:  string | null;
    email:     string | null;
    phone:     string | null;
    isPrimary: boolean;
  }[];
}

/** `GET /clients/summary` — cartes KPI de /finance/clients sur tous les clients filtrés. */
export interface ClientListSummaryDto {
  total: number;
  activeCount: number;
  kycDoneCount: number;
  /** CA (hors brouillons et annulées) converti dans `caCurrency`, taux moyen du mois. */
  totalCa: number;
  caCurrency: string;
  fxApproximate: boolean;
}

export interface ClientFilter {
  /** ENTITÉ qui facture (`clients.pays_id`) : les drapeaux de la barre, `178,63`. */
  paysId?:    number | string | null;
  search?:    string | null;
  isActive?:  boolean | null;
  isKycDone?: boolean | null;
  /**
   * CODE de la valeur CLIENT_SECTOR, pas son id : la liste n'est pas limitée à une entité,
   * et un secteur renommé pour une entité est une autre ligne qui garde le même code.
   */
  sectorCode?: string | string[] | null;
  /** Pays du client (`countryId`, `pays_ref.id`) — pas l'entité `paysId`. */
  countryId?: number | number[] | null;
  /** Devise par défaut du client (`defaultCurrency`). */
  currency?:  string | string[] | null;
  /** Devise d'affichage du CA (pas un filtre). */
  displayCurrency?: string | null;
  /** true = au moins une affaire EN_COURS, false = aucune. */
  hasActiveAffaires?: boolean | null;
  /** INTER_COMPANY ou THIRD_PARTY ; null = indifférent. */
  clientType?: ClientType | ClientType[] | null;
  page?:      number;
  size?:      number;
  /** `colonne,asc|desc` — clé de colonne du tableau, traduite côté serveur (ClientService.SORT_COLUMNS). */
  sort?:      string | null;
}
