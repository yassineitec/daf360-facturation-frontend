import {
  OVERRIDE_REF_MAX, communicationHref, overrideDecisionActions, overrideEligibilityView, overrideFormError,
  overrideRequestActions, overrideStepLabel, stepLabelsForPays, tierView,
} from './escalation.logic';
import type { OverrideEligibilityDto } from '../recouvrement-queue/recouvrement-dunning.model';

/** Palier client et saut d'étape (WP2F.4) — données fictives uniquement. */
describe('escalation logic', () => {
  describe('tierView', () => {
    it('maps A / B / C to label, hint, badge variant and rank', () => {
      expect(tierView('A')).toMatchObject({ key: 'RECOUVREMENT.TIER.A', hintKey: 'RECOUVREMENT.TIER.A_HINT', variant: 'primary', rank: 0 });
      expect(tierView('b')).toMatchObject({ key: 'RECOUVREMENT.TIER.B', variant: 'neutral', rank: 1 });
      expect(tierView(' C ')).toMatchObject({ key: 'RECOUVREMENT.TIER.C', variant: 'info', rank: 2 });
    });

    it('no chip when the server did not compute it (or a phase 1 server)', () => {
      expect(tierView(null)).toBeNull();
      expect(tierView(undefined)).toBeNull();
      expect(tierView('Z')).toBeNull();
    });
  });

  describe('overrideEligibilityView', () => {
    const fmt = (iso: string | null) => (iso ? `D(${iso.slice(0, 10)})` : '—');
    const base: OverrideEligibilityDto = {
      dunningEventId: 9, eligible: false, reason: null, workingDays: 4, requiredDays: 10,
      lastActionAt: '2026-12-01T09:00:00Z', lastClientResponseAt: null, pendingRequestId: null,
    };

    it('eligible: days without response and threshold', () => {
      expect(overrideEligibilityView({ ...base, eligible: true, workingDays: 12 }, fmt))
        .toEqual({ eligible: true, key: 'RECOUVREMENT.OVERRIDE.ELIGIBLE', params: { n: 12, required: 10 } });
    });

    it('every refusal reason has its own message', () => {
      expect(overrideEligibilityView({ ...base, reason: 'TOO_EARLY' }, fmt))
        .toEqual({ eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.TOO_EARLY', params: { n: 4, required: 10 } });
      expect(overrideEligibilityView({ ...base, reason: 'NO_DUNNING_ACTION' }, fmt)?.key)
        .toBe('RECOUVREMENT.OVERRIDE.REASON.NO_DUNNING_ACTION');
      expect(overrideEligibilityView({ ...base, reason: 'CLIENT_RESPONDED', lastClientResponseAt: '2026-12-05T10:00:00Z' }, fmt))
        .toEqual({ eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.CLIENT_RESPONDED', params: { at: 'D(2026-12-05)' } });
      expect(overrideEligibilityView({ ...base, reason: 'PENDING_REQUEST', pendingRequestId: 31 }, fmt)?.params).toEqual({ id: 31 });
      expect(overrideEligibilityView({ ...base, reason: 'LAST_STEP' }, fmt)?.key).toBe('RECOUVREMENT.OVERRIDE.REASON.LAST_STEP');
      expect(overrideEligibilityView({ ...base, reason: 'NOT_PROPOSED' }, fmt)?.key).toBe('RECOUVREMENT.OVERRIDE.REASON.NOT_PROPOSED');
      expect(overrideEligibilityView({ ...base, reason: 'NEW_CODE' }, fmt))
        .toEqual({ eligible: false, key: 'RECOUVREMENT.OVERRIDE.REASON.UNKNOWN', params: { code: 'NEW_CODE' } });
      expect(overrideEligibilityView(null, fmt)).toBeNull();
    });
  });

  describe('request form', () => {
    it('rationale >= 20 characters and a communication reference are required', () => {
      expect(overrideFormError('trop court', 'REF-1')).toEqual({ field: 'rationale', key: 'RECOUVREMENT.OVERRIDE.ERRORS.RATIONALE_MIN' });
      expect(overrideFormError('x'.repeat(2001), 'REF-1')?.key).toBe('RECOUVREMENT.CASE.ERRORS.TEXT_MAX');
      expect(overrideFormError('Client injoignable depuis la lettre formelle', '  '))
        .toEqual({ field: 'communicationRef', key: 'RECOUVREMENT.OVERRIDE.ERRORS.REF_REQUIRED' });
      expect(overrideFormError('Client injoignable depuis la lettre formelle', 'x'.repeat(OVERRIDE_REF_MAX + 1))?.key)
        .toBe('RECOUVREMENT.OVERRIDE.ERRORS.REF_MAX');
      expect(overrideFormError('Client injoignable depuis la lettre formelle', 'Courrier n° 0000-TEST')).toBeNull();
    });

    it('communicationHref: only http(s) URLs become links', () => {
      expect(communicationHref('https://example.test/mail/123')).toBe('https://example.test/mail/123');
      expect(communicationHref(' http://example.test/x ')).toBe('http://example.test/x');
      expect(communicationHref('javascript:alert(1)')).toBeNull();
      expect(communicationHref('Courrier n° 12 du 3 décembre')).toBeNull();
      expect(communicationHref(null)).toBeNull();
    });
  });

  describe('permission-driven actions', () => {
    const has = (...codes: string[]) => (c: string) => codes.includes(c);

    it('request button: shown with FACT_ACT_DUNNING, enabled only when eligible', () => {
      expect(overrideRequestActions({ eligible: true }, has('FACT_ACT_DUNNING'))).toEqual({ showButton: true, canRequest: true });
      expect(overrideRequestActions({ eligible: false }, has('FACT_ACT_DUNNING'))).toEqual({ showButton: true, canRequest: false });
      expect(overrideRequestActions({ eligible: true }, has('FACT_VIEW_RECOUVREMENT_QUEUE'))).toEqual({ showButton: false, canRequest: false });
      expect(overrideRequestActions(null, has('FACT_ACT_DUNNING'))).toEqual({ showButton: false, canRequest: false });
    });

    it('decide with FACT_APPROVE_DUNNING_OVERRIDE, never on one\'s own request; requester cancels', () => {
      const pendingByOther = { status: 'PENDING', requestedBy: 7 };
      const pendingByMe = { status: 'PENDING', requestedBy: 42 };
      expect(overrideDecisionActions(pendingByOther, 42, has('FACT_APPROVE_DUNNING_OVERRIDE')))
        .toEqual({ canDecide: true, canCancel: false, ownRequest: false });
      expect(overrideDecisionActions(pendingByMe, 42, has('FACT_APPROVE_DUNNING_OVERRIDE', 'FACT_ACT_DUNNING')))
        .toEqual({ canDecide: false, canCancel: true, ownRequest: true });
      expect(overrideDecisionActions({ status: 'APPROVED', requestedBy: 42 }, 42, has('FACT_ACT_DUNNING')).canCancel).toBe(false);
      expect(overrideDecisionActions(pendingByOther, 42, has('FACT_ACT_DUNNING')).canDecide).toBe(false);
    });
  });

  it('stepLabelsForPays: the entity rule replaces the group rule of the same code', () => {
    const rules = [
      { code: 'LETTRE_FORMELLE', paysId: null, labelFr: 'Lettre formelle', labelEn: 'Formal letter' },
      { code: 'LETTRE_FORMELLE', paysId: 53, labelFr: 'Mise en demeure', labelEn: 'Formal notice' },
      { code: 'APPEL_DIRECT', paysId: 178, labelFr: 'Appel direct', labelEn: 'Direct call' },
    ];
    expect(stepLabelsForPays(rules, 53)).toEqual({ LETTRE_FORMELLE: { stepLabelFr: 'Mise en demeure', stepLabelEn: 'Formal notice' } });
    expect(stepLabelsForPays(rules, null)).toEqual({ LETTRE_FORMELLE: { stepLabelFr: 'Lettre formelle', stepLabelEn: 'Formal letter' } });
  });

  it('overrideStepLabel: the label carried by the request first (BG-P2), else the known labels, else the readable code', () => {
    const fallback = { LETTRE_FORMELLE: { stepLabelFr: 'Lettre (règle)', stepLabelEn: 'Letter (rule)' } };
    const carried = { stepCode: 'LETTRE_FORMELLE', stepLabelFr: 'Mise en demeure', stepLabelEn: 'Formal notice' };
    expect(overrideStepLabel(carried, fallback, 'fr')).toBe('Mise en demeure');
    expect(overrideStepLabel(carried, fallback, 'en')).toBe('Formal notice');
    expect(overrideStepLabel({ stepCode: 'LETTRE_FORMELLE', stepLabelFr: 'Seulement FR', stepLabelEn: null }, fallback, 'en')).toBe('Seulement FR');
    expect(overrideStepLabel({ stepCode: 'LETTRE_FORMELLE', stepLabelFr: null, stepLabelEn: null }, fallback, 'en')).toBe('Letter (rule)');
    expect(overrideStepLabel({ stepCode: 'APPEL_DIRECT' }, {}, 'fr')).toBe('Appel direct');
  });
});
