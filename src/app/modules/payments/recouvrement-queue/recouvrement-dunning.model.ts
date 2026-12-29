import { PageResponse } from '../../affaires/affaire.model';

export type { PageResponse };

/**
 * Modèles de la file de relance (F.06 WP1F.1) — miroir exact des DTO du backend
 * `modules/payments/recouvrement/dunning` (DunningQueueRowDto, DunningEventDetailDto,
 * DunningActionResultDto, SendDunningRequest, LogDunningActionRequest, DunningPreviewRequest,
 * DunningTemplateService.DunningDraft).
 */

/** Une proposition PROPOSED visible par l'utilisateur connecté (GET /recouvrement/dunning/queue). */
export interface DunningQueueRow {
  id: number;
  paysId: number | null;
  stepCode: string;
  stepLabelFr: string | null;
  stepLabelEn: string | null;
  /** Date de déclenchement du palier (ISO `YYYY-MM-DD`). */
  triggerDate: string | null;
  proposedAt: string | null;
  /** Jours depuis l'échéance (négatif = pas encore échue). */
  daysSinceDue: number | null;
  invoiceId: number;
  invoiceNumber: string | null;
  clientName: string | null;
  amountDue: number | null;
  currency: string | null;
  /** Code de tranche (`NOT_DUE`, `1-30`, …, `361+`) — voir AgingBuckets côté serveur. */
  agingBucket: string | null;
  /** Rôles propriétaires du palier, séparés par des virgules (libellés RH). */
  ownerRoles: string | null;
  ownerUserId: number | null;
}

/** Ce que le serveur suggère de faire de cette proposition. */
export type DunningSuggestedAction = 'SEND_EMAIL' | 'LOG_ACTION' | 'REQUEST_CONTENTIOUS';

/** Mode du garde-fou des courriels de recouvrement (RECOUVREMENT_MAIL_MODE). */
export type RecouvrementMailMode = 'DISABLED' | 'SINK' | 'LIVE';

/** Détail d'une proposition (GET /recouvrement/dunning/{id}). */
export interface DunningEventDetail {
  row: DunningQueueRow;
  status: string;
  suggestedAction: DunningSuggestedAction | string;
  clientDraftAvailable: boolean;
  templateId: number | null;
  language: string | null;
  draftSubject: string | null;
  draftBody: string | null;
  recipients: string[];
  recipientsCount: number;
  mailMode: RecouvrementMailMode | string;
  action: string | null;
  actorUserId: number | null;
  actedAt: string | null;
  channel: string | null;
  sentSubject: string | null;
  sentBody: string | null;
  sentRecipientsCount: number | null;
  mailOutcome: string | null;
  notes: string | null;
  evidenceRef: string | null;
}

/** Issue du garde-fou pour un envoi (null pour un journal). */
export type DunningMailOutcome = 'SUNK' | 'SENT' | 'DISABLED' | 'FAILED' | 'NOT_SENT_STUB' | 'NO_RECIPIENT';

/** Résultat d'une action humaine (POST …/send ou …/log). */
export interface DunningActionResult {
  eventId: number;
  /** DONE, ou PROPOSED si rien n'est parti. */
  status: string;
  mailOutcome: DunningMailOutcome | string | null;
  message: string | null;
}

export interface SendDunningRequest {
  subject: string;
  body: string;
  language?: string | null;
  notes?: string | null;
}

export type DunningLogAction = 'CALL_LOGGED' | 'MEETING_LOGGED' | 'LETTER_SENT' | 'OTHER';
export const DUNNING_LOG_ACTIONS: DunningLogAction[] = ['CALL_LOGGED', 'MEETING_LOGGED', 'LETTER_SENT', 'OTHER'];

export interface LogDunningActionRequest {
  action: DunningLogAction;
  notes: string;
  evidenceRef?: string | null;
}

/** POST /recouvrement/dunning/templates/preview — rien n'est envoyé ni enregistré. */
export interface DunningPreviewRequest {
  invoiceId: number;
  stepCode: string;
  language?: string | null;
  subject?: string | null;
  body?: string | null;
}

/** Brouillon rendu (DunningTemplateService.DunningDraft). */
export interface DunningDraft {
  available: boolean;
  templateId: number | null;
  language: string | null;
  subject: string | null;
  body: string | null;
}

/** Filtres de la file. `paysId` : liste d'ids finance séparés par des virgules (drapeaux de la barre). */
export interface DunningQueueFilter {
  paysId?: string | null;
  step?: string | null;
  agingBucket?: string | null;
  page?: number;
  size?: number;
}

export type DunningLang = 'FR' | 'EN';
