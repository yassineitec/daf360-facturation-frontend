/**
 * Choix des heures d'un WIP régie — affaire (WipTmController) et TS en régie
 * (TsRegieWipController), mêmes formes : `RegieTimesheetDtos.java`.
 */

/** Collaborateur configuré (ressource de l'affaire / collaborateur du TS) ayant pointé. */
export interface RegieTimesheetCollaborator {
  userId: number;
  fullName: string | null;
  email: string;
  /** HOURLY | DAILY. */
  rateType: string;
  rateAmount: number;
  hours: number;
  /** … dont pas encore facturées (ni sur l'affaire, ni sur un TS). */
  hoursAvailable: number;
}

/** `null` timesheetProblem = le timesheet a répondu ; NOT_CONFIGURED / UNREACHABLE sinon. */
export interface RegieTimesheetCollaborators {
  dateFrom: string;
  dateTo: string;
  /** Codes affaire cherchés dans le timesheet (référence + référence ERP). */
  codes: string[];
  timesheetProblem: string | null;
  collaborators: RegieTimesheetCollaborator[];
}

/** Une entrée timesheet approuvée (un document, un jour). */
export interface RegieTimesheetEntry {
  recordId: number;
  date: string;
  discipline: string | null;
  codeWbs: string | null;
  wbsName: string | null;
  document: string | null;
  tache: string | null;
  categorie: string | null;
  categorieEn: string | null;
  type: string | null;
  typeEn: string | null;
  hours: number;
  /** heures × taux horaire retenu. */
  sellAmount: number;
  /** Déjà portée par une ligne WIP — non cochable. */
  billed: boolean;
  /** Référence du TS qui l'a facturée ; null + billed = facturée sur l'affaire. */
  billedBy: string | null;
}

export interface RegieTimesheetEntries {
  userId: number;
  fullName: string | null;
  dateFrom: string;
  dateTo: string;
  codes: string[];
  timesheetProblem: string | null;
  entries: RegieTimesheetEntry[];
}

/** Corps de preview / preview-email / validate / export : période + entrées choisies. */
export interface RegieSelectionBody {
  dateFrom: string;
  dateTo: string;
  recordIds: number[];
  emailSubject?: string | null;
  emailBody?: string | null;
}
