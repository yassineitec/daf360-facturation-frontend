import { REMINDER_TEMPLATE_TOKENS } from '../../payments/reminder-rule.model';
import type { DunningTemplateDto } from '../recouvrement-settings/recouvrement-admin.service';

/**
 * Règles pures de la sous-section « Modèles » de l'échéancier (F.06 WP1F.6) : modèles de relance
 * CLIENT par langue, de l'entité ou du groupe.
 */

export type TemplateLanguage = 'FR' | 'EN';
export const TEMPLATE_LANGUAGES: readonly TemplateLanguage[] = ['FR', 'EN'];
export const TEMPLATE_SUBJECT_MAX = 255;

/**
 * Paliers sans courriel client : le contentieux (J+120, proposition interne — refusé par le
 * serveur) et la revue de compte (J+45, revue interne par les responsables de l'affaire).
 */
export const NO_CLIENT_TEMPLATE_STEPS: readonly string[] = ['CONTENTIEUX', 'REVUE_COMPTE'];

export function hasClientTemplate(stepCode: string | null | undefined): boolean {
  const c = (stepCode ?? '').trim().toUpperCase();
  return !!c && !NO_CLIENT_TEMPLATE_STEPS.includes(c);
}

/** Jeton → clé i18n de sa description (infobulle de la pastille insérable). */
export const TEMPLATE_TOKEN_KEYS: Record<(typeof REMINDER_TEMPLATE_TOKENS)[number], string> = {
  '{invoice}':  'ADMIN.REMINDERS.TEMPLATES.TOKENS.INVOICE',
  '{client}':   'ADMIN.REMINDERS.TEMPLATES.TOKENS.CLIENT',
  '{dueDate}':  'ADMIN.REMINDERS.TEMPLATES.TOKENS.DUE_DATE',
  '{amount}':   'ADMIN.REMINDERS.TEMPLATES.TOKENS.AMOUNT',
  '{currency}': 'ADMIN.REMINDERS.TEMPLATES.TOKENS.CURRENCY',
  '{daysLate}': 'ADMIN.REMINDERS.TEMPLATES.TOKENS.DAYS_LATE',
};

export function templateTokenKey(token: string): string | null {
  return (TEMPLATE_TOKEN_KEYS as Record<string, string>)[token] ?? null;
}

/** Le modèle de l'entité, celui du groupe, et celui qui s'applique (comme `DunningTemplateService.resolve`, langue fixée). */
export interface ResolvedTemplate {
  own:    DunningTemplateDto | null;
  group:  DunningTemplateDto | null;
  source: 'ENTITY' | 'GROUP' | 'NONE';
}

export function resolveTemplate(list: readonly DunningTemplateDto[], stepCode: string, language: TemplateLanguage,
                                paysId: number | null): ResolvedTemplate {
  const same = (t: DunningTemplateDto) =>
    t.stepCode?.toUpperCase() === stepCode.toUpperCase() && (t.language ?? '').toUpperCase() === language;
  const own = paysId != null ? list.find(t => same(t) && t.paysId === paysId) ?? null : null;
  const group = list.find(t => same(t) && t.paysId == null) ?? null;
  const active = (t: DunningTemplateDto | null) => !!t && t.isActive !== false;
  const source = active(own) ? 'ENTITY' : active(group) ? 'GROUP' : 'NONE';
  return { own, group, source };
}

/** Un modèle du groupe (paysId null) ne se modifie qu'avec FACT_SUPER_ADMIN. */
export function canEditTemplateScope(paysId: number | null, isSuperAdmin: boolean): boolean {
  return paysId != null || isSuperAdmin;
}

/** Erreur de saisie d'un modèle (mêmes règles que le serveur), clé i18n ou `null`. */
export function templateError(subject: string, body: string): string | null {
  if (!subject.trim()) return 'ADMIN.REMINDERS.TEMPLATES.ERRORS.SUBJECT_REQUIRED';
  if (subject.trim().length > TEMPLATE_SUBJECT_MAX) return 'ADMIN.REMINDERS.TEMPLATES.ERRORS.SUBJECT_MAX';
  if (!body.trim()) return 'ADMIN.REMINDERS.TEMPLATES.ERRORS.BODY_REQUIRED';
  return null;
}

/** Ajoute un jeton à la fin d'un texte, séparé par une espace si besoin. */
export function appendToken(text: string, token: string): string {
  if (!text) return token;
  return /\s$/.test(text) ? `${text}${token}` : `${text} ${token}`;
}

/** Id de facture saisi pour l'aperçu : entier > 0, sinon `null`. */
export function parseInvoiceId(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}
