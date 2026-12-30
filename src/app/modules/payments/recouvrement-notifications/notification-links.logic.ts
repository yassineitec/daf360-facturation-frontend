import type { RecouvrementNotification } from './recouvrement-notifications.service';
import { notificationTarget } from './recouvrement-notifications.service';
import { isIsoDate } from '../recouvrement-plans/payment-plan.logic';
import { isPeriod } from '../recouvrement-provisions/provision.logic';

/**
 * Libellés et liens profonds des notifications du recouvrement (F.06 phase 2, WP2F.8), en règles
 * pures (testées sans DOM).
 *
 * Le lien part de la CIBLE (`targetType` / `targetId`, V202) plutôt que de la route `link` enregistrée
 * par le serveur : le front choisit l'écran (onglet de la fiche, file, boîte d'approbation, provisions,
 * carte MCR). Une ligne sans cible (antérieure à V202) garde son ancienne route ; une cible inconnue
 * n'ouvre rien.
 */

/** Les occasions connues, dans l'ordre de `RecouvrementNotificationType` (V202 : 15 valeurs). */
export const NOTIFICATION_TYPES = [
  'DUE_TOMORROW', 'STEP_DUE', 'DISPUTE_OPENED', 'DISPUTE_RESOLVED', 'RECEIPT_RECORDED',
  'PROVISION_REVIEW_DUE', 'PAYMENT_PLAN_INSTALMENT_MISSED', 'OVERRIDE_REQUESTED', 'OVERRIDE_DECIDED', 'MCR_DRIFT',
  'CONTENTIOUS_REQUESTED', 'CONTENTIOUS_APPROVED', 'CONTENTIOUS_REJECTED', 'WRITE_OFF_REQUESTED', 'WRITE_OFF_DECIDED',
] as const;

const ICONS: Record<string, string> = {
  DUE_TOMORROW: 'event',
  STEP_DUE: 'forward_to_inbox',
  DISPUTE_OPENED: 'report',
  DISPUTE_RESOLVED: 'task_alt',
  RECEIPT_RECORDED: 'price_check',
  PROVISION_REVIEW_DUE: 'savings',
  PAYMENT_PLAN_INSTALMENT_MISSED: 'event_busy',
  OVERRIDE_REQUESTED: 'skip_next',
  OVERRIDE_DECIDED: 'rule',
  MCR_DRIFT: 'trending_up',
  CONTENTIOUS_REQUESTED: 'gavel',
  CONTENTIOUS_APPROVED: 'gavel',
  CONTENTIOUS_REJECTED: 'gavel',
  WRITE_OFF_REQUESTED: 'money_off',
  WRITE_OFF_DECIDED: 'money_off',
};

/** Libellé FR / EN (clé i18n) et icône d'un type ; un type inconnu reste lisible (« Notification »). */
export function notificationTypeView(type: string | null | undefined): { key: string; icon: string } {
  const t = (type ?? '').trim().toUpperCase();
  return (NOTIFICATION_TYPES as readonly string[]).includes(t)
    ? { key: `RECOUVREMENT.NOTIFICATIONS.TYPE.${t}`, icon: ICONS[t] ?? 'notifications' }
    : { key: 'RECOUVREMENT.NOTIFICATIONS.TYPE.OTHER', icon: 'notifications' };
}

/** Texte du serveur d'une notification, dans la langue de l'écran. */
export interface NotificationText {
  title:   string | null;
  message: string | null;
}

/**
 * Titre et message dans la langue de l'écran (F.06 phase 3, V213) : en anglais, `titleEn` / `messageEn`
 * quand ils existent, sinon le texte français — champ par champ, car une ligne antérieure à V213 n'a pas
 * d'anglais. En français, le texte français (l'anglais seulement s'il manquait). Texte vide = `null`.
 */
export function notificationText(
  n: Pick<RecouvrementNotification, 'title' | 'message'> & { titleEn?: string | null; messageEn?: string | null },
  lang: string | null | undefined,
): NotificationText {
  const en = (lang ?? '').toLowerCase().startsWith('en');
  const pick = (english: string | null | undefined, french: string | null | undefined): string | null => {
    const e = (english ?? '').trim();
    const f = (french ?? '').trim();
    return (en ? e || f : f || e) || null;
  };
  return { title: pick(n.titleEn, n.title), message: pick(n.messageEn, n.message) };
}

