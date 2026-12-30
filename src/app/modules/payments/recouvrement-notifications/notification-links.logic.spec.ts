import { NOTIFICATION_TYPES, notificationDeepLink, notificationText, notificationTypeView } from './notification-links.logic';
import type { DeepLinkContext } from './notification-links.logic';

/** Textes fictifs d'une notification (FR toujours, EN depuis V213). */
function texts(title: string | null, message: string | null, titleEn?: string | null, messageEn?: string | null) {
  return { title, message, titleEn, messageEn };
}

describe('notification text language (F.06 phase 3, V213)', () => {
  it('English UI: titleEn / messageEn when present', () => {
    expect(notificationText(texts('Échéance demain', 'Facture fictive à échéance', 'Due tomorrow', 'Fake invoice due'), 'en'))
      .toEqual({ title: 'Due tomorrow', message: 'Fake invoice due' });
  });

  it('English UI, row older than V213 (no English text): French fallback, field by field', () => {
    expect(notificationText(texts('Échéance demain', 'Facture fictive à échéance', null, null), 'en'))
      .toEqual({ title: 'Échéance demain', message: 'Facture fictive à échéance' });
    expect(notificationText(texts('Échéance demain', 'Facture fictive à échéance'), 'en-GB'))
      .toEqual({ title: 'Échéance demain', message: 'Facture fictive à échéance' });
    expect(notificationText(texts('Échéance demain', 'Facture fictive à échéance', 'Due tomorrow', '   '), 'en'))
      .toEqual({ title: 'Due tomorrow', message: 'Facture fictive à échéance' });
  });

  it('French UI: always the French text, English only if French is missing; blanks read as null', () => {
    expect(notificationText(texts('Échéance demain', 'Facture fictive', 'Due tomorrow', 'Fake invoice'), 'fr'))
      .toEqual({ title: 'Échéance demain', message: 'Facture fictive' });
    expect(notificationText(texts(null, '', 'Due tomorrow', null), 'fr')).toEqual({ title: 'Due tomorrow', message: null });
    expect(notificationText(texts(null, null), null)).toEqual({ title: null, message: null });
  });
});

/** Notification fictive : seuls type, cible, facture et route enregistrée comptent ici. */
function notif(type: string, targetType: string | null, targetId: string | null, invoiceId: number | null = 77,
               link: string | null = null) {
  return { type, targetType, targetId, invoiceId, link };
}

const ALL: DeepLinkContext = { root: '/finance', has: () => true };
const KPI_ONLY: DeepLinkContext = { root: '/finance', has: c => c === 'FACT_VIEW_RECOUVREMENT_KPI' };

describe('notification labels', () => {
  it('every server type has a FR/EN label key and an icon; unknown types stay readable', () => {
    expect(NOTIFICATION_TYPES.length).toBe(15);
    for (const t of NOTIFICATION_TYPES) {
      const v = notificationTypeView(t);
      expect(v.key).toBe(`RECOUVREMENT.NOTIFICATIONS.TYPE.${t}`);
      expect(v.icon).not.toBe('');
    }
    expect(notificationTypeView('mcr_drift').key).toBe('RECOUVREMENT.NOTIFICATIONS.TYPE.MCR_DRIFT');
    expect(notificationTypeView('SOMETHING_NEW')).toEqual({ key: 'RECOUVREMENT.NOTIFICATIONS.TYPE.OTHER', icon: 'notifications' });
    expect(notificationTypeView(null).key).toBe('RECOUVREMENT.NOTIFICATIONS.TYPE.OTHER');
  });
});

