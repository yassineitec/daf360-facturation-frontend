import {
  dunningActionKey, dunningStatusView, eventStepLabel, hasMail, mailOutcomeKey, receivableAgingLabel,
} from './recouvrement-timeline.logic';

/** Chronologie de relance et créance de la fiche — données fictives. */
describe('recouvrement timeline logic', () => {
  it('status chip per event status', () => {
    expect(dunningStatusView('PROPOSED').key).toBe('RECOUVREMENT.TIMELINE.STATUS.PROPOSED');
    expect(dunningStatusView('done').chip).toContain('teal');
    expect(dunningStatusView('SUPERSEDED').key).toBe('RECOUVREMENT.TIMELINE.STATUS.SUPERSEDED');
    expect(dunningStatusView('WHATEVER').key).toBe('');
  });

  it('action and mail outcome keys, null when unknown', () => {
    expect(dunningActionKey('CALL_LOGGED')).toBe('RECOUVREMENT.TIMELINE.ACTION.CALL_LOGGED');
    expect(dunningActionKey(null)).toBeNull();
    expect(dunningActionKey('FAX')).toBeNull();
    expect(mailOutcomeKey('SUNK')).toBe('RECOUVREMENT.TIMELINE.OUTCOME.SUNK');
    expect(mailOutcomeKey('')).toBeNull();
  });

  it('step label in the screen language, code as last resort', () => {
    const e = { stepCode: 'J_PLUS_30', stepLabelFr: 'Relance 1', stepLabelEn: 'Reminder 1' };
    expect(eventStepLabel(e, 'fr')).toBe('Relance 1');
    expect(eventStepLabel(e, 'en')).toBe('Reminder 1');
    expect(eventStepLabel({ ...e, stepLabelEn: null }, 'en')).toBe('Relance 1');
    expect(eventStepLabel({ stepCode: 'X', stepLabelFr: null, stepLabelEn: null }, 'fr')).toBe('X');
  });

  it('hasMail and receivable aging label', () => {
    expect(hasMail({ emailSubject: ' ', emailBody: null })).toBe(false);
    expect(hasMail({ emailSubject: 'Objet fictif', emailBody: null })).toBe(true);
    const rec = { agingBucket: '31-60', agingLabelFr: '31 à 60 j', agingLabelEn: '31–60 d' };
    expect(receivableAgingLabel(rec, 'fr')).toBe('31 à 60 j');
    expect(receivableAgingLabel(rec, 'en')).toBe('31–60 d');
    expect(receivableAgingLabel({ ...rec, agingBucket: null }, 'fr')).toBeNull();
    expect(receivableAgingLabel(null, 'fr')).toBeNull();
  });
});
