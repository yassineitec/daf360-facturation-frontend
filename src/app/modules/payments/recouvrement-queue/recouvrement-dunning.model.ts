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
  /**
   * Palier d'escalade du client dans l'entité (F.06 phase 2, WP2.4) : A (gros encours), B, C
   * (petit encours) ; `null` si non calculé ; absent sur un serveur de phase 1.
   */
  tier?: ClientTier | string | null;
}

/** Palier d'escalade d'un client (EscalationTier). */
export type ClientTier = 'A' | 'B' | 'C';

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

/**
 * Actions consignables. CLIENT_RESPONSE (phase 2, WP2.3) : réponse du client — elle traite la
 * proposition (DONE, canal CLIENT) et remet à zéro le délai « sans réponse » du saut d'étape.
 */
export type DunningLogAction = 'CALL_LOGGED' | 'MEETING_LOGGED' | 'LETTER_SENT' | 'OTHER' | 'CLIENT_RESPONSE';
export const DUNNING_LOG_ACTIONS: DunningLogAction[] = ['CALL_LOGGED', 'MEETING_LOGGED', 'LETTER_SENT', 'OTHER', 'CLIENT_RESPONSE'];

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

// ── Saut d'étape de relance (F.06 phase 2, WP2.3 — `override/*Dto` côté serveur) ─────────

/**
 * Motif de non-éligibilité (`DunningOverrideService`) : NOT_PROPOSED | LAST_STEP | NO_DUNNING_ACTION |
 * CLIENT_RESPONDED | TOO_EARLY | PENDING_REQUEST ; `null` si éligible.
 */
export type OverrideIneligibility =
  'NOT_PROPOSED' | 'LAST_STEP' | 'NO_DUNNING_ACTION' | 'CLIENT_RESPONDED' | 'TOO_EARLY' | 'PENDING_REQUEST';

/** `GET /recouvrement/dunning/{eventId}/override-eligibility`. */
export interface OverrideEligibilityDto {
  dunningEventId:       number;
  eligible:             boolean;
  reason:               OverrideIneligibility | string | null;
  /** Jours ouvrés écoulés depuis la dernière action de relance (0 sans action). */
  workingDays:          number;
  /** Seuil de l'entité (`override_unresponsive_working_days`). */
  requiredDays:         number;
  lastActionAt:         string | null;
  lastClientResponseAt: string | null;
  pendingRequestId:     number | null;
}

/** `POST /recouvrement/dunning/{eventId}/override-requests` — justification (≥ 20 car.) et référence, obligatoires. */
export interface CreateOverrideRequest {
  rationale:        string;
  communicationRef: string;
}

/** Une demande de saut d'étape (PENDING | APPROVED | REJECTED | CANCELLED). */
export interface DunningOverrideRequestDto {
  id:                      number;
  dunningEventId:          number;
  invoiceId:               number;
  invoiceNumber:           string | null;
  paysId:                  number | null;
  stepCode:                string;
  /** Libellés du palier (lot backend BG-P2) ; absents d'un ancien serveur → repli sur les règles de relance. */
  stepLabelFr?:            string | null;
  stepLabelEn?:            string | null;
  status:                  string;
  rationale:               string | null;
  communicationRef:        string | null;
  unresponsiveWorkingDays: number;
  lastActionAt:            string | null;
  requestedBy:             number | null;
  requestedByName:         string | null;
  requestedAt:             string | null;
  decidedBy:               number | null;
  decidedByName:           string | null;
  decidedAt:               string | null;
  decisionNote:            string | null;
  cancelledAt:             string | null;
  /** La proposition du palier suivant créée à l'approbation. */
  nextEventId:             number | null;
}
