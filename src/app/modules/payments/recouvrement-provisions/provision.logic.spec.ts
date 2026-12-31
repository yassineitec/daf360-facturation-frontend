import {
  PROVISION_BUCKETS, PROVISION_LINE_BUCKETS, changedRateCodes, checkRateDraft, isPeriod, lineAgeBucket, parseRate,
  periodLabel, periodOptions, periodToReview, pickEntity, provisionBucketLabel, provisionBucketRank, provisionLinkFromParams,
  provisionReviewActions, provisionRunStatusView, rateChangeError, rateError, rateRequestActions, ratesRecord,
  sameRates, scopedEntities, shiftPeriod, sortByProvisionBucket,
} from './provision.logic';

/** Règles des provisions (WP2F.2) — données fictives uniquement. */
describe('provision logic', () => {
  const allRates = (v: number) => Object.fromEntries(PROVISION_BUCKETS.map(c => [c, v]));
  const DEC5 = { '0-30': 0, '31-60': 0, '61-90': 0, '91-180': 25, '181-365': 50, '366-730': 75, '731+': 100 };

  describe('buckets', () => {
    it('9 line buckets in server order: the 7 age buckets, then CONTENTIOUS and WRITTEN_OFF', () => {
      expect(PROVISION_LINE_BUCKETS).toEqual(['0-30', '31-60', '61-90', '91-180', '181-365', '366-730', '731+', 'CONTENTIOUS', 'WRITTEN_OFF']);
      expect(provisionBucketRank('0-30')).toBe(0);
      expect(provisionBucketRank('WRITTEN_OFF')).toBe(8);
      expect(provisionBucketRank('UNKNOWN')).toBe(Number.MAX_SAFE_INTEGER);
    });

    it('sortByProvisionBucket orders totals whatever the server order', () => {
      const rows = ['WRITTEN_OFF', '731+', 'CONTENTIOUS', '0-30', '91-180'].map(bucketCode => ({ bucketCode }));
      expect(sortByProvisionBucket(rows).map(r => r.bucketCode)).toEqual(['0-30', '91-180', '731+', 'CONTENTIOUS', 'WRITTEN_OFF']);
    });

    it('labels: ranges, open bucket, special buckets, raw fallback', () => {
      expect(provisionBucketLabel('31-60')).toEqual({ key: 'RECOUVREMENT.PROVISIONS.BUCKET.RANGE', params: { min: 31, max: 60 } });
      expect(provisionBucketLabel('731+')).toEqual({ key: 'RECOUVREMENT.PROVISIONS.BUCKET.OVER', params: { n: 730 } });
      expect(provisionBucketLabel('CONTENTIOUS').key).toBe('RECOUVREMENT.PROVISIONS.BUCKET.CONTENTIOUS');
      expect(provisionBucketLabel('WRITTEN_OFF').key).toBe('RECOUVREMENT.PROVISIONS.BUCKET.WRITTEN_OFF');
      expect(provisionBucketLabel('ODD')).toEqual({ key: 'RECOUVREMENT.PROVISIONS.BUCKET.RAW', params: { code: 'ODD' } });
      expect(provisionBucketLabel(null).params).toEqual({ code: '—' });
    });

    it('lineAgeBucket recalls the age bucket only for isolated lines', () => {
      expect(lineAgeBucket({ bucketCode: 'CONTENTIOUS', ageBucketCode: '181-365' })).toBe('181-365');
      expect(lineAgeBucket({ bucketCode: 'WRITTEN_OFF', ageBucketCode: '731+' })).toBe('731+');
      expect(lineAgeBucket({ bucketCode: '61-90', ageBucketCode: '61-90' })).toBeNull();
    });
  });

  it('run status view: PROPOSED to review, REVIEWED frozen, unknown neutral', () => {
    expect(provisionRunStatusView('PROPOSED').key).toBe('RECOUVREMENT.PROVISIONS.STATUS.PROPOSED');
    expect(provisionRunStatusView('reviewed').chip).toContain('text-teal');
    expect(provisionRunStatusView(null).key).toBe('');
  });

  describe('rates', () => {
    it('parseRate reads comma, dot, spaces and %', () => {
      expect(parseRate('12,5')).toBe(12.5);
      expect(parseRate(' 25 % ')).toBe(25);
      expect(parseRate(7)).toBe(7);
      expect(parseRate('')).toBeNull();
      expect(parseRate('abc')).toBeNull();
    });

    it('rateError: required, 0..100, four decimals', () => {
      expect(rateError(null)).toBe('RECOUVREMENT.PROVISION_RATES.ERRORS.RATE_REQUIRED');
      expect(rateError(-1)).toBe('RECOUVREMENT.PROVISION_RATES.ERRORS.RATE_RANGE');
      expect(rateError(100.5)).toBe('RECOUVREMENT.PROVISION_RATES.ERRORS.RATE_RANGE');
      expect(rateError('12.34567')).toBe('RECOUVREMENT.PROVISION_RATES.ERRORS.RATE_DECIMALS');
      expect(rateError('12.3456')).toBeNull();
      expect(rateError(0)).toBeNull();
      expect(rateError(100)).toBeNull();
    });

    it('checkRateDraft needs the 7 buckets and reports the first faulty one', () => {
      expect(checkRateDraft(DEC5)).toEqual({ errorKey: null, code: null, rates: DEC5 });
      const draft = { ...DEC5, '91-180': 'x' };
      expect(checkRateDraft(draft)).toMatchObject({ code: '91-180', rates: null });
      const { '731+': _drop, ...six } = DEC5;
      expect(checkRateDraft(six).code).toBe('731+');
    });

    it('sameRates / changedRateCodes compare the 7 buckets', () => {
      expect(sameRates(DEC5, { ...DEC5 })).toBe(true);
      expect(sameRates(DEC5, { ...DEC5, '31-60': 5 })).toBe(false);
      expect(sameRates(null, DEC5)).toBe(false);
      expect(changedRateCodes(DEC5, { ...DEC5, '31-60': 5, '731+': 90 })).toEqual(['31-60', '731+']);
      expect(changedRateCodes(null, DEC5)).toEqual([...PROVISION_BUCKETS]);
    });

    it('ratesRecord maps the rates array', () => {
      expect(ratesRecord([{ code: '0-30', rate: 0 }, { code: '731+', rate: 100 }])).toEqual({ '0-30': 0, '731+': 100 });
      expect(ratesRecord(null)).toEqual({});
    });

    it('rateChangeError: invalid rate, no change, rationale bounds', () => {
      const current = { rates: DEC5, pendingAccountantValidation: true };
      const why = 'Alignement sur la politique du groupe';
      expect(rateChangeError(current, { ...DEC5, '0-30': 101 }, true, why)).toEqual(
        { key: 'RECOUVREMENT.PROVISION_RATES.ERRORS.RATE_RANGE', code: '0-30' });
      expect(rateChangeError(current, DEC5, true, why)?.key).toBe('RECOUVREMENT.PROVISION_RATES.ERRORS.NO_CHANGE');
      // Only the flag changes: allowed.
      expect(rateChangeError(current, DEC5, false, why)).toBeNull();
      expect(rateChangeError(current, allRates(10), true, 'trop court')?.key).toBe('RECOUVREMENT.PROVISION_RATES.ERRORS.RATIONALE_MIN');
      expect(rateChangeError(current, allRates(10), true, 'x'.repeat(2001))?.key).toBe('RECOUVREMENT.PROVISION_RATES.ERRORS.TEXT_MAX');
      expect(rateChangeError(current, allRates(10), true, why)).toBeNull();
    });
  });

  describe('periods', () => {
    const today = new Date(2026, 11, 30);

    it('isPeriod / shiftPeriod', () => {
      expect(isPeriod('2026-12')).toBe(true);
      expect(isPeriod('2026-13')).toBe(false);
      expect(shiftPeriod('2026-01', -1)).toBe('2025-12');
      expect(shiftPeriod('2026-12', 1)).toBe('2027-01');
    });

    it('periodOptions: runs + current + previous month, no future, newest first', () => {
      const runs = [{ period: '2026-10' }, { period: '2027-02' }, { period: 'bad' }];
      expect(periodOptions(runs, today)).toEqual(['2026-12', '2026-11', '2026-10']);
    });

    it('periodToReview: newest PROPOSED closed month, else newest run, else current month', () => {
      expect(periodToReview([
        { period: '2026-12', status: 'PROPOSED' }, { period: '2026-11', status: 'PROPOSED' }, { period: '2026-10', status: 'REVIEWED' },
      ], today)).toBe('2026-11');
      expect(periodToReview([{ period: '2026-12', status: 'PROPOSED' }, { period: '2026-11', status: 'REVIEWED' }], today)).toBe('2026-12');
      expect(periodToReview([], today)).toBe('2026-12');
    });

    it('periodLabel in French and English, raw for an unreadable value', () => {
      expect(periodLabel('2026-12', 'fr')).toBe('Décembre 2026');
      expect(periodLabel('2026-12', 'en')).toBe('December 2026');
      expect(periodLabel('nope', 'fr')).toBe('nope');
    });

    it('provisionLinkFromParams reads a PROVISION_REVIEW_DUE deep link (entity, period), ignoring garbage', () => {
      expect(provisionLinkFromParams('53', '2026-11')).toEqual({ paysId: 53, period: '2026-11' });
      expect(provisionLinkFromParams(null, '2026-11')).toEqual({ paysId: null, period: '2026-11' });
      expect(provisionLinkFromParams('53', '2026-13')).toEqual({ paysId: 53, period: null });
      expect(provisionLinkFromParams('x', null)).toBeNull();
      expect(provisionLinkFromParams(null, null)).toBeNull();
    });
  });

  describe('entity', () => {
    const arx = [{ id: 53 }, { id: 178 }, { id: 179 }];

    it('scopedEntities keeps the role scope, all ARX when the scope is unknown or disjoint', () => {
      expect(scopedEntities(arx, [178, 999]).map(e => e.id)).toEqual([178]);
      expect(scopedEntities(arx, null).map(e => e.id)).toEqual([53, 178, 179]);
      expect(scopedEntities(arx, [999]).map(e => e.id)).toEqual([53, 178, 179]);
    });

    it('pickEntity prefers the flag entity, else the first option', () => {
      expect(pickEntity([53, 178], 178)).toBe(178);
      expect(pickEntity([53, 178], 999)).toBe(53);
      expect(pickEntity([], 178)).toBeNull();
    });
  });

  describe('permission-driven actions', () => {
    const perms = (...codes: string[]) => (c: string) => codes.includes(c);

    it('review screen: run + review need FACT_REVIEW_PROVISION; a reviewed period is frozen', () => {
      expect(provisionReviewActions({ status: 'PROPOSED' }, perms('FACT_REVIEW_PROVISION')))
        .toEqual({ canRun: true, canReview: true, frozen: false });
      expect(provisionReviewActions({ status: 'REVIEWED' }, perms('FACT_REVIEW_PROVISION')))
        .toEqual({ canRun: false, canReview: false, frozen: true });
      // No proposal yet: compute allowed, review not.
      expect(provisionReviewActions(null, perms('FACT_REVIEW_PROVISION'))).toEqual({ canRun: true, canReview: false, frozen: false });
      // Read-only profiles (CD, KPI, export, settings).
      expect(provisionReviewActions({ status: 'PROPOSED' }, perms('FACT_APPROVE_CONTENTIOUS_CD', 'FACT_VIEW_RECOUVREMENT_KPI')))
        .toEqual({ canRun: false, canReview: false, frozen: false });
    });

    it('rate requests: request with FM / settings; decide as CD but never on own request; cancel own', () => {
      const pendingByOther = { status: 'PENDING', requestedBy: 7 };
      const pendingByMe = { status: 'PENDING', requestedBy: 42 };

      expect(rateRequestActions(null, 42, perms('FACT_REVIEW_PROVISION'))).toEqual(
        { canRequest: true, canDecide: false, canCancel: false, ownRequest: false, canSeeHistory: true });
      expect(rateRequestActions(null, 42, perms('FACT_MANAGE_RECOUVREMENT_SETTINGS')).canRequest).toBe(true);
      // A pending request blocks a new one.
      expect(rateRequestActions(pendingByOther, 42, perms('FACT_REVIEW_PROVISION')).canRequest).toBe(false);

      expect(rateRequestActions(pendingByOther, 42, perms('FACT_APPROVE_CONTENTIOUS_CD'))).toEqual(
        { canRequest: false, canDecide: true, canCancel: false, ownRequest: false, canSeeHistory: true });
      // Four eyes: the CD who requested cannot decide, but can cancel (with a request permission).
      expect(rateRequestActions(pendingByMe, 42, perms('FACT_APPROVE_CONTENTIOUS_CD', 'FACT_REVIEW_PROVISION'))).toEqual(
        { canRequest: false, canDecide: false, canCancel: true, ownRequest: true, canSeeHistory: true });
      // KPI / export viewers see the rates, not the request history.
      expect(rateRequestActions(null, 42, perms('FACT_VIEW_RECOUVREMENT_KPI')).canSeeHistory).toBe(false);
      expect(rateRequestActions({ status: 'APPROVED', requestedBy: 42 }, 42, perms('FACT_REVIEW_PROVISION')).canCancel).toBe(false);
    });
  });
});
