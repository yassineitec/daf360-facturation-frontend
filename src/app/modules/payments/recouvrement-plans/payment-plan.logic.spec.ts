import { HttpErrorResponse } from '@angular/common/http';
import {
  MAX_INSTALMENTS, activePlan, addMonthsIso, cancelReasonError, checkPlanDraft, dunningSuspendedByPlan,
  instalmentErrorField, instalmentStatusView, isIsoDate, mergePlans, nextDueInstalment, nextInstalment, paidCount,
  planActions, planListEntity, planListOutcome, planNotesError, planStatusCounts, planStatusView, roundToCurrency,
  sameAmountInCurrency, splitEvenly, toMinor,
} from './payment-plan.logic';
import { scopedEntities } from '../recouvrement-provisions/provision.logic';

/** Règles des plans de paiement (WP2F.3) — données fictives uniquement. */
describe('payment plan logic', () => {
  const TODAY = '2026-12-30';

  describe('currency decimals (backend sameAmount: TND 3, others 2)', () => {
    it('toMinor rounds half up and absorbs float noise', () => {
      expect(toMinor(1.005, 2)).toBe(101);
      expect(toMinor(1.004, 2)).toBe(100);
      expect(toMinor(10.0005, 3)).toBe(10001);
      expect(toMinor(-1.5, 0)).toBe(-2);
    });

    it('sameAmountInCurrency compares at the currency rounding', () => {
      expect(sameAmountInCurrency(100.004, 100, 'EUR')).toBe(true);
      expect(sameAmountInCurrency(100.005, 100, 'EUR')).toBe(false);
      expect(sameAmountInCurrency(100.004, 100, 'TND')).toBe(false);
      expect(sameAmountInCurrency(100.0004, 100, 'TND')).toBe(true);
      expect(sameAmountInCurrency(33.333 + 33.333 + 33.334, 100, 'EUR')).toBe(true);
      expect(sameAmountInCurrency(50, 50, null)).toBe(true);
    });

    it('roundToCurrency', () => {
      expect(roundToCurrency(0.1 + 0.2, 'EUR')).toBe(0.3);
      expect(roundToCurrency(1.2345, 'TND')).toBe(1.235);
    });
  });

  describe('dates', () => {
    it('isIsoDate rejects impossible dates', () => {
      expect(isIsoDate('2027-02-28')).toBe(true);
      expect(isIsoDate('2027-02-30')).toBe(false);
      expect(isIsoDate('30/01/2027')).toBe(false);
      expect(isIsoDate('')).toBe(false);
    });

    it('addMonthsIso keeps the day, clamped to the month end', () => {
      expect(addMonthsIso('2027-01-31', 1)).toBe('2027-02-28');
      expect(addMonthsIso('2026-12-15', 2)).toBe('2027-02-15');
    });
  });

  describe('checkPlanDraft', () => {
    const row = (dueDate: string, amount: string | number | null) => ({ dueDate, amount });

    it('a valid plan whose total equals the amount due', () => {
      const check = checkPlanDraft([row('2027-01-15', '600'), row('2027-02-15', 400.5)], 1000.5, 'EUR', TODAY);
      expect(check.errorKey).toBeNull();
      expect(check.balanced).toBe(true);
      expect(check.difference).toBe(0);
      expect(check.instalments).toEqual([{ dueDate: '2027-01-15', amount: 600 }, { dueDate: '2027-02-15', amount: 400.5 }]);
    });

    it('blocks until the total equals the amount due, with the signed difference', () => {
      const under = checkPlanDraft([row('2027-01-15', 300)], 1000, 'EUR', TODAY);
      expect(under.errorKey).toBe('RECOUVREMENT.PLAN.ERRORS.TOTAL_MISMATCH');
      expect(under.difference).toBe(700);
      expect(under.instalments).toBeNull();
      const over = checkPlanDraft([row('2027-01-15', 1200)], 1000, 'EUR', TODAY);
      expect(over.difference).toBe(-200);
      // TND compares on 3 decimals: 0.001 short is not balanced; EUR rounds both sides to 2 (HALF_UP).
      expect(checkPlanDraft([row('2027-01-15', 99.999)], 100, 'TND', TODAY).balanced).toBe(false);
      expect(checkPlanDraft([row('2027-01-15', 99.999)], 100, 'EUR', TODAY).balanced).toBe(true);
      expect(checkPlanDraft([row('2027-01-15', 99.994)], 100, 'EUR', TODAY).balanced).toBe(false);
      expect(checkPlanDraft([row('2027-01-15', 99.995)], 100, 'EUR', TODAY).balanced).toBe(true);
    });

    it('past dates are refused, today is allowed', () => {
      expect(checkPlanDraft([row('2026-12-29', 100)], 100, 'EUR', TODAY).rowErrors[0]).toBe('RECOUVREMENT.PLAN.ERRORS.PAST_DATE');
      expect(checkPlanDraft([row(TODAY, 100)], 100, 'EUR', TODAY).errorKey).toBeNull();
    });

    it('dates must be strictly increasing', () => {
      const check = checkPlanDraft([row('2027-02-01', 50), row('2027-02-01', 50)], 100, 'EUR', TODAY);
      expect(check.rowErrors).toEqual([null, 'RECOUVREMENT.PLAN.ERRORS.NOT_INCREASING']);
      expect(check.index).toBe(1);
    });

    it('amount rules: required, positive, three decimals', () => {
      const errs = checkPlanDraft([row('2027-01-01', ''), row('2027-02-01', -5), row('2027-03-01', '1.2345'), row('', 1)],
        100, 'EUR', TODAY).rowErrors;
      expect(errs).toEqual(['RECOUVREMENT.PLAN.ERRORS.AMOUNT_REQUIRED', 'RECOUVREMENT.PLAN.ERRORS.AMOUNT_POSITIVE',
        'RECOUVREMENT.PLAN.ERRORS.AMOUNT_DECIMALS', 'RECOUVREMENT.PLAN.ERRORS.DATE_REQUIRED']);
    });

    it('plan-level errors: none, too many, unknown amount due', () => {
      expect(checkPlanDraft([], 100, 'EUR', TODAY).errorKey).toBe('RECOUVREMENT.PLAN.ERRORS.NO_INSTALMENT');
      const many = Array.from({ length: MAX_INSTALMENTS + 1 }, (_, i) => row(addMonthsIso('2027-01-01', i), 1));
      expect(checkPlanDraft(many, 61, 'EUR', TODAY).errorKey).toBe('RECOUVREMENT.PLAN.ERRORS.TOO_MANY');
      const unknown = checkPlanDraft([row('2027-01-01', 1)], null, 'EUR', TODAY);
      expect(unknown.errorKey).toBe('RECOUVREMENT.PLAN.ERRORS.DUE_UNKNOWN');
      expect(unknown.difference).toBeNull();
    });

    it('instalmentErrorField points at the amount or the date', () => {
      expect(instalmentErrorField('RECOUVREMENT.PLAN.ERRORS.AMOUNT_DECIMALS')).toBe('amount');
      expect(instalmentErrorField('RECOUVREMENT.PLAN.ERRORS.PAST_DATE')).toBe('dueDate');
      expect(instalmentErrorField(null)).toBeNull();
    });
  });

  describe('editor helpers', () => {
    it('nextInstalment: one month after the last date, for what is left to split', () => {
      expect(nextInstalment([], 900, 'EUR', TODAY)).toEqual({ dueDate: '2027-01-30', amount: 900 });
      expect(nextInstalment([{ dueDate: '2027-03-10', amount: 400 }], 900, 'EUR', TODAY))
        .toEqual({ dueDate: '2027-04-10', amount: 500 });
      expect(nextInstalment([{ dueDate: '2027-03-10', amount: 950 }], 900, 'EUR', TODAY).amount).toBeNull();
    });

    it('splitEvenly: monthly, currency rounding, remainder on the last instalment', () => {
      expect(splitEvenly(100, 3, 'EUR', '2027-01-15')).toEqual([
        { dueDate: '2027-01-15', amount: 33.33 }, { dueDate: '2027-02-15', amount: 33.33 }, { dueDate: '2027-03-15', amount: 33.34 },
      ]);
      expect(splitEvenly(100, 3, 'TND', '2027-01-15').map(r => r.amount)).toEqual([33.333, 33.333, 33.334]);
      const split = splitEvenly(1000, 7, 'EUR', '2027-01-31');
      expect(checkPlanDraft(split, 1000, 'EUR', TODAY).errorKey).toBeNull();
    });

    it('cancel reason required, notes bounded', () => {
      expect(cancelReasonError('  ')).toBe('RECOUVREMENT.PLAN.ERRORS.REASON_REQUIRED');
      expect(cancelReasonError('Client injoignable')).toBeNull();
      expect(cancelReasonError('x'.repeat(2001))).toBe('RECOUVREMENT.CASE.ERRORS.TEXT_MAX');
      expect(planNotesError(null)).toBeNull();
      expect(planNotesError('x'.repeat(2001))).toBe('RECOUVREMENT.CASE.ERRORS.TEXT_MAX');
    });
  });

  describe('status mapping', () => {
    it('plan chips ACTIVE / COMPLETED / BROKEN / CANCELLED', () => {
      expect(planStatusView('ACTIVE')).toMatchObject({ key: 'RECOUVREMENT.PLAN.STATUS.ACTIVE', icon: 'event_repeat' });
      expect(planStatusView('COMPLETED').chip).toContain('text-success');
      expect(planStatusView('BROKEN').chip).toContain('text-danger');
      expect(planStatusView('cancelled').key).toBe('RECOUVREMENT.PLAN.STATUS.CANCELLED');
      expect(planStatusView('ODD').key).toBe('');
    });

    it('instalment chips PLANNED / PAID / MISSED, partial when part is allocated', () => {
      expect(instalmentStatusView({ status: 'PAID', paidAmount: 100, amount: 100 }).key).toBe('RECOUVREMENT.PLAN.INSTALMENT.PAID');
      expect(instalmentStatusView({ status: 'MISSED', paidAmount: 20, amount: 100 }).key).toBe('RECOUVREMENT.PLAN.INSTALMENT.MISSED');
      expect(instalmentStatusView({ status: 'PLANNED', paidAmount: 20, amount: 100 }).key).toBe('RECOUVREMENT.PLAN.INSTALMENT.PARTIAL');
      expect(instalmentStatusView({ status: 'PLANNED', paidAmount: 0, amount: 100 }).key).toBe('RECOUVREMENT.PLAN.INSTALMENT.PLANNED');
    });

    it('active plan = dunning suspended', () => {
      const plans = [{ status: 'CANCELLED' }, { status: 'ACTIVE' }];
      expect(activePlan(plans)).toBe(plans[1]);
      expect(dunningSuspendedByPlan(plans)).toBe(true);
      expect(dunningSuspendedByPlan([{ status: 'BROKEN' }, { status: 'COMPLETED' }])).toBe(false);
      expect(dunningSuspendedByPlan(null)).toBe(false);
    });

    it('next instalment to honour and paid count', () => {
      const instalments = [
        { seq: 2, status: 'PLANNED' }, { seq: 1, status: 'PAID' }, { seq: 3, status: 'MISSED' },
      ];
      expect(nextDueInstalment(instalments)?.seq).toBe(2);
      expect(paidCount(instalments)).toBe(1);
      expect(nextDueInstalment([{ seq: 1, status: 'PAID' }])).toBeNull();
    });
  });

  describe('permission-driven actions', () => {
    const has = (...codes: string[]) => (c: string) => codes.includes(c);

    it('create: FACT_MANAGE_PAYMENT_PLAN, OPEN / PARTIALLY_PAID receivable with an amount due, no active plan', () => {
      const base = { plans: [], receivableStatus: 'OPEN', amountDue: 500, has: has('FACT_MANAGE_PAYMENT_PLAN') };
      expect(planActions(base)).toEqual({ canCreate: true, canCancel: false });
      expect(planActions({ ...base, receivableStatus: 'PARTIALLY_PAID' }).canCreate).toBe(true);
      expect(planActions({ ...base, receivableStatus: 'DISPUTED' }).canCreate).toBe(false);
      expect(planActions({ ...base, receivableStatus: 'CONTENTIOUS' }).canCreate).toBe(false);
      expect(planActions({ ...base, amountDue: 0 }).canCreate).toBe(false);
      expect(planActions({ ...base, has: has('FACT_VIEW_PAYMENT') }).canCreate).toBe(false);
    });

    it('cancel: FACT_MANAGE_PAYMENT_PLAN and an active plan (which also blocks a new one)', () => {
      const active = { plans: [{ status: 'ACTIVE' }], receivableStatus: 'OPEN', amountDue: 500 };
      expect(planActions({ ...active, has: has('FACT_MANAGE_PAYMENT_PLAN') })).toEqual({ canCreate: false, canCancel: true });
      expect(planActions({ ...active, has: has('FACT_VIEW_RECOUVREMENT_QUEUE') })).toEqual({ canCreate: false, canCancel: false });
    });
  });

  describe('entity plan list', () => {
    /** Six entités ARX fictives ; l'utilisateur n'a accès qu'à la 179. */
    const ARX = [62, 152, 53, 169, 185, 179].map(id => ({ id }));
    const offered = (scope: number[] | null) => scopedEntities(ARX, scope).map(e => e.id);

    it('planListEntity: a single-entity user gets that entity only, never the other ARX entities', () => {
      // Same source as the KPI / provisions / import screens: the ARX entities of the user's scope.
      expect(planListEntity(offered([179]), [0, 179])).toBe(179);
      // A checked flag outside the offered entities is never queried.
      expect(planListEntity(offered([179]), [53, 179])).toBe(179);
      expect(planListEntity(offered([179]), [53, null])).toBe(179);
    });

    it('planListEntity: current choice, then flag entity, then own entity, else the first offered', () => {
      expect(planListEntity([53, 179, 185], [185, 53, 179])).toBe(185);
      expect(planListEntity([53, 179, 185], [null, 53, 179])).toBe(53);
      expect(planListEntity([53, 179, 185], [null, 0, 179])).toBe(179);
      expect(planListEntity([53, 179], [999, -1, null])).toBe(53);
      expect(planListEntity([], [179])).toBeNull();
    });

    it('planListEntity: a choice made before the scope was known is replaced once it is out of scope', () => {
      // Scope not resolved yet → every ARX entity is offered; the user entity is the default.
      expect(planListEntity(offered(null), [0, 179])).toBe(179);
      // Picked while unresolved, then the scope arrives without it → back to an accessible entity.
      expect(planListEntity(offered([179]), [62, 0, 179])).toBe(179);
      // Still offered → kept.
      expect(planListEntity(offered([53, 179]), [53, 0, 179])).toBe(53);
    });

    it('planListOutcome: a 403 entity is skipped silently, the other entities are kept', () => {
      const a = { id: 1, createdAt: '2026-11-01T10:00:00Z' };
      const out = planListOutcome([
        { paysId: 179, plans: [a] },
        { paysId: 53, error: new HttpErrorResponse({ status: 403, statusText: 'Forbidden' }) },
      ]);
      expect(out.plans.map(p => p.id)).toEqual([1]);
      expect(out.forbidden).toEqual([53]);
      expect(out.errors).toEqual([]);
    });

    it('planListOutcome: only refusals → empty list, still no error (the list does not fail)', () => {
      const out = planListOutcome([{ paysId: 53, error: new HttpErrorResponse({ status: 403 }) }]);
      expect(out).toEqual({ plans: [], forbidden: [53], errors: [] });
    });

    it('planListOutcome: any other error is surfaced (5xx, network, 404, error without status)', () => {
      const boom = new HttpErrorResponse({ status: 500 });
      const network = new HttpErrorResponse({ status: 0 });
      const notFound = new HttpErrorResponse({ status: 404 });
      const plain = new Error('fake failure');
      const out = planListOutcome([
        { paysId: 179, error: boom }, { paysId: 185, error: network }, { paysId: 62, error: notFound },
        { paysId: 152, error: plain }, { paysId: 53, plans: null },
      ]);
      expect(out.errors).toEqual([boom, network, notFound, plain]);
      expect(out.forbidden).toEqual([]);
      expect(out.plans).toEqual([]);
    });

    it('mergePlans dedupes and sorts newest first; counts by status', () => {
      const a = { id: 1, createdAt: '2026-11-01T10:00:00Z', status: 'ACTIVE' };
      const b = { id: 2, createdAt: '2026-12-01T10:00:00Z', status: 'BROKEN' };
      expect(mergePlans([[a], [b, a]]).map(p => p.id)).toEqual([2, 1]);
      expect(planStatusCounts([a, b, { status: 'active' }])).toEqual({ ACTIVE: 2, BROKEN: 1 });
    });
  });
});
