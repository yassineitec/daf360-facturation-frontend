import {
  REMINDERS_SUMMARY_KEY, REMINDER_STATE_RANK, isReminderPending, isReminderSent, reminderRowState, remindersSummary,
} from './reminder-state.logic';

/** État d'affichage d'une ligne d'échéancier (handledBy, F.06). */
describe('reminderRowState', () => {
  const r = (over: Partial<{ isSent: boolean; isSuspended: boolean; handledBy: string | null }>) =>
    ({ isSent: false, isSuspended: false, handledBy: null, ...over });

  it('labels the recouvrement-handled rows by handledBy, not as "sent"', () => {
    expect(reminderRowState(r({ isSent: true, handledBy: 'PROPOSAL_CREATED' }))).toBe('proposal');
    expect(reminderRowState(r({ isSent: true, handledBy: 'STEP_PASSED' }))).toBe('stepPassed');
    expect(reminderRowState(r({ isSent: true, handledBy: 'SENT' }))).toBe('sent');
  });

  it('null handledBy = pending, or suspended; an old server (no handledBy) keeps "sent"', () => {
    expect(reminderRowState(r({}))).toBe('pending');
    expect(reminderRowState(r({ isSuspended: true }))).toBe('suspended');
    expect(reminderRowState({ isSent: true, isSuspended: false })).toBe('sent');
  });

  it('pending / sent helpers and rank order', () => {
    expect(isReminderPending(r({}))).toBe(true);
    expect(isReminderPending(r({ isSent: true, handledBy: 'PROPOSAL_CREATED' }))).toBe(false);
    expect(isReminderSent(r({ isSent: true, handledBy: 'STEP_PASSED' }))).toBe(false);
    expect(isReminderSent(r({ isSent: true, handledBy: 'SENT' }))).toBe(true);
    expect(REMINDER_STATE_RANK.pending).toBeLessThan(REMINDER_STATE_RANK.proposal);
    expect(REMINDER_STATE_RANK.proposal).toBeLessThan(REMINDER_STATE_RANK.sent);
  });
});

/** Résumé « Relances » de la carte d'identité : la file de relance n'est ni active ni suspendue. */
describe('remindersSummary', () => {
  const r = (over: Partial<{ isSent: boolean; isSuspended: boolean; handledBy: string | null }>) =>
    ({ isSent: false, isSuspended: false, handledBy: null, ...over });

  it('a single row handled by the new flow is "queue", never "suspended"', () => {
    expect(remindersSummary([r({ isSent: true, handledBy: 'PROPOSAL_CREATED' })])).toBe('queue');
    expect(remindersSummary([r({ isSent: true, handledBy: 'STEP_PASSED' })])).toBe('queue');
    // même si le drapeau suspendu traîne sur la ligne, handledBy l'emporte
    expect(remindersSummary([r({ isSent: true, isSuspended: true, handledBy: 'STEP_PASSED' })])).toBe('queue');
  });

  it('active wins while a row is still pending; real suspension stays "suspended"', () => {
    expect(remindersSummary([r({ isSent: true, handledBy: 'STEP_PASSED' }), r({})])).toBe('active');
    expect(remindersSummary([r({ isSent: true, handledBy: 'PROPOSAL_CREATED' }), r({ isSuspended: true })])).toBe('suspended');
    expect(remindersSummary([r({ isSuspended: true })])).toBe('suspended');
  });

  it('nothing upcoming: empty list or everything sent by the old flow', () => {
    expect(remindersSummary([])).toBe('none');
    expect(remindersSummary([r({ isSent: true, handledBy: 'SENT' }), { isSent: true, isSuspended: false }])).toBe('none');
  });

  it('maps every summary to an i18n key; only "suspended" uses the suspended label', () => {
    expect(REMINDERS_SUMMARY_KEY.suspended).toBe('PAYMENTS.DETAIL.REMINDERS.SUSPENDED');
    expect(REMINDERS_SUMMARY_KEY.queue).toBe('RECOUVREMENT.REMINDER_STATE.SUMMARY_QUEUE');
    expect(REMINDERS_SUMMARY_KEY.plan).toBe('RECOUVREMENT.PLAN.SUMMARY_SUSPENDED');
    expect(new Set(Object.values(REMINDERS_SUMMARY_KEY)).size).toBe(5);
  });

  // F.06 phase 2 (WP2F.3) : un plan ACTIVE suspend la relance, quelles que soient les lignes.
  it('an active payment plan wins over pending, suspended and queue rows', () => {
    expect(remindersSummary([r({})], { planActive: true })).toBe('plan');
    expect(remindersSummary([r({ isSuspended: true })], { planActive: true })).toBe('plan');
    expect(remindersSummary([], { planActive: true })).toBe('plan');
    expect(remindersSummary([r({})], { planActive: false })).toBe('active');
  });
});
