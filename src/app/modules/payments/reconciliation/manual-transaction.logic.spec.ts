import type { BankAccountDto } from '../bank-accounts/bank-account.model';
import {
  AMOUNT_DECIMALS, MANUAL_TX_LIMITS, checkManualTransaction, emptyManualTxForm, isIsoDate, manualEntryAccountChoices,
  manualEntryRules, parseManualAmount, presetAccount,
} from './manual-transaction.logic';
import type { ManualTxForm } from './manual-transaction.logic';

/** Comptes et pièces fictifs (aucun identifiant réel). */
function account(id: number, over: Partial<BankAccountDto> = {}): BankAccountDto {
  return {
    id, paysId: 53, label: `Compte test ${id}`, bankName: null, currency: 'EGP', strategy: 'DOMESTIC_PROBABILISTIC',
    matchTolerancePct: null, identifierType: null, identifierMasked: null, active: true,
    createdBy: null, createdAt: null, updatedBy: null, updatedAt: null, ...over,
  };
}

const manualOnly = account(4, { strategy: 'MANUAL_ONLY', label: 'Caisse test' });
const swift = account(5, { strategy: 'SWIFT_AUTO_MATCH', currency: 'USD', label: 'Swift test' });
const domestic = account(6, { label: 'Domestique test' });

const form = (over: Partial<ManualTxForm> = {}): ManualTxForm => ({
  ...emptyManualTxForm(), transactionDate: '2026-12-15', amount: 1500, ...over,
});

describe('manual-transaction.logic — accounts', () => {
  it('lists active accounts of the entity, MANUAL_ONLY first, then by label', () => {
    const list = manualEntryAccountChoices([
      domestic, swift, manualOnly, account(7, { active: false }), account(8, { paysId: 179 }),
    ], 53);
    expect(list.map(a => a.id)).toEqual([4, 6, 5]);
    expect(manualEntryAccountChoices(null, 53)).toEqual([]);
    expect(manualEntryAccountChoices([account(8, { paysId: 179 })], null).map(a => a.id)).toEqual([8]);
  });

  it('keeps a preset account only when it is offered — never a presumed one', () => {
    const choices = manualEntryAccountChoices([domestic, manualOnly], 53);
    expect(presetAccount(4, choices)).toBe(4);
    expect(presetAccount(99, choices)).toBeNull();
    expect(presetAccount(null, choices)).toBeNull();
    expect(emptyManualTxForm().bankAccountId).toBeNull();
  });

  it('derives the rules of the chosen account', () => {
    expect(manualEntryRules(manualOnly)).toEqual({
      strategy: 'MANUAL_ONLY', manualOnly: true, sourceDocumentRequired: true, showMt103: false,
      currencyLocked: true, currency: 'EGP',
    });
    expect(manualEntryRules(swift)).toMatchObject({ showMt103: true, sourceDocumentRequired: false, currency: 'USD' });
    expect(manualEntryRules(null)).toEqual({
      strategy: null, manualOnly: false, sourceDocumentRequired: false, showMt103: false, currencyLocked: false, currency: null,
    });
  });
});