describe('notificationDeepLink', () => {
  it('INVOICE / DUNNING_EVENT / DISPUTE_CASE / PAYMENT open the invoice, the queue panel or an invoice tab', () => {
    expect(notificationDeepLink(notif('DUE_TOMORROW', 'INVOICE', '77'), ALL)).toBe('/finance/recouvrement/77');
    expect(notificationDeepLink(notif('STEP_DUE', 'DUNNING_EVENT', '12'), ALL)).toBe('/finance/recouvrement/queue?event=12');
    expect(notificationDeepLink(notif('DISPUTE_OPENED', 'DISPUTE_CASE', '5'), ALL)).toBe('/finance/recouvrement/77?tab=disputes');
    expect(notificationDeepLink(notif('RECEIPT_RECORDED', 'PAYMENT', '9'), ALL)).toBe('/finance/recouvrement/77?tab=payments');
    expect(notificationDeepLink(notif('RECEIPT_RECORDED', 'PAYMENT', '9', null), ALL)).toBeNull();
  });

  it('PAYMENT_PLAN opens the plan tab, or the plans list without an invoice', () => {
    expect(notificationDeepLink(notif('PAYMENT_PLAN_INSTALMENT_MISSED', 'PAYMENT_PLAN', '3'), ALL)).toBe('/finance/recouvrement/77?tab=plan');
    expect(notificationDeepLink(notif('PAYMENT_PLAN_INSTALMENT_MISSED', 'PAYMENT_PLAN', '3', null), ALL)).toBe('/finance/recouvrement/plans');
  });

  it('requests go to the approvals inbox; decisions to the invoice tab', () => {
    expect(notificationDeepLink(notif('OVERRIDE_REQUESTED', 'OVERRIDE_REQUEST', '4'), ALL)).toBe('/finance/recouvrement/approvals');
    expect(notificationDeepLink(notif('OVERRIDE_DECIDED', 'OVERRIDE_REQUEST', '4'), ALL)).toBe('/finance/recouvrement/77?tab=dunning');
    expect(notificationDeepLink(notif('OVERRIDE_DECIDED', 'OVERRIDE_REQUEST', '4', null), ALL)).toBe('/finance/recouvrement/queue');
    expect(notificationDeepLink(notif('WRITE_OFF_REQUESTED', 'WRITE_OFF_REQUEST', '8'), ALL)).toBe('/finance/recouvrement/approvals');
    expect(notificationDeepLink(notif('WRITE_OFF_DECIDED', 'WRITE_OFF_REQUEST', '8'), ALL)).toBe('/finance/recouvrement/77?tab=approvals');
    expect(notificationDeepLink(notif('CONTENTIOUS_REQUESTED', 'CONTENTIOUS_REQUEST', '6'), ALL)).toBe('/finance/recouvrement/approvals');
    expect(notificationDeepLink(notif('CONTENTIOUS_APPROVED', 'CONTENTIOUS_REQUEST', '6'), ALL)).toBe('/finance/recouvrement/77?tab=approvals');
    expect(notificationDeepLink(notif('CONTENTIOUS_REJECTED', 'CONTENTIOUS_REQUEST', '6', null), ALL)).toBe('/finance/recouvrement/approvals');
  });

  it('PROVISION_PERIOD "pays:YYYY-MM" opens the provisions of that entity and period', () => {
    expect(notificationDeepLink(notif('PROVISION_REVIEW_DUE', 'PROVISION_PERIOD', '53:2026-11', null), ALL))
      .toBe('/finance/recouvrement/provisions?paysId=53&period=2026-11');
    expect(notificationDeepLink(notif('PROVISION_REVIEW_DUE', 'PROVISION_PERIOD', '53:2026-13', null), ALL)).toBeNull();
    expect(notificationDeepLink(notif('PROVISION_REVIEW_DUE', 'PROVISION_PERIOD', 'x:2026-11', null), ALL)).toBeNull();
  });

  it('MCR "pays:YYYY-MM-DD" opens the dashboard card, or the KPI view for a user without the dashboard', () => {
    expect(notificationDeepLink(notif('MCR_DRIFT', 'MCR', '53:2026-12-30', null), ALL))
      .toBe('/finance/recouvrement?mcr=2026-12-30&mcrPaysId=53');
    expect(notificationDeepLink(notif('MCR_DRIFT', 'MCR', '53:2026-12-30', null), KPI_ONLY))
      .toBe('/finance/recouvrement/kpi?paysId=53&mcr=2026-12-30');
    expect(notificationDeepLink(notif('MCR_DRIFT', 'MCR', '53:30/12/2026', null), ALL)).toBeNull();
  });

  it('unknown targets open nothing; rows without a target keep their stored route; the mount point is used', () => {
    expect(notificationDeepLink(notif('STEP_DUE', 'SOMETHING', '1'), ALL)).toBeNull();
    expect(notificationDeepLink(notif('STEP_DUE', 'DUNNING_EVENT', 'abc'), ALL)).toBeNull();
    expect(notificationDeepLink(notif('STEP_DUE', null, null, 77, '/finance/recouvrement/queue?event=3'), ALL))
      .toBe('/finance/recouvrement/queue?event=3');
    expect(notificationDeepLink(notif('STEP_DUE', null, null, 77, 'https://ailleurs.example/x'), ALL)).toBeNull();
    expect(notificationDeepLink(notif('DUE_TOMORROW', 'INVOICE', '77'), { root: '', has: () => true })).toBe('/recouvrement/77');
  });
});