/** Écran du tableau de bord (balance âgée) — garde de la route `''` (payments.routes.ts). */
const DASHBOARD_PERMISSIONS = ['FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT'];
/** Carte MCR. */
const KPI_PERMISSION = 'FACT_VIEW_RECOUVREMENT_KPI';

export interface DeepLinkContext {
  /** Point de montage du remote : `/finance` sous le shell, `` en autonome (FinancePaths.root()). */
  root: string;
  has:  (code: string) => boolean;
}

function positiveId(v: string | number | null | undefined): number | null {
  const s = String(v ?? '').trim();
  if (!/^\d{1,18}$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/** « {paysId}:{suffixe} » → l'entité et le suffixe. */
function paysAnd(targetId: string | null | undefined): { paysId: number; rest: string } | null {
  const m = /^(\d{1,18}):(.+)$/.exec((targetId ?? '').trim());
  const paysId = m ? positiveId(m[1]) : null;
  return m && paysId ? { paysId, rest: m[2] } : null;
}

/**
 * URL de navigation (avec le vrai point de montage) d'une notification, `null` = pas de lien.
 *
 * | Cible | Écran |
 * |---|---|
 * | INVOICE | fiche de recouvrement de la facture |
 * | DUNNING_EVENT | file de relance, panneau de l'étape (`?event=`) |
 * | DISPUTE_CASE | fiche, onglet Litiges |
 * | PAYMENT | fiche, onglet Encaissements |
 * | PAYMENT_PLAN | fiche, onglet Plan de paiement (sans facture : liste des plans) |
 * | OVERRIDE_REQUEST | demandé → boîte d'approbation ; décidé → fiche, onglet Relances (sinon la file) |
 * | WRITE_OFF_REQUEST / CONTENTIOUS_REQUEST | demandé → boîte d'approbation ; décidé → fiche, onglet Contentieux et perte |
 * | PROVISION_PERIOD « pays:AAAA-MM » | provisions de cette entité et période |
 * | MCR « pays:AAAA-MM-JJ » | carte MCR du tableau de bord (vue Indicateurs pour qui n'ouvre pas le tableau de bord) |
 */
export function notificationDeepLink(
  n: Pick<RecouvrementNotification, 'type' | 'invoiceId' | 'link'> & { targetType?: string | null; targetId?: string | null },
  ctx: DeepLinkContext,
): string | null {
  const R = `${ctx.root}/recouvrement`;
  const target = (n.targetType ?? '').trim().toUpperCase();
  const type = (n.type ?? '').trim().toUpperCase();
  const invoice = positiveId(n.invoiceId);
  const onInvoice = (tab: string | null) => (invoice ? `${R}/${invoice}${tab ? `?tab=${tab}` : ''}` : null);
  const requested = type.endsWith('_REQUESTED');

  switch (target) {
    case '': // ligne antérieure à V202 : l'ancienne route, si elle est dans le remote
      return notificationTarget(n.link, ctx.root);
    case 'INVOICE': {
      const id = positiveId(n.targetId) ?? invoice;
      return id ? `${R}/${id}` : null;
    }
    case 'DUNNING_EVENT': {
      const id = positiveId(n.targetId);
      return id ? `${R}/queue?event=${id}` : null;
    }
    case 'DISPUTE_CASE':
      return onInvoice('disputes');
    case 'PAYMENT':
      return onInvoice('payments');
    case 'PAYMENT_PLAN':
      return onInvoice('plan') ?? `${R}/plans`;
    case 'OVERRIDE_REQUEST':
      return requested ? `${R}/approvals` : (onInvoice('dunning') ?? `${R}/queue`);
    case 'WRITE_OFF_REQUEST':
    case 'CONTENTIOUS_REQUEST':
      return requested ? `${R}/approvals` : (onInvoice('approvals') ?? `${R}/approvals`);
    case 'PROVISION_PERIOD': {
      const p = paysAnd(n.targetId);
      return p && isPeriod(p.rest) ? `${R}/provisions?paysId=${p.paysId}&period=${p.rest}` : null;
    }
    case 'MCR': {
      const p = paysAnd(n.targetId);
      if (!p || !isIsoDate(p.rest)) return null;
      const dashboard = DASHBOARD_PERMISSIONS.some(ctx.has) && ctx.has(KPI_PERMISSION);
      return dashboard
        ? `${R}?mcr=${p.rest}&mcrPaysId=${p.paysId}`
        : `${R}/kpi?paysId=${p.paysId}&mcr=${p.rest}`;
    }
    default:
      return null;
  }
}
