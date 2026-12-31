/**
 * Missing Cash Ratio (F.06 phase 2, WP2F.1 / WP2F.5) — les DTO du service facturation, noms de champs
 * identiques aux records Java (`modules/payments/recouvrement/mcr`) :
 *
 * - `McrOverviewDto`  ← GET  /api/fact/recouvrement/mcr?paysId                 (FACT_VIEW_RECOUVREMENT_KPI)
 * - `McrSnapshotDto[]`← GET  /api/fact/recouvrement/mcr/trend?paysId&from&to&granularity
 * - `McrSnapshotDto`  ← POST /api/fact/recouvrement/mcr/run?paysId             (FACT_MANAGE_RECOUVREMENT_SETTINGS)
 * - `McrSettingsDto`  ← GET|PUT /api/fact/recouvrement/settings/{paysId}/mcr   (PUT : FACT_MANAGE_RECOUVREMENT_SETTINGS)
 * - `McrWipComparisonDto` ← GET /api/fact/recouvrement/mcr/wip-comparison?paysId (FACT_VIEW_RECOUVREMENT_KPI, phase 3)
 *
 * Les `BigDecimal` arrivent en nombres JSON, les `LocalDate` en `AAAA-MM-JJ`, les `OffsetDateTime`
 * en chaînes ISO. Montants dans la devise de l'entité.
 */

/** Un instantané quotidien (un par entité et par jour ; un recalcul du même jour le remplace). */
export interface McrSnapshotDto {
  snapshotDate:            string;
  currency:                string | null;
  /** Créances (ligne 47 du Template P&L), interco comprises. */
  receivables:             number | null;
  /** Créances intercompany (ligne 48). */
  intercompanyReceivables: number | null;
  /** WIP (ligne 52), facteur WIP appliqué. */
  wip:                     number | null;
  /** WIP intercompany (ligne 53). */
  intercompanyWip:         number | null;
  /** GR1 moyen (ligne 74). */
  avgGr1:                  number | null;
  /** Missing cash = (créances − interco) + (WIP − WIP interco) (ligne 71). */
  missingCash:             number | null;
  /** Le ratio du classeur P&L (ligne 75) : missing cash ÷ GR1 moyen ; 0 quand le GR1 moyen est nul. */
  ratio:                   number | null;
  /** Formule de la spécification (comparaison seulement) : créances ÷ (GR1 moyen + WIP) ; null si dénominateur nul. */
  ratioSpec:               number | null;
  /** Mois P&L (`AAAA-MM`) dont viennent le WIP et le GR1. */
  plReferenceMonth:        string | null;
  /** Vrai quand ce mois n'est pas celui de l'instantané (dernier mois clôturé utilisé). */
  approximate:             boolean;
  /** Seuil d'alerte en vigueur au moment du calcul ; null = pas d'alerte. */
  driftThreshold:          number | null;
  /** Seuil défini, GR1 moyen non nul et ratio > seuil (strict) — jugé par le serveur. */
  aboveThreshold:          boolean;
}

/** Courant, une semaine avant et un mois avant : le plus proche instantané à la date ou avant. */
export interface McrOverviewDto {
  paysId:         number;
  /** Seuil ACTUEL des paramètres de l'entité (peut différer de celui de l'instantané). */
  driftThreshold: number | null;
  current:        McrSnapshotDto | null;
  previousWeek:   McrSnapshotDto | null;
  previousMonth:  McrSnapshotDto | null;
}

export type McrGranularity = 'DAILY' | 'WEEKLY';

/**
 * Source du WIP du MCR (V212, F.06 phase 3 WP3.4) : `PL_INTERIM` (WIP des mois P&L clôturés, défaut) ou
 * `PM_TOOL` (outil de gestion de projet — indisponible aujourd'hui : le MCR retombe sur PL_INTERIM, approché).
 */
export type McrWipSource = 'PL_INTERIM' | 'PM_TOOL';

/** Paramètres MCR d'une entité (V199) ; `defaults` = l'entité n'a pas de ligne (valeurs du classeur). */
export interface McrSettingsDto {
  paysId:            number;
  isoCode:           string | null;
  /** Seuil d'alerte (ratio) ; null = pas d'alerte. */
  driftThreshold:    number | null;
  /** Fenêtre du GR1 moyen, 1 à 12 mois (classeur : 3). */
  gr1WindowMonths:   number;
  /** Facteur appliqué au WIP et au WIP interco, 0 à 10 (classeur : 1). */
  wipFactor:         number;
  /** Profondeur du WIP en mois clôturés glissants, 1 à 36 ; null = depuis janvier (classeur). */
  wipLookbackMonths: number | null;
  defaults:          boolean;
  updatedAt:         string | null;
  updatedBy:         number | null;
  /**
   * Source PARAMÉTRÉE du WIP (phase 3) ; disponibilité et repli : `GET /mcr/wip-comparison`. Absente d'un
   * serveur de la phase 2.
   */
  wipSource?:        McrWipSource | string | null;
}

/**
 * `PUT …/settings/{paysId}/mcr` — remplacement complet. `wipSource` absent ou `null` = source inchangée
 * (le serveur garde la sienne) ; on ne l'envoie que lorsqu'elle est connue.
 */
export interface UpdateMcrSettingsRequest {
  driftThreshold:    number | null;
  gr1WindowMonths:   number;
  wipFactor:         number;
  wipLookbackMonths: number | null;
  wipSource?:        McrWipSource | null;
}

/** Une donnée nécessaire absente de la source (code stable + libellés FR / EN du serveur). */
export interface McrWipMissingData {
  code:    string;
  labelFr: string | null;
  labelEn: string | null;
}

/**
 * Une source de WIP dans la comparaison : disponible ou non, WIP brut et après facteur (`null` si
 * indisponible), données manquantes (vide si disponible).
 */
export interface McrWipSourceComparison {
  source:                     McrWipSource | string;
  available:                  boolean;
  /** `AVAILABLE` | `UNAVAILABLE`. */
  status:                     string | null;
  wip:                        number | null;
  intercompanyWip:            number | null;
  wipAfterFactor:             number | null;
  intercompanyWipAfterFactor: number | null;
  missingData:                McrWipMissingData[];
}

/**
 * `GET /api/fact/recouvrement/mcr/wip-comparison?paysId` (FACT_VIEW_RECOUVREMENT_KPI, lecture seule) — selon
 * les paramètres ENREGISTRÉS de l'entité, aujourd'hui. Montants dans la devise de l'entité (`currency`).
 */
export interface McrWipComparisonDto {
  paysId:           number;
  asOf:             string | null;
  currency:         string | null;
  /** Mois P&L clôturé de référence (`AAAA-MM`) ; `null` : aucun — WIP du P&L = 0. */
  plReferenceMonth: string | null;
  wipFactor:        number | null;
  /** Source paramétrée (`recouvrement_settings.mcr_wip_source`). */
  selectedSource:   McrWipSource | string | null;
  /** Source réellement utilisée par le MCR (PL_INTERIM quand la source paramétrée est indisponible). */
  effectiveSource:  McrWipSource | string | null;
  /** La source paramétrée est indisponible : le MCR retombe sur PL_INTERIM. */
  fallback:         boolean;
  plInterim:        McrWipSourceComparison | null;
  pmTool:           McrWipSourceComparison | null;
}
