// Field-for-field match of the backend DTOs (AffaireDepenseService.getDepense() ->
// DepensePreviewDto/DepenseLigneDto). Deliberately NOT reusing WipTmHourDto: there is no
// sell-side rateAmount here (FORFAIT/LIVRABLE affaires have no AffaireRessource), and userId
// is nullable — a Timesheet email with no matching DAF360 user_ref still produces a row.

export interface DepenseLigne {
  userId: number | null;
  userFullName: string;
  userEmail: string;
  date: string;
  disciplineLabel: string | null;
  document: string | null;
  wbsId: string | null;
  wbsName: string | null;
  hours: number;
  costAmount: number;
  /** The COLLABORATOR's country (user_ref.pays_id), not the affaire's — null when the
   * Timesheet email has no matching DAF360 user_ref. Drives the "Pays" filter. */
  paysId: number | null;
  paysLabel: string | null;
  /** English name of the same country — display-only. */
  paysLabelEn?: string | null;
  /** Coût converti par le serveur avec un taux provisoire (non confirmé, ou repli) : « ≈ ». */
  fxApproximate?: boolean;
}

export interface DepensePreview {
  totalHours: number;
  totalCost: number;
  collaboratorCount: number;
  lignes: DepenseLigne[];
  fxApproximate?: boolean;
}

/** Filtres de lignes de l'onglet Dépenses (période + pays) transmis au tableau pour l'export
 * Excel généré côté serveur — dates ISO incluses, `null` = pas de borne ; `pays` = clés du
 * filtre Pays (id du pays ou `__NONE__`), vide = tous. */
export interface DepenseExportCriteria {
  dateFrom: string | null;
  dateTo: string | null;
  pays: string[];
}
