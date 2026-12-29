import { REMINDER_STATE_RANK, isReminderPending, isReminderSent, reminderRowState } from './reminder-state.logic';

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
