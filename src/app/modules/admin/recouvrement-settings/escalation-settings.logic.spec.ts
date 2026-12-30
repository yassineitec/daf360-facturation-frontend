import {
  MAX_DELTA_DAYS, WEEK_DAYS, checkEscalation, escalationFormOf, parseInteger, sortWeekDays, toggleWeekDay,
} from './escalation-settings.logic';
import type { EscalationForm, EscalationSettingsDto } from './escalation-settings.logic';

/** Paramètres d'escalade (WP2F.5) — valeurs fictives. */
describe('escalation settings logic', () => {
  const dto: EscalationSettingsDto = {
    paysId: 178, isoCode: 'XX', tierAThresholdEur: 500000, tierCThresholdEur: 100000,
    tierADeltaDays: 15, tierAMinOffsetDays: 30, tierBDeltaDays: 0, tierCDeltaDays: -7,
    weekendDays: ['SUNDAY', 'SATURDAY'], overrideUnresponsiveWorkingDays: 10, paymentPlanGraceDays: 0,
    defaults: true, updatedAt: null, updatedBy: null,
  };
  const form = (over: Partial<EscalationForm> = {}): EscalationForm => ({ ...escalationFormOf(dto), ...over });

  it('escalationFormOf pre-fills the form, weekend sorted Monday → Sunday', () => {
    expect(form().weekendDays).toEqual(['SATURDAY', 'SUNDAY']);
    expect(form().tierCDeltaDays).toBe(-7);
  });

  it('a valid form yields the full replacement request', () => {
    expect(checkEscalation(form())).toEqual({
      errorKey: null, field: null,
      request: {
        tierAThresholdEur: 500000, tierCThresholdEur: 100000, tierADeltaDays: 15, tierAMinOffsetDays: 30,
        tierBDeltaDays: 0, tierCDeltaDays: -7, weekendDays: ['SATURDAY', 'SUNDAY'],
        overrideUnresponsiveWorkingDays: 10, paymentPlanGraceDays: 0,
      },
    });
    // Texts typed in the fields are parsed.
    expect(checkEscalation(form({ tierAThresholdEur: '250 000', tierCDeltaDays: '-3' })).request)
      .toMatchObject({ tierAThresholdEur: 250000, tierCDeltaDays: -3 });
  });

  it('thresholds: non-negative amounts, 0 <= C <= A', () => {
    expect(checkEscalation(form({ tierAThresholdEur: '' }))).toMatchObject({ field: 'tierAThresholdEur', errorKey: 'ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.THRESHOLD' });
    expect(checkEscalation(form({ tierCThresholdEur: -1 })).field).toBe('tierCThresholdEur');
    expect(checkEscalation(form({ tierAThresholdEur: 1000, tierCThresholdEur: 2000 })))
      .toMatchObject({ field: 'tierCThresholdEur', errorKey: 'ADMIN.RECOUVREMENT_SETTINGS.ESCALATION.ERRORS.THRESHOLD_ORDER' });
    expect(checkEscalation(form({ tierAThresholdEur: 1000, tierCThresholdEur: 1000 })).errorKey).toBeNull();
  });

  it('deltas: whole days within ±120; minimum offset >= 0', () => {
    expect(checkEscalation(form({ tierADeltaDays: MAX_DELTA_DAYS + 1 })).field).toBe('tierADeltaDays');
    expect(checkEscalation(form({ tierBDeltaDays: 1.5 })).field).toBe('tierBDeltaDays');
    expect(checkEscalation(form({ tierCDeltaDays: -MAX_DELTA_DAYS })).errorKey).toBeNull();
    expect(checkEscalation(form({ tierCDeltaDays: -(MAX_DELTA_DAYS + 1) })).field).toBe('tierCDeltaDays');
    expect(checkEscalation(form({ tierAMinOffsetDays: -1 })).field).toBe('tierAMinOffsetDays');
  });

  it('weekend: known days, at least one working day (an empty weekend is allowed)', () => {
    expect(checkEscalation(form({ weekendDays: [...WEEK_DAYS] }))).toMatchObject({ field: 'weekendDays' });
    expect(checkEscalation(form({ weekendDays: ['SATURDAY', 'HOLIDAY'] })).field).toBe('weekendDays');
    expect(checkEscalation(form({ weekendDays: [] })).errorKey).toBeNull();
    expect(checkEscalation(form({ weekendDays: ['FRIDAY', 'SATURDAY'] })).request?.weekendDays).toEqual(['FRIDAY', 'SATURDAY']);
  });

  it('override working days 1..365, grace days 0..365', () => {
    expect(checkEscalation(form({ overrideUnresponsiveWorkingDays: 0 })).field).toBe('overrideUnresponsiveWorkingDays');
    expect(checkEscalation(form({ overrideUnresponsiveWorkingDays: 366 })).field).toBe('overrideUnresponsiveWorkingDays');
    expect(checkEscalation(form({ overrideUnresponsiveWorkingDays: 1 })).errorKey).toBeNull();
    expect(checkEscalation(form({ paymentPlanGraceDays: -1 })).field).toBe('paymentPlanGraceDays');
    expect(checkEscalation(form({ paymentPlanGraceDays: 365 })).errorKey).toBeNull();
  });

  it('helpers: parseInteger, sortWeekDays, toggleWeekDay', () => {
    expect(parseInteger(' -7 ')).toBe(-7);
    expect(parseInteger('1.5')).toBeNull();
    expect(parseInteger('')).toBeNull();
    expect(sortWeekDays(['sunday', 'FRIDAY', 'friday'])).toEqual(['FRIDAY', 'SUNDAY']);
    expect(toggleWeekDay(['SATURDAY', 'SUNDAY'], 'FRIDAY')).toEqual(['FRIDAY', 'SATURDAY', 'SUNDAY']);
    expect(toggleWeekDay(['SATURDAY', 'SUNDAY'], 'SUNDAY')).toEqual(['SATURDAY']);
  });
});
