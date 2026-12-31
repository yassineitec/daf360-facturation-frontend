import {
  asChannel, canValidateReceipt, channelAfterMethodChange, channelDetailParts, channelDetails, channelFromMethod,
  countedPayments, findCreatedPayment, isCountedPayment, isOwnReceipt, methodAfterChannelChange, methodFromChannel,
  receiptRecorderLabel, receiptRejectNoteError, receiptStatusBadge, savedPaymentFromRecordResponse, sumCountedPayments,
} from './receipt.logic';

/** Règles des encaissements manuels (F.06 WP1F.3) — données fictives uniquement. */
describe('receipt.logic — canal ↔ mode', () => {
  it('derives the channel from the payment method like the server', () => {
    expect(channelFromMethod('VIREMENT')).toBe('DOMESTIC_WIRE');
    expect(channelFromMethod('cheque')).toBe('CHEQUE');
    expect(channelFromMethod('CARTE')).toBe('OTHER');
    expect(channelFromMethod('ESPECES')).toBe('OTHER');
    expect(channelFromMethod(null)).toBe('OTHER');
  });

  it('derives the method from the channel', () => {
    expect(methodFromChannel('SWIFT_INTL')).toBe('VIREMENT');
    expect(methodFromChannel('DOMESTIC_WIRE')).toBe('VIREMENT');
    expect(methodFromChannel('CHEQUE')).toBe('CHEQUE');
    expect(methodFromChannel('OTHER')).toBe('AUTRE');
  });

  it('keeps SWIFT when the method becomes VIREMENT, follows otherwise', () => {
    expect(channelAfterMethodChange('SWIFT_INTL', 'VIREMENT')).toBe('SWIFT_INTL');
    expect(channelAfterMethodChange('SWIFT_INTL', 'CHEQUE')).toBe('CHEQUE');
    expect(channelAfterMethodChange(null, 'VIREMENT')).toBe('DOMESTIC_WIRE');
    expect(channelAfterMethodChange('OTHER', 'ESPECES')).toBe('OTHER');
  });

  it('moves the method to a listed code only when it no longer matches', () => {
    const codes = ['VIREMENT', 'CHEQUE', 'CARTE', 'ESPECES', 'AUTRE'];
    expect(methodAfterChannelChange('SWIFT_INTL', 'VIREMENT', codes)).toBe('VIREMENT');
    expect(methodAfterChannelChange('CHEQUE', 'VIREMENT', codes)).toBe('CHEQUE');
    expect(methodAfterChannelChange('OTHER', 'CARTE', codes)).toBe('CARTE');
    expect(methodAfterChannelChange('OTHER', 'CHEQUE', codes)).toBe('AUTRE');
    // Code absent de la liste de l'entité : le mode reste tel quel.
    expect(methodAfterChannelChange('OTHER', 'CHEQUE', ['VIREMENT', 'CHEQUE'])).toBe('CHEQUE');
  });

  it('validates channel codes', () => {
    expect(asChannel('swift_intl')).toBe('SWIFT_INTL');
    expect(asChannel('WIRE')).toBeNull();
    expect(asChannel(null)).toBeNull();
  });

  it('sends only the selected channel details, trimmed', () => {
    const raw = { mt103Reference: ' MT-1 ', wireDetails: 'Banque fictive', chequeNumber: '42',
                  chequeBank: 'Banque X', chequeDate: '2026-12-01', sourceDocumentRef: '  ' };
    expect(channelDetails('SWIFT_INTL', raw)).toEqual({
      channel: 'SWIFT_INTL', mt103Reference: 'MT-1', wireDetails: null, chequeNumber: null,
      chequeBank: null, chequeDate: null, sourceDocumentRef: null,
    });
    expect(channelDetails('CHEQUE', raw)).toMatchObject({ chequeNumber: '42', chequeBank: 'Banque X', chequeDate: '2026-12-01', mt103Reference: null });
    expect(channelDetails('DOMESTIC_WIRE', raw)).toMatchObject({ wireDetails: 'Banque fictive', chequeNumber: null });
  });

  it('lists the readable channel detail', () => {
    expect(channelDetailParts({ channel: 'CHEQUE', chequeNumber: '42', chequeBank: 'Banque X', chequeDate: null })).toEqual(['42', 'Banque X']);
    expect(channelDetailParts({ channel: 'SWIFT_INTL', mt103Reference: 'MT-1' })).toEqual(['MT-1']);
    expect(channelDetailParts({ channel: 'OTHER' })).toEqual([]);
  });
});