describe('manual-transaction.logic — form validation', () => {
  it('requires the source document reference on a MANUAL_ONLY account', () => {
    expect(checkManualTransaction(form(), manualOnly)).toMatchObject({
      errorKey: 'PAYMENTS.MANUAL_TX.ERRORS.SOURCE_DOCUMENT_REQUIRED', field: 'sourceDocumentRef', request: null,
    });
    expect(checkManualTransaction(form({ sourceDocumentRef: '   ' }), manualOnly).errorKey)
      .toBe('PAYMENTS.MANUAL_TX.ERRORS.SOURCE_DOCUMENT_REQUIRED');
    const ok = checkManualTransaction(form({ sourceDocumentRef: ' AVIS-TEST-0001 ' }), manualOnly);
    expect(ok.errorKey).toBeNull();
    expect(ok.request).toEqual({
      transactionDate: '2026-12-15', amount: 1500, currency: 'EGP', bankAccountId: 4, sourceDocumentRef: 'AVIS-TEST-0001',
    });
  });

  it('keeps the source document optional elsewhere, as the server does', () => {
    expect(checkManualTransaction(form(), domestic).errorKey).toBeNull();
    expect(checkManualTransaction(form(), null).errorKey).toBeNull();
  });

  it('refuses the prefix reserved to uploaded files and an over-long reference', () => {
    expect(checkManualTransaction(form({ sourceDocumentRef: 'stored:/x' }), manualOnly).errorKey)
      .toBe('PAYMENTS.MANUAL_TX.ERRORS.SOURCE_DOCUMENT_RESERVED');
    expect(checkManualTransaction(form({ sourceDocumentRef: 'STORED:abc' }), null).errorKey)
      .toBe('PAYMENTS.MANUAL_TX.ERRORS.SOURCE_DOCUMENT_RESERVED');
    const long = checkManualTransaction(form({ sourceDocumentRef: 'x'.repeat(MANUAL_TX_LIMITS.sourceDocumentRef + 1) }), manualOnly);
    expect(long).toMatchObject({ errorKey: 'PAYMENTS.MANUAL_TX.ERRORS.TOO_LONG', field: 'sourceDocumentRef', errorParams: { max: 255 } });
  });

  it('requires a valid date and a positive amount with at most 3 decimals', () => {
    expect(checkManualTransaction(form({ transactionDate: '' }), null).errorKey).toBe('PAYMENTS.MANUAL_TX.ERRORS.DATE_REQUIRED');
    expect(checkManualTransaction(form({ transactionDate: '2026-02-30' }), null).field).toBe('transactionDate');
    expect(checkManualTransaction(form({ amount: 0 }), null).errorKey).toBe('PAYMENTS.MANUAL_TX.ERRORS.AMOUNT');
    expect(checkManualTransaction(form({ amount: -5 }), null).errorKey).toBe('PAYMENTS.MANUAL_TX.ERRORS.AMOUNT');
    expect(checkManualTransaction(form({ amount: null }), null).errorKey).toBe('PAYMENTS.MANUAL_TX.ERRORS.AMOUNT');
    expect(checkManualTransaction(form({ amount: '12.3456' }), null))
      .toMatchObject({ errorKey: 'PAYMENTS.MANUAL_TX.ERRORS.AMOUNT_DECIMALS', errorParams: { max: AMOUNT_DECIMALS } });
    expect(checkManualTransaction(form({ amount: '1 250,500' }), null).request?.amount).toBe(1250.5);
  });

  it('uses the account currency; without account, an ISO currency when one is chosen', () => {
    expect(checkManualTransaction(form({ currency: 'EUR', sourceDocumentRef: 'AVIS-TEST-2' }), manualOnly).request?.currency).toBe('EGP');
    expect(checkManualTransaction(form({ currency: 'EUR' }), domestic).request?.currency).toBe('EGP');
    expect(checkManualTransaction(form({ currency: 'eur' }), null).request?.currency).toBe('EUR');
    expect(checkManualTransaction(form({ currency: '' }), null).request?.currency).toBeUndefined();
    expect(checkManualTransaction(form({ currency: 'EURO' }), null).errorKey).toBe('PAYMENTS.MANUAL_TX.ERRORS.CURRENCY');
  });

  it('sends the MT103 reference only for a SWIFT account, the payer always, blanks never', () => {
    const swiftReq = checkManualTransaction(form({ mt103Reference: ' MT103-TEST-1 ', counterpartyName: ' Payeur Test ', reference: ' ' }), swift).request!;
    expect(swiftReq).toEqual({
      transactionDate: '2026-12-15', amount: 1500, currency: 'USD', bankAccountId: 5,
      mt103Reference: 'MT103-TEST-1', counterpartyName: 'Payeur Test',
    });
    const domesticReq = checkManualTransaction(form({ mt103Reference: 'MT103-TEST-1' }), domestic).request!;
    expect(domesticReq.mt103Reference).toBeUndefined();
    expect(checkManualTransaction(form({ counterpartyName: 'p'.repeat(141) }), null).field).toBe('counterpartyName');
    expect(checkManualTransaction(form({ mt103Reference: 'm'.repeat(101) }), swift).field).toBe('mt103Reference');
    expect(checkManualTransaction(form({ reference: 'r'.repeat(256) }), null).field).toBe('reference');
    expect(checkManualTransaction(form({ description: 'd'.repeat(501) }), null).field).toBe('description');
  });

  it('parses amounts and dates strictly', () => {
    expect(parseManualAmount('1500')).toBe(1500);
    expect(parseManualAmount('0.001')).toBe(0.001);
    expect(parseManualAmount('abc')).toBeNull();
    expect(parseManualAmount('1e3')).toBeNull();
    expect(isIsoDate('2026-12-31')).toBe(true);
    expect(isIsoDate('31/12/2026')).toBe(false);
  });
});
