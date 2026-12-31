import {
  agingBucketLabel, agingBucketRank, canSend, decrementCount, isContentiousStep,
  mailModeBannerKey, sendOutcomeKind, stepCodeLabel, stepLabel, stepLabelsFrom, stepRank, withoutEvent,
} from './recouvrement-queue.logic';

describe('recouvrement queue logic', () => {
  describe('sendOutcomeKind', () => {
    it('SENT and SUNK remove the row', () => {
      expect(sendOutcomeKind({ mailOutcome: 'SENT' })).toBe('done');
      expect(sendOutcomeKind({ mailOutcome: 'SUNK' })).toBe('done');
      expect(sendOutcomeKind({ mailOutcome: 'sunk' })).toBe('done');
    });

    it('DISABLED, FAILED, NOT_SENT_STUB, NO_RECIPIENT, null keep the row', () => {
      for (const o of ['DISABLED', 'FAILED', 'NOT_SENT_STUB', 'NO_RECIPIENT', null]) {
        expect(sendOutcomeKind({ mailOutcome: o })).toBe('kept');
      }
      expect(sendOutcomeKind(null)).toBe('kept');
    });
  });

  it('mailModeBannerKey: LIVE has no banner, test modes and unknown do', () => {
    expect(mailModeBannerKey('LIVE')).toBeNull();
    expect(mailModeBannerKey('SINK')).toBe('RECOUVREMENT.QUEUE.MAIL_MODE.SINK');
    expect(mailModeBannerKey('DISABLED')).toBe('RECOUVREMENT.QUEUE.MAIL_MODE.DISABLED');
    expect(mailModeBannerKey(undefined)).toBe('RECOUVREMENT.QUEUE.MAIL_MODE.UNKNOWN');
  });

  it('canSend needs SEND_EMAIL and an available client draft', () => {
    expect(canSend({ suggestedAction: 'SEND_EMAIL', clientDraftAvailable: true })).toBe(true);
    expect(canSend({ suggestedAction: 'SEND_EMAIL', clientDraftAvailable: false })).toBe(false);
    expect(canSend({ suggestedAction: 'LOG_ACTION', clientDraftAvailable: true })).toBe(false);
    expect(canSend({ suggestedAction: 'REQUEST_CONTENTIOUS', clientDraftAvailable: false })).toBe(false);
    expect(canSend(null)).toBe(false);
  });

  it('isContentiousStep follows suggestedAction', () => {
    expect(isContentiousStep({ suggestedAction: 'REQUEST_CONTENTIOUS' })).toBe(true);
    expect(isContentiousStep({ suggestedAction: 'SEND_EMAIL' })).toBe(false);
  });

  it('stepLabel picks the language, then the other, then the code', () => {
    const row = { stepCode: 'J_PLUS_30', stepLabelFr: 'Relance 30 j', stepLabelEn: '30-day reminder' };
    expect(stepLabel(row, 'fr')).toBe('Relance 30 j');
    expect(stepLabel(row, 'en')).toBe('30-day reminder');
    expect(stepLabel({ ...row, stepLabelEn: null }, 'en')).toBe('Relance 30 j');
    expect(stepLabel({ stepCode: 'X', stepLabelFr: null, stepLabelEn: null }, 'fr')).toBe('X');
  });

  it('agingBucketLabel mirrors the server labels', () => {
    expect(agingBucketLabel('NOT_DUE', 'fr')).toBe('Non échue');
    expect(agingBucketLabel('NOT_DUE', 'en')).toBe('Not due');
    expect(agingBucketLabel('1-30', 'fr')).toBe('1 à 30 j');
    expect(agingBucketLabel('31-60', 'en')).toBe('31–60 d');
    expect(agingBucketLabel('361+', 'fr')).toBe('Plus de 360 j');
    expect(agingBucketLabel('91+', 'en')).toBe('Over 90 d');
    expect(agingBucketLabel(null, 'fr')).toBe('—');
  });

  it('orders buckets and steps', () => {
    expect(['61-90', 'NOT_DUE', '91+', '1-30'].sort((a, b) => agingBucketRank(a) - agingBucketRank(b)))
      .toEqual(['NOT_DUE', '1-30', '61-90', '91+']);
    expect(['CONTENTIEUX', 'J_PLUS_30', 'J_MINUS_7', 'J_PLUS_7'].sort((a, b) => stepRank(a) - stepRank(b)))
      .toEqual(['J_MINUS_7', 'J_PLUS_7', 'J_PLUS_30', 'CONTENTIEUX']);
  });

  it('withoutEvent and decrementCount update the local queue', () => {
    expect(withoutEvent([{ id: 1 }, { id: 2 }], 1)).toEqual([{ id: 2 }]);
    expect(decrementCount({ J_PLUS_7: 2, J_PLUS_30: 0 }, 'J_PLUS_7')).toEqual({ J_PLUS_7: 1, J_PLUS_30: 0 });
    expect(decrementCount({ J_PLUS_30: 0 }, 'J_PLUS_30')).toEqual({ J_PLUS_30: 0 });
    expect(decrementCount({}, 'X')).toEqual({});
  });
});

/** F.06 phase 2 : libellé d'un code de palier seul (plan de paiement, saut d'étape). */
describe('step code labels', () => {
  const labels = stepLabelsFrom([
    { stepCode: 'LETTRE_FORMELLE', stepLabelFr: 'Lettre formelle', stepLabelEn: 'Formal letter' },
    { stepCode: 'LETTRE_FORMELLE', stepLabelFr: 'Autre libellé', stepLabelEn: null },
    { stepCode: 'SANS_LIBELLE', stepLabelFr: null, stepLabelEn: null },
  ]);

  it('stepLabelsFrom keeps the first labelled row per code', () => {
    expect(labels).toEqual({ LETTRE_FORMELLE: { stepLabelFr: 'Lettre formelle', stepLabelEn: 'Formal letter' } });
  });

  it('stepCodeLabel: known label in the screen language, else the readable code', () => {
    expect(stepCodeLabel('LETTRE_FORMELLE', labels, 'fr')).toBe('Lettre formelle');
    expect(stepCodeLabel('LETTRE_FORMELLE', labels, 'en')).toBe('Formal letter');
    expect(stepCodeLabel('APPEL_DIRECT', labels, 'fr')).toBe('Appel direct');
    expect(stepCodeLabel(null, labels, 'fr')).toBe('—');
  });
});
