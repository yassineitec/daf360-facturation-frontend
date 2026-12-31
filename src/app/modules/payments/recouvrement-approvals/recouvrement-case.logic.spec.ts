import {
  RATIONALE_MIN, agingBucketFor, amountError, canCancel, canOpenDispute, canRejectContentious,
  canRequestContentious, canRequestWriteOff, contentiousApproveSides, contentiousDecidedAt, contentiousSteps,
  decidedFirst, deriveReceivableStatus, disputeReasonError, parseAmount, rationaleError, rejectNoteError,
  remainingDue,
} from './recouvrement-case.logic';
import type { ContentiousRequestDto } from './recouvrement-case.model';

/** Règles pures du dossier de recouvrement — données fictives uniquement. */
describe('recouvrement case logic', () => {
  it('rationaleError: at least 20 useful characters, at most 2000', () => {
    expect(rationaleError('')).toBe('RECOUVREMENT.CASE.ERRORS.RATIONALE_MIN');
    expect(rationaleError('   court   ')).toBe('RECOUVREMENT.CASE.ERRORS.RATIONALE_MIN');
    expect(rationaleError(' ' + 'x'.repeat(RATIONALE_MIN - 1) + '    ')).toBe('RECOUVREMENT.CASE.ERRORS.RATIONALE_MIN');
    expect(rationaleError('x'.repeat(RATIONALE_MIN))).toBeNull();
    expect(rationaleError('x'.repeat(2001))).toBe('RECOUVREMENT.CASE.ERRORS.TEXT_MAX');
    expect(rationaleError(null)).toBe('RECOUVREMENT.CASE.ERRORS.RATIONALE_MIN');
  });

  it('amountError: > 0, <= max, three decimals at most', () => {
    expect(amountError(null, 100)).toBe('RECOUVREMENT.CASE.ERRORS.AMOUNT_REQUIRED');
    expect(amountError(Number.NaN, 100)).toBe('RECOUVREMENT.CASE.ERRORS.AMOUNT_REQUIRED');
    expect(amountError(0, 100)).toBe('RECOUVREMENT.CASE.ERRORS.AMOUNT_POSITIVE');
    expect(amountError(-5, 100)).toBe('RECOUVREMENT.CASE.ERRORS.AMOUNT_POSITIVE');
    expect(amountError(100.01, 100)).toBe('RECOUVREMENT.CASE.ERRORS.AMOUNT_MAX');
    expect(amountError(100, 100)).toBeNull();
    expect(amountError(40, 100)).toBeNull();               // perte partielle
    expect(amountError(1.2345, 100)).toBe('RECOUVREMENT.CASE.ERRORS.AMOUNT_DECIMALS');
    expect(amountError(1.234, 100)).toBeNull();
    expect(amountError(5_000, null)).toBeNull();            // plafond inconnu (mode réduit)
    expect(amountError(0.1 + 0.2, 0.3)).toBeNull();         // flottants
  });

  it('disputeReasonError and rejectNoteError', () => {
    expect(disputeReasonError('  ')).toBe('RECOUVREMENT.CASE.ERRORS.REASON_REQUIRED');
    expect(disputeReasonError('Prestation contestée')).toBeNull();
    expect(disputeReasonError('x'.repeat(1001))).toBe('RECOUVREMENT.CASE.ERRORS.REASON_MAX');
    expect(rejectNoteError('')).toBe('RECOUVREMENT.APPROVALS.ERRORS.NOTE_REQUIRED');
    expect(rejectNoteError('Pièces manquantes')).toBeNull();
  });

  it('parseAmount reads French and English input', () => {
    expect(parseAmount('1 234,56')).toBe(1234.56);
    expect(parseAmount('1234.5')).toBe(1234.5);
    expect(parseAmount(42)).toBe(42);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount(null)).toBeNull();
  });

  it('remainingDue: net payable (else TTC) - collected - approved write-offs, floored at 0', () => {
    expect(remainingDue(900, 1000, 300, [])).toBe(600);
    expect(remainingDue(null, 1000, 300, [])).toBe(700);
    expect(remainingDue(0, 1000, 0, [])).toBe(1000);
    expect(remainingDue(1000, 1000, 200, [
      { status: 'APPROVED', amount: 100 }, { status: 'PENDING', amount: 50 }, { status: 'REJECTED', amount: 70 },
    ])).toBe(700);
    expect(remainingDue(1000, 1000, 1200, [])).toBe(0);
  });

  describe('deriveReceivableStatus', () => {
    it('follows the invoice status', () => {
      expect(deriveReceivableStatus('EMITTED', [], [])).toBe('OPEN');
      expect(deriveReceivableStatus('SENT', [], [])).toBe('OPEN');
      expect(deriveReceivableStatus('PARTIALLY_PAID', [], [])).toBe('PARTIALLY_PAID');
      expect(deriveReceivableStatus('DISPUTED', [], [])).toBe('DISPUTED');
      expect(deriveReceivableStatus('PAID', [], [])).toBe('PAID');
      expect(deriveReceivableStatus('DRAFT', [], [])).toBeNull();
      expect(deriveReceivableStatus('CANCELLED', [], [])).toBeNull();
    });

    it('approved contentious and total write-off are sticky', () => {
      expect(deriveReceivableStatus('SENT', [{ status: 'APPROVED' }], [])).toBe('CONTENTIOUS');
      expect(deriveReceivableStatus('SENT', [{ status: 'PENDING' }], [])).toBe('OPEN');
      expect(deriveReceivableStatus('SENT', [{ status: 'APPROVED' }], [{ status: 'APPROVED', partial: false }])).toBe('WRITTEN_OFF');
      expect(deriveReceivableStatus('SENT', [], [{ status: 'APPROVED', partial: true }])).toBe('OPEN');
      expect(deriveReceivableStatus('PAID', [{ status: 'APPROVED' }], [])).toBe('PAID');
    });
  });

  it('agingBucketFor mirrors AgingBuckets.forDaysLate', () => {
    const bounds = [30, 60, 90, 180, 360];
    expect(agingBucketFor(0, bounds)).toBe('NOT_DUE');
    expect(agingBucketFor(-3, bounds)).toBe('NOT_DUE');
    expect(agingBucketFor(1, bounds)).toBe('1-30');
    expect(agingBucketFor(30, bounds)).toBe('1-30');
    expect(agingBucketFor(31, bounds)).toBe('31-60');
    expect(agingBucketFor(361, bounds)).toBe('361+');
    expect(agingBucketFor(45, [45])).toBe('1-45');
    expect(agingBucketFor(46, [45])).toBe('46+');
  });

  it('request buttons follow the receivable status and pending requests', () => {
    expect(canRequestContentious('OPEN', true, [])).toBe(true);
    expect(canRequestContentious('DISPUTED', true, [{ status: 'REJECTED' }])).toBe(true);
    expect(canRequestContentious('OPEN', true, [{ status: 'PENDING' }])).toBe(false);
    expect(canRequestContentious('CONTENTIOUS', true, [])).toBe(false);
    expect(canRequestContentious('PAID', true, [])).toBe(false);
    expect(canRequestContentious(null, false, [])).toBe(true);   // mode réduit : le serveur juge

    expect(canRequestWriteOff('CONTENTIOUS', true, [], 100)).toBe(true);
    expect(canRequestWriteOff('OPEN', true, [], 0)).toBe(false);
    expect(canRequestWriteOff('OPEN', true, [{ status: 'PENDING' }], 100)).toBe(false);
    expect(canRequestWriteOff('WRITTEN_OFF', true, [], 100)).toBe(false);
    expect(canRequestWriteOff(null, false, [], null)).toBe(true);
  });

  it('canOpenDispute: SENT / PARTIALLY_PAID without an open case', () => {
    expect(canOpenDispute('SENT', [])).toBe(true);
    expect(canOpenDispute('PARTIALLY_PAID', [{ status: 'RESOLVED' }])).toBe(true);
    expect(canOpenDispute('SENT', [{ status: 'OPEN' }])).toBe(false);
    expect(canOpenDispute('EMITTED', [])).toBe(false);
    expect(canOpenDispute('DISPUTED', [])).toBe(false);
  });

  it('canCancel: only the requester, only while PENDING', () => {
    expect(canCancel({ status: 'PENDING', requestedBy: 7 }, 7)).toBe(true);
    expect(canCancel({ status: 'PENDING', requestedBy: 7 }, 8)).toBe(false);
    expect(canCancel({ status: 'APPROVED', requestedBy: 7 }, 7)).toBe(false);
    expect(canCancel({ status: 'PENDING', requestedBy: 7 }, null)).toBe(false);
  });

  describe('approval inbox buttons', () => {
    const perms = (...codes: string[]) => (c: string) => codes.includes(c);

    it('one approve button per actionable side the user holds', () => {
      expect(contentiousApproveSides(['RH', 'CD'], perms('FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD'))).toEqual(['RH', 'CD']);
      expect(contentiousApproveSides(['RH', 'CD'], perms('FACT_APPROVE_CONTENTIOUS_CD'))).toEqual(['CD']);
      expect(contentiousApproveSides(['CD'], perms('FACT_APPROVE_CONTENTIOUS_RH'))).toEqual([]);
      expect(contentiousApproveSides(['cd'], perms('FACT_APPROVE_CONTENTIOUS_CD'))).toEqual(['CD']);
      expect(contentiousApproveSides(null, perms('FACT_APPROVE_CONTENTIOUS_RH'))).toEqual([]);
    });

    it('reject needs an approval permission and an open side', () => {
      expect(canRejectContentious(['RH'], perms('FACT_APPROVE_CONTENTIOUS_RH'))).toBe(true);
      expect(canRejectContentious(['RH'], perms('FACT_APPROVE_WRITE_OFF'))).toBe(false);
      expect(canRejectContentious([], perms('FACT_APPROVE_CONTENTIOUS_CD'))).toBe(false);
    });
  });

  it('contentiousSteps lists who approved what', () => {
    const r = fakeContentious({
      status: 'REJECTED', requestedByName: 'Demandeur Test', rhApprovedByName: 'Régional Test',
      rhApprovedAt: '2026-12-01T10:00:00Z', rejectedByName: 'Directeur Test', rejectedAt: '2026-12-02T10:00:00Z',
      rejectedNote: 'Pièces manquantes',
    });
    const steps = contentiousSteps(r);
    expect(steps.map(s => [s.key, s.state])).toEqual([
      ['REQUESTED', 'done'], ['RH', 'done'], ['CD', 'pending'], ['REJECTED', 'rejected'],
    ]);
    expect(steps[1].by).toBe('Régional Test');
    expect(steps[3].note).toBe('Pièces manquantes');
    expect(contentiousSteps(fakeContentious({ status: 'CANCELLED', cancelledAt: '2026-12-03T00:00:00Z' })).at(-1)?.key)
      .toBe('CANCELLED');
    expect(contentiousSteps(fakeContentious({ requestedByName: null, requestedBy: 12 }))[0].by).toBe('#12');
  });

  it('decidedFirst keeps decided requests, newest decision first, deduplicated', () => {
    const a = fakeContentious({ id: 1, status: 'APPROVED', rhApprovedAt: '2026-12-01T00:00:00Z', cdApprovedAt: '2026-12-05T00:00:00Z' });
    const b = fakeContentious({ id: 2, status: 'REJECTED', rejectedAt: '2026-12-03T00:00:00Z' });
    const c = fakeContentious({ id: 3, status: 'PENDING' });
    expect(contentiousDecidedAt(a)).toBe('2026-12-05T00:00:00Z');
    expect(decidedFirst([b, a, c, a], contentiousDecidedAt).map(r => r.id)).toEqual([1, 2]);
  });
});

function fakeContentious(p: Partial<ContentiousRequestDto>): ContentiousRequestDto {
  return {
    id: 1, invoiceId: 10, invoiceNumber: 'FAC-TEST-0001', paysId: 1, status: 'PENDING',
    rationale: 'Justification fictive pour le test unitaire', dunningEventId: null,
    requestedBy: 5, requestedByName: 'Demandeur Test', requestedAt: '2026-11-30T09:00:00Z',
    rhApprovedBy: null, rhApprovedByName: null, rhApprovedAt: null, rhNote: null,
    cdApprovedBy: null, cdApprovedByName: null, cdApprovedAt: null, cdNote: null,
    rejectedBy: null, rejectedByName: null, rejectedAt: null, rejectedNote: null,
    cancelledAt: null, actionableSides: [],
    ...p,
  };
}
