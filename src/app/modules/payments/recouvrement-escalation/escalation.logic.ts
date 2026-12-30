import type { BadgeVariant } from '@khalilrebhiitec/daf360';
import type {
  DunningOverrideRequestDto, OverrideEligibilityDto,
} from '../recouvrement-queue/recouvrement-dunning.model';
import type { StepLabels } from '../recouvrement-queue/recouvrement-queue.logic';
import { stepCodeLabel, stepLabel } from '../recouvrement-queue/recouvrement-queue.logic';
import { RATIONALE_MIN, TEXT_MAX } from '../recouvrement-approvals/recouvrement-case.logic';

/**
 * Règles pures de l'escalade (F.06 phase 2, WP2F.4) : palier client A / B / C (WP2.4) et saut
 * d'étape de relance (WP2.3), alignées sur `DunningOverrideService` et testées sans DOM. Le serveur
 * reste juge (éligibilité, quatre yeux) ; son message s'affiche s'il refuse.
 */

// ── Palier client ────────────────────────────────────────────────────────────

export interface TierView {
  /** Clé i18n du libellé court (« Palier A »). */
  key:     string;
  /** Clé i18n de l'explication (survol / panneau). */
  hintKey: string;
  /** Variante de pastille du tableau de la lib. */
  variant: BadgeVariant;
  /** Classes de pastille hors tableau — littérales et complètes. */
  chip:    string;
  /** Rang de tri (A, B, C). */
  rank:    number;
}

const TIERS: Record<string, TierView> = {
  A: { key: 'RECOUVREMENT.TIER.A', hintKey: 'RECOUVREMENT.TIER.A_HINT', variant: 'primary', chip: 'bg-primary/10 text-primary', rank: 0 },
  B: { key: 'RECOUVREMENT.TIER.B', hintKey: 'RECOUVREMENT.TIER.B_HINT', variant: 'neutral', chip: 'bg-surface-container text-on-surface-variant', rank: 1 },
  C: { key: 'RECOUVREMENT.TIER.C', hintKey: 'RECOUVREMENT.TIER.C_HINT', variant: 'info',    chip: 'bg-info/10 text-info', rank: 2 },
};

/**
 * Pastille du palier d'escalade du client (encours dans l'entité, équivalent EUR) : A = gros encours
 * (escalade décalée), B = standard, C = petit encours (escalade avancée). `null` quand le serveur ne
 * l'a pas calculé (ou serveur de phase 1).
 */
export function tierView(tier: string | null | undefined): TierView | null {
  return TIERS[(tier ?? '').trim().toUpperCase()] ?? null;
}

// ── Saut d'étape : éligibilité ───────────────────────────────────────────────

export interface EligibilityView {
  eligible: boolean;
  /** Clé i18n du constat (éligible, ou la raison du refus). */
  key:      string;
  params:   Record<string, unknown>;
}

/**
 * Ce que le panneau dit de l'éligibilité : le nombre de jours ouvrés sans réponse et le seuil quand
 * c'est éligible ou trop tôt ; la date de la réponse client ; la demande déjà en attente ; le dernier
 * palier ; la proposition déjà traitée. `fmt` met une date ISO en forme (langue de l'écran).
 */
