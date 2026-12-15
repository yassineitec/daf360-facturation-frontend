// Field-for-field match of the REAL backend DTOs (ProgressBillingService.toDto() /
// WipTmPreviewDto / WipTmHourDto) — NOT a naive reuse of the old progress-billing taux DTO
// (since removed), whose field names didn't match what the server actually sends.

export type WipTauxStatut = 'EN_ATTENTE' | 'VALIDE' | 'REFUSE';

export interface WipTauxDto {
  id: number;
  affaireId: number;
  periodDateFrom: string;
  periodDateTo: string;
  tauxPrecedent: number;
  tauxSaisi: number;
  montantIncremental: number;
  commentaire: string | null;
  statut: WipTauxStatut;
  submittedBy: number;
  submittedAt: string;
  validatedBy: number | null;
  validatedAt: string | null;
  motifRefus: string | null;
  billingLineId: number | null;
  /** Suppression logique (V127) — vrai uniquement dans getDeletedTauxHistory(). */
  deleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: number | null;
}

export interface WipTmHourDto {
  userId: number;
  userFullName: string;
  workDate: string;
  disciplineLabel: string | null;
  wbsId: string | null;
  wbsName: string | null;
  document: string | null;
  hoursValidated: number;
  /** Coût interne de l'employé (coût RH × heures). */
  costAmount: number;
  /** Montant facturé : heures × taux horaire appliqué. */
  rateAmount: number;
  /** Taux saisi sur la ressource de l'affaire / le collaborateur du TS, et son unité. */
  rateType?: 'DAILY' | 'HOURLY' | string | null;
  rate?: number | null;
}

export interface WipTmPreviewDto {
  totalCost: number;
  totalSell: number;
  hours: WipTmHourDto[];
  /** Unapproved remainder from a prior period, not folded into totalSell/totalCost — the
   * client-approval workflow displays it separately (see AFFAIRES.WIP.CARRIED_FORWARD_*). */
  carriedForwardAmount: number;
  carriedForwardFromLineId: number | null;
  /** Heures trouvées / écartées et état du timesheet (absent d'un serveur plus ancien). */
  diagnostics?: WipHoursDiagnostics | null;
}

/**
 * `WipHoursDiagnosticsDto.java` — pourquoi un WIP régie (affaire ou TS) a ces heures, et
 * surtout pourquoi il n'en a aucune.
 */
export interface WipHoursDiagnostics {
  /** Référence envoyée au timesheet (référence interne de l'affaire). */
  reference: string | null;
  /** Forme « AA.NNN » attendue par le timesheet. */
  referenceFormatOk: boolean;
  /** null = joignable ; NOT_CONFIGURED ; UNREACHABLE — vérifié seulement sans aucune heure. */
  timesheetProblem: 'NOT_CONFIGURED' | 'UNREACHABLE' | null;
  hoursFound: number;
  hoursNoUser: number;
  hoursNotCollaborator: number;
  hoursAlreadyBilled: number;
  hoursReservedForTs: number;
  reservingTs: string[];
}

/** Matches the backend's EmailPreviewDto record exactly (ProgressBillingService/WipTmService/
 * LivrableBillingService's previewXxxEmail() methods) — the exact subject/body a submit action
 * would send to the client, computed read-only so the WIP tab can show it in a
 * review-and-confirm popup before the user triggers the real submit. */
export interface EmailPreviewDto {
  subject: string;
  body: string;
}