describe('receipt.logic — totaux hors en attente / rejetés', () => {
  const list = [
    { id: 1, amountLocal: 100, validationStatus: 'VALIDATED' },
    { id: 2, amountLocal: 50,  validationStatus: null },
    { id: 3, amountLocal: 900, validationStatus: 'PENDING_VALIDATION' },
    { id: 4, amountLocal: 70,  validationStatus: 'REJECTED' },
    { id: 5, amountLocal: null, validationStatus: undefined },
  ];

  it('counts VALIDATED and legacy rows only', () => {
    expect(isCountedPayment({ validationStatus: 'VALIDATED' })).toBe(true);
    expect(isCountedPayment({})).toBe(true);
    expect(isCountedPayment({ validationStatus: 'PENDING_VALIDATION' })).toBe(false);
    expect(isCountedPayment({ validationStatus: 'REJECTED' })).toBe(false);
    expect(countedPayments(list).map(p => p.id)).toEqual([1, 2, 5]);
    expect(sumCountedPayments(list)).toBe(150);
  });

  it('badges pending and rejected receipts only', () => {
    expect(receiptStatusBadge('PENDING_VALIDATION')?.labelKey).toBe('RECOUVREMENT.RECEIPTS.STATUS.PENDING_VALIDATION');
    expect(receiptStatusBadge('REJECTED')?.labelKey).toBe('RECOUVREMENT.RECEIPTS.STATUS.REJECTED');
    expect(receiptStatusBadge('VALIDATED')).toBeNull();
    expect(receiptStatusBadge(null)).toBeNull();
  });
});

describe('receipt.logic — quatre yeux', () => {
  const pending = { recordedBy: 7, validationStatus: 'PENDING_VALIDATION' };

  it('greys out Validate on own receipts', () => {
    expect(isOwnReceipt(pending, 7)).toBe(true);
    expect(canValidateReceipt(pending, 7)).toBe(false);
    expect(canValidateReceipt(pending, 8)).toBe(true);
  });

  it('only validates pending receipts', () => {
    expect(canValidateReceipt({ recordedBy: 7, validationStatus: 'VALIDATED' }, 8)).toBe(false);
  });

  it('treats an unknown recorder or user as not own', () => {
    expect(isOwnReceipt({ recordedBy: null }, 7)).toBe(false);
    expect(isOwnReceipt({ recordedBy: 7 }, null)).toBe(false);
  });

  it('requires a reject note of at most 500 characters', () => {
    expect(receiptRejectNoteError('  ')).toBe('RECOUVREMENT.RECEIPTS.ERRORS.NOTE_REQUIRED');
    expect(receiptRejectNoteError('x'.repeat(501))).toBe('RECOUVREMENT.RECEIPTS.ERRORS.NOTE_MAX');
    expect(receiptRejectNoteError('Montant erroné')).toBeNull();
  });
});

describe('receipt.logic — encaissement créé', () => {
  it('picks the newest new row with the same amount and date', () => {
    const after = [
      { id: 10, amountLocal: 500, paymentDate: '2026-12-01' },
      { id: 11, amountLocal: 500, paymentDate: '2026-12-30' },
      { id: 12, amountLocal: 250, paymentDate: '2026-12-30' },
    ];
    expect(findCreatedPayment(after, new Set([10]), 500, '2026-12-30')?.id).toBe(11);
    expect(findCreatedPayment(after, new Set([10, 11, 12]), 500, '2026-12-30')).toBeNull();
    expect(findCreatedPayment(after, new Set(), 999, '2026-12-30')).toBeNull();
  });
});

describe('receipt.logic — réponse d’enregistrement', () => {
  it('reads the recorded payment id and status from the POST response', () => {
    expect(savedPaymentFromRecordResponse({ recordedPaymentId: 42, recordedPaymentValidationStatus: 'PENDING_VALIDATION' }))
      .toEqual({ id: 42, validationStatus: 'PENDING_VALIDATION' });
    expect(savedPaymentFromRecordResponse({ recordedPaymentId: 7, recordedPaymentValidationStatus: 'VALIDATED' }))
      .toEqual({ id: 7, validationStatus: 'VALIDATED' });
    expect(savedPaymentFromRecordResponse({ recordedPaymentId: 7 })).toEqual({ id: 7, validationStatus: null });
  });

  it('returns null when the fields are absent (older backend) so the screen falls back', () => {
    expect(savedPaymentFromRecordResponse(null)).toBeNull();
    expect(savedPaymentFromRecordResponse(undefined)).toBeNull();
    expect(savedPaymentFromRecordResponse({})).toBeNull();
    expect(savedPaymentFromRecordResponse({ recordedPaymentId: null, recordedPaymentValidationStatus: null })).toBeNull();
  });
});

describe('receipt.logic — auteur affiché', () => {
  it('shows you, then the server name, then #id, then a dash', () => {
    expect(receiptRecorderLabel({ recordedBy: 5, recordedByName: 'Alice Martin' }, 5, 'vous')).toBe('vous');
    expect(receiptRecorderLabel({ recordedBy: 5, recordedByName: 'Alice Martin' }, 9, 'vous')).toBe('Alice Martin');
    expect(receiptRecorderLabel({ recordedBy: 5, recordedByName: '  ' }, 9, 'vous')).toBe('#5');
    expect(receiptRecorderLabel({ recordedBy: 5 }, null, 'vous')).toBe('#5');
    expect(receiptRecorderLabel({ recordedBy: null, recordedByName: null }, 9, 'vous')).toBe('—');
  });
});
