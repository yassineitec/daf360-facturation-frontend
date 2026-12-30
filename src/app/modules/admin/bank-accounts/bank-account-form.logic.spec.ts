import {
  bankAccountFormOf, checkBankAccountForm, currencyChoices, emptyBankAccountForm, looksLikeAccountNumber,
  normalizeIdentifier, parseTolerance,
} from './bank-account-form.logic';
import type { BankAccountForm, BankAccountFormContext } from './bank-account-form.logic';
import type { BankAccountDto } from '../../payments/bank-accounts/bank-account.model';

/**
 * Données fictives. Aucun identifiant réel : les saisies « IBAN » utilisent le pays inexistant ZZ et
 * la clé 00, qu'aucun IBAN ne peut porter (clés valides : 02 à 98) ; les autres sont des suites
 * synthétiques. Les seules valeurs affichables sont des masques « •••• 0000 ».
 */
const FAKE_IBAN_SHAPE = 'ZZ00 TEST TEST 0000';

const form = (over: Partial<BankAccountForm> = {}): BankAccountForm => ({
  label: 'Compte principal', bankName: 'Banque Test', currency: 'eur', strategy: 'DOMESTIC_PROBABILISTIC',
  tolerance: '', identifierType: 'IBAN', ...over,
});
const create: BankAccountFormContext = { editing: null, encryption: 'available' };

const dto = (over: Partial<BankAccountDto> = {}): BankAccountDto => ({
  id: 4, paysId: 53, label: 'Compte principal', bankName: null, currency: 'TND', strategy: 'SWIFT_AUTO_MATCH',
  matchTolerancePct: 1.25, identifierType: 'RIB', identifierMasked: '•••• 0000', active: true,
  createdBy: null, createdAt: null, updatedBy: null, updatedAt: null, ...over,
});