export function overrideEligibilityView(e: OverrideEligibilityDto | null | undefined,
                                        fmt: (iso: string | null) => string): EligibilityView | null {
  if (!e) return null;
  const days = { n: e.workingDays ?? 0, required: e.requiredDays ?? 0 };
  if (e.eligible) return { eligible: true, key: 'RECOUVREMENT.OVERRIDE.ELIGIBLE', params: days };
  switch ((e.reason ?? '').toUpperCase()) {
    case 'TOO_EARLY':         return { eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.TOO_EARLY', params: days };
    case 'NO_DUNNING_ACTION': return { eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.NO_DUNNING_ACTION', params: {} };
    case 'CLIENT_RESPONDED':  return { eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.CLIENT_RESPONDED',
                                       params: { at: fmt(e.lastClientResponseAt) } };
    case 'PENDING_REQUEST':   return { eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.PENDING_REQUEST',
                                       params: { id: e.pendingRequestId ?? '—' } };
    case 'LAST_STEP':         return { eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.LAST_STEP', params: {} };
    case 'NOT_PROPOSED':      return { eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.NOT_PROPOSED', params: {} };
    default:                  return { eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.UNKNOWN', params: { code: e.reason ?? '—' } };
  }
}

// ── Saut d'étape : demande ───────────────────────────────────────────────────

/** Référence de communication : 500 caractères au plus (`REF_MAX`). */
export const OVERRIDE_REF_MAX = 500;

/** Erreur du formulaire de demande (champ + clé i18n), `null` s'il peut partir. */
export function overrideFormError(rationale: string | null | undefined, communicationRef: string | null | undefined):
  { field: 'rationale' | 'communicationRef'; key: string } | null {
  const why = (rationale ?? '').trim().length;
  if (why < RATIONALE_MIN) return { field: 'rationale', key: 'RECOUVREMENT.OVERRIDE.ERRORS.RATIONALE_MIN' };
  if (why > TEXT_MAX) return { field: 'rationale', key: 'RECOUVREMENT.CASE.ERRORS.TEXT_MAX' };
  const ref = (communicationRef ?? '').trim().length;
  if (!ref) return { field: 'communicationRef', key: 'RECOUVREMENT.OVERRIDE.ERRORS.REF_REQUIRED' };
  if (ref > OVERRIDE_REF_MAX) return { field: 'communicationRef', key: 'RECOUVREMENT.OVERRIDE.ERRORS.REF_MAX' };
  return null;
}

/**
 * Lien cliquable d'une référence de communication : seulement une URL http(s) sans espace — tout
 * autre texte (n° de courrier, objet de mail…) s'affiche tel quel, jamais comme lien.
 */
export function communicationHref(ref: string | null | undefined): string | null {
  const v = (ref ?? '').trim();
  return /^https?:\/\/[^\s]+$/i.test(v) ? v : null;
}

// ── Gestes permis (le serveur revérifie) ─────────────────────────────────────

export const ACT_DUNNING_PERMISSION = 'FACT_ACT_DUNNING';
export const APPROVE_OVERRIDE_PERMISSION = 'FACT_APPROVE_DUNNING_OVERRIDE';

/** Bouton « Demander un saut d'étape » : affiché avec FACT_ACT_DUNNING, actif seulement si éligible. */
export function overrideRequestActions(e: Pick<OverrideEligibilityDto, 'eligible'> | null | undefined,
                                       has: (code: string) => boolean): { showButton: boolean; canRequest: boolean } {
  const actor = has(ACT_DUNNING_PERMISSION);
  return { showButton: actor && !!e, canRequest: actor && !!e?.eligible };
}

/**
 * Sur une demande : décider (FACT_APPROVE_DUNNING_OVERRIDE, en attente, jamais la sienne — quatre
 * yeux) ; annuler (le demandeur, FACT_ACT_DUNNING, en attente).
 */
export function overrideDecisionActions(r: Pick<DunningOverrideRequestDto, 'status' | 'requestedBy'>,
                                        me: number | null | undefined, has: (code: string) => boolean):
  { canDecide: boolean; canCancel: boolean; ownRequest: boolean } {
  const pending = (r.status ?? '').toUpperCase() === 'PENDING';
  const own = me != null && r.requestedBy === me;
  return {
    canDecide:  pending && !own && has(APPROVE_OVERRIDE_PERMISSION),
    canCancel:  pending && own && has(ACT_DUNNING_PERMISSION),
    ownRequest: own,
  };
}

// ── Libellés des paliers d'une entité ────────────────────────────────────────

/**
 * Libellé du palier d'une demande de saut d'étape : celui que porte la demande (lot backend BG-P2,
 * `stepLabelFr` / `stepLabelEn`), sinon les libellés connus de l'écran (règles de relance, événements),
 * sinon le code rendu lisible.
 */
export function overrideStepLabel(
  r: Pick<DunningOverrideRequestDto, 'stepCode' | 'stepLabelFr' | 'stepLabelEn'>,
  fallback: StepLabels,
  lang: string | null | undefined,
): string {
  if (r.stepLabelFr?.trim() || r.stepLabelEn?.trim()) {
    return stepLabel({ stepCode: r.stepCode, stepLabelFr: r.stepLabelFr ?? null, stepLabelEn: r.stepLabelEn ?? null }, lang);
  }
  return stepCodeLabel(r.stepCode, fallback, lang);
}

/**
 * Libellés de palier d'une entité à partir des règles de relance : la règle de l'entité remplace
 * celle du groupe (`paysId` null) de même code.
 */
export function stepLabelsForPays(
  rules: readonly { code: string; paysId: number | null; labelFr: string | null; labelEn: string | null }[],
  paysId: number | null | undefined,
): StepLabels {
  const out: StepLabels = {};
  for (const r of rules) if (r.paysId == null) out[r.code] = { stepLabelFr: r.labelFr, stepLabelEn: r.labelEn };
  if (paysId != null) {
    for (const r of rules) if (r.paysId === paysId) out[r.code] = { stepLabelFr: r.labelFr, stepLabelEn: r.labelEn };
  }
  return out;
}
