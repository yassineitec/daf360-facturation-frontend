import type { DunningEventHistoryDto } from '../recouvrement-approvals/recouvrement-case.model';
import {
  dunningActionKey, dunningStatusView, eventStepLabel, hasMail, isActionedDunningEvent, latestReminderSentAt,
  mailOutcomeKey, receivableAgingLabel,
} from './recouvrement-timeline.logic';

type DunningEventPick = Pick<DunningEventHistoryDto, 'status' | 'action' | 'actedAt' | 'mailOutcome'>;

/** Chronologie de relance et créance de la fiche — données fictives. */
describe('recouvrement timeline logic', () => {
  it('status chip per event status', () => {
    expect(dunningStatusView('PROPOSED').key).toBe('RECOUVREMENT.TIMELINE.STATUS.PROPOSED');
    expect(dunningStatusView('done').chip).toContain('teal');
    expect(dunningStatusView('SUPERSEDED').key).toBe('RECOUVREMENT.TIMELINE.STATUS.SUPERSEDED');
    // Phase 2 : étape sautée sur approbation du Country Director.
    expect(dunningStatusView('OVERRIDDEN')).toMatchObject({ key: 'RECOUVREMENT.TIMELINE.STATUS.OVERRIDDEN', icon: 'skip_next' });
    expect(dunningStatusView('WHATEVER').key).toBe('');
  });

  it('action and mail outcome keys, null when unknown', () => {
    expect(dunningActionKey('CALL_LOGGED')).toBe('RECOUVREMENT.TIMELINE.ACTION.CALL_LOGGED');
    expect(dunningActionKey(null)).toBeNull();
    expect(dunningActionKey('FAX')).toBeNull();
    expect(dunningActionKey('CLIENT_RESPONSE')).toBe('RECOUVREMENT.TIMELINE.ACTION.CLIENT_RESPONSE');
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
  describe('last reminder sent (legacy reminders + dunning queue)', () => {
    const ev = (o: Partial<{ status: string; action: string | null; actedAt: string | null; mailOutcome: string | null }>) =>
      ({ status: 'DONE', action: 'EMAIL_SENT', actedAt: '2026-12-10T09:00:00Z', mailOutcome: 'SENT', ...o } as DunningEventPick);

    it('counts only DONE events with a known action, a date and a delivered mail', () => {
      expect(isActionedDunningEvent(ev({}))).toBe(true);
      expect(isActionedDunningEvent(ev({ mailOutcome: 'SUNK' }))).toBe(true);        // mode test = envoyé à l'affichage
      expect(isActionedDunningEvent(ev({ mailOutcome: null }))).toBe(true);
      expect(isActionedDunningEvent(ev({ action: 'CALL_LOGGED', mailOutcome: null }))).toBe(true);
      expect(isActionedDunningEvent(ev({ action: 'LETTER_SENT', mailOutcome: null }))).toBe(true);
      expect(isActionedDunningEvent(ev({ status: 'PROPOSED' }))).toBe(false);
      expect(isActionedDunningEvent(ev({ status: 'SUPERSEDED' }))).toBe(false);
      expect(isActionedDunningEvent(ev({ actedAt: null }))).toBe(false);
      expect(isActionedDunningEvent(ev({ action: null }))).toBe(false);
      expect(isActionedDunningEvent(ev({ mailOutcome: 'FAILED' }))).toBe(false);
      expect(isActionedDunningEvent(ev({ mailOutcome: 'DISABLED' }))).toBe(false);
      // Une réponse du client (phase 2) n'est pas une relance envoyée.
      expect(isActionedDunningEvent(ev({ action: 'CLIENT_RESPONSE', mailOutcome: null }))).toBe(false);
    });

    it('legacy only, queue only, none', () => {
      expect(latestReminderSentAt('2026-11-01T08:00:00Z', [])).toBe('2026-11-01T08:00:00Z');
      expect(latestReminderSentAt(null, [ev({ mailOutcome: 'SUNK' })])).toBe('2026-12-10T09:00:00Z');
      expect(latestReminderSentAt(null, [ev({ status: 'PROPOSED' })])).toBeNull();
      expect(latestReminderSentAt(undefined, null)).toBeNull();
    });

    it('keeps the most recent of both sources, whatever the offset format', () => {
      const events = [
        ev({ actedAt: '2026-12-05T10:00:00+01:00' }),
        ev({ actedAt: '2026-12-12T10:00:00+01:00', action: 'CALL_LOGGED', mailOutcome: null }),
        ev({ actedAt: '2026-12-20T10:00:00Z', mailOutcome: 'FAILED' }),          // pas parti : ignoré
      ];
      expect(latestReminderSentAt('2026-12-01T08:00:00', events)).toBe('2026-12-12T10:00:00+01:00');
      expect(latestReminderSentAt('2026-12-15T08:00:00Z', events)).toBe('2026-12-15T08:00:00Z');
    });
  });
});