describe('bank account form logic', () => {
  it('a new form proposes the entity currency and presumes no strategy', () => {
    expect(emptyBankAccountForm('tnd')).toEqual({
      label: '', bankName: '', currency: 'TND', strategy: '', tolerance: null, identifierType: 'IBAN',
    });
    expect(emptyBankAccountForm(null).currency).toBe('');
  });

  it('an edit form never carries the identifier (only the API mask exists on screen)', () => {
    const f = bankAccountFormOf(dto());
    expect(f).toEqual({
      label: 'Compte principal', bankName: '', currency: 'TND', strategy: 'SWIFT_AUTO_MATCH', tolerance: 1.25,
      identifierType: 'RIB',
    });
    expect(Object.keys(f)).not.toContain('identifier');
    expect(bankAccountFormOf(dto({ identifierType: null, strategy: 'AI_MATCH' }))).toMatchObject({ identifierType: 'IBAN', strategy: '' });
  });

  it('builds the request: trimmed, upper-case currency, empty tolerance = entity default, no identifier', () => {
    expect(checkBankAccountForm(form({ label: '  Compte principal ', bankName: '  ' }), '', create)).toEqual({
      errorKey: null, field: null,
      request: {
        label: 'Compte principal', bankName: null, currency: 'EUR', strategy: 'DOMESTIC_PROBABILISTIC',
        matchTolerancePct: null, identifierType: null, identifier: null,
      },
    });
  });

  it('label and bank name: required, 100 characters, never an account number', () => {
    expect(checkBankAccountForm(form({ label: ' ' }), '', create).errorKey).toBe('ADMIN.BANK_ACCOUNTS.ERRORS.LABEL_REQUIRED');
    expect(checkBankAccountForm(form({ label: 'x'.repeat(101) }), '', create).field).toBe('label');
    expect(checkBankAccountForm(form({ label: 'Compte 1234 5678' }), '', create).errorKey).toBe('ADMIN.BANK_ACCOUNTS.ERRORS.LABEL_ACCOUNT_LIKE');
    expect(checkBankAccountForm(form({ bankName: `Banque ${FAKE_IBAN_SHAPE}` }), '', create).errorKey)
      .toBe('ADMIN.BANK_ACCOUNTS.ERRORS.BANK_NAME_ACCOUNT_LIKE');
    expect(checkBankAccountForm(form({ bankName: 'b'.repeat(101) }), '', create).field).toBe('bankName');
    expect(looksLikeAccountNumber('Compte devises 2026')).toBe(false);
    expect(looksLikeAccountNumber('Réf. 1234-5678')).toBe(true);
    expect(looksLikeAccountNumber(null)).toBe(false);
  });

  it('currency is a 3-letter ISO code; strategy must be chosen', () => {
    expect(checkBankAccountForm(form({ currency: 'EURO' }), '', create).field).toBe('currency');
    expect(checkBankAccountForm(form({ currency: '' }), '', create).errorKey).toBe('ADMIN.BANK_ACCOUNTS.ERRORS.CURRENCY');
    expect(checkBankAccountForm(form({ strategy: '' }), '', create).errorKey).toBe('ADMIN.BANK_ACCOUNTS.ERRORS.STRATEGY');
    expect(checkBankAccountForm(form({ strategy: 'AI_MATCH' }), '', create).field).toBe('strategy');
    expect(checkBankAccountForm(form({ strategy: 'manual_only' }), '', create).request?.strategy).toBe('MANUAL_ONLY');
  });

  it('tolerance: empty = entity default, else 0 to 100 with 4 decimals at most', () => {
    expect(parseTolerance('')).toEqual({ ok: true, value: null });
    expect(parseTolerance(null)).toEqual({ ok: true, value: null });
    expect(parseTolerance('0')).toEqual({ ok: true, value: 0 });
    expect(parseTolerance('0,5')).toEqual({ ok: true, value: 0.5 });
    expect(parseTolerance(100)).toEqual({ ok: true, value: 100 });
    expect(parseTolerance('1.2345')).toEqual({ ok: true, value: 1.2345 });
    expect(parseTolerance('1.23456').ok).toBe(false);
    expect(parseTolerance('100.01').ok).toBe(false);
    expect(parseTolerance('-1').ok).toBe(false);
    expect(parseTolerance('abc').ok).toBe(false);
    expect(parseTolerance(1e-7).ok).toBe(false);
    expect(checkBankAccountForm(form({ tolerance: '101' }), '', create).errorKey).toBe('ADMIN.BANK_ACCOUNTS.ERRORS.TOLERANCE');
    expect(checkBankAccountForm(form({ tolerance: '0,25' }), '', create).request?.matchTolerancePct).toBe(0.25);
  });

  it('identifier: normalised like the server, light format checks, type sent only with it', () => {
    expect(normalizeIdentifier(' zz00-test.test 0000 ')).toBe('ZZ00TESTTEST0000');
    const ok = checkBankAccountForm(form(), FAKE_IBAN_SHAPE, create);
    expect(ok.request).toMatchObject({ identifierType: 'IBAN', identifier: 'ZZ00TESTTEST0000' });
    expect(checkBankAccountForm(form({ identifierType: 'OTHER' }), 'AB-12', create).request)
      .toMatchObject({ identifierType: 'OTHER', identifier: 'AB12' });
    expect(checkBankAccountForm(form({ identifierType: 'RIB' }), 'AB1', create).errorKey)
      .toBe('ADMIN.BANK_ACCOUNTS.ERRORS.IDENTIFIER_FORMAT');
    expect(checkBankAccountForm(form({ identifierType: 'RIB' }), '0000/0000', create).field).toBe('identifier');
    expect(checkBankAccountForm(form({ identifierType: 'RIB' }), '0'.repeat(65), create).field).toBe('identifier');
    expect(checkBankAccountForm(form({ identifierType: 'IBAN' }), '0000 0000 0000 0000', create).errorKey)
      .toBe('ADMIN.BANK_ACCOUNTS.ERRORS.IDENTIFIER_IBAN');
    expect(checkBankAccountForm(form({ identifierType: 'SWIFT' }), 'AB12', create).errorKey)
      .toBe('ADMIN.BANK_ACCOUNTS.ERRORS.IDENTIFIER_TYPE');
  });

  it('key missing: an identifier cannot be sent, the rest of the account can', () => {
    const missing: BankAccountFormContext = { editing: null, encryption: 'missing' };
    expect(checkBankAccountForm(form(), FAKE_IBAN_SHAPE, missing).errorKey).toBe('ADMIN.BANK_ACCOUNTS.ERRORS.IDENTIFIER_KEY_MISSING');
    expect(checkBankAccountForm(form(), '', missing).request).toMatchObject({ identifier: null, identifierType: null });
    // Statut inconnu : le champ reste ouvert, le serveur juge.
    expect(checkBankAccountForm(form(), FAKE_IBAN_SHAPE, { editing: null, encryption: 'unknown' }).errorKey).toBeNull();
  });

  it('edit: empty identifier keeps the stored one; changing its type requires re-entering it', () => {
    const editing: BankAccountFormContext = { editing: { identifierType: 'RIB' }, encryption: 'available' };
    expect(checkBankAccountForm(form({ identifierType: 'RIB' }), '', editing).request)
      .toMatchObject({ identifier: null, identifierType: null });
    expect(checkBankAccountForm(form({ identifierType: 'IBAN' }), '', editing).errorKey)
      .toBe('ADMIN.BANK_ACCOUNTS.ERRORS.IDENTIFIER_TYPE_CHANGE');
    expect(checkBankAccountForm(form({ identifierType: 'IBAN' }), FAKE_IBAN_SHAPE, editing).request?.identifierType).toBe('IBAN');
    // Compte sans identifiant enregistré : le type affiché n'engage rien.
    expect(checkBankAccountForm(form({ identifierType: 'OTHER' }), '', { editing: { identifierType: null }, encryption: 'available' }).errorKey)
      .toBeNull();
  });

  it('currency choices: entity currency first, then the account\'s, then EUR and the CURRENCY list', () => {
    expect(currencyChoices(['usd', 'EUR', 'TND', 'euro', '', null], 'TND', 'GBP')).toEqual(['TND', 'GBP', 'EUR', 'USD']);
    expect(currencyChoices(null, null, null)).toEqual(['EUR']);
    expect(currencyChoices([], 'EGP', 'EGP')).toEqual(['EGP', 'EUR']);
  });
});
