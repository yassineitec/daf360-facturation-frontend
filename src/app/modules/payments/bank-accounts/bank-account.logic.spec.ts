import {
  BANK_STRATEGIES, MASK_FALLBACK, NO_ACCOUNT, RULE_KEY_MISSING, accountOptionLabel, accountSelectionValue,
  accountsLoadOutcome, bankAccountsAccess, canImportWith, displayMask, encryptionAfterError, encryptionStateOf,
  importAccountChoices, importAccountView, importLinkedAccount, isManualOnly, keepSelectedAccount, normalizeStrategy,
  parseAccountSelection, serverRule, strategyView,
} from './bank-account.logic';
import type { BankAccountDto } from './bank-account.model';

/** Comptes fictifs — aucun identifiant réel : seulement des masques synthétiques. */
const account = (over: Partial<BankAccountDto> = {}): BankAccountDto => ({
  id: 1, paysId: 53, label: 'Compte principal', bankName: 'Banque Test', currency: 'EUR',
  strategy: 'DOMESTIC_PROBABILISTIC', matchTolerancePct: null, identifierType: 'IBAN', identifierMasked: '•••• 0000',
  active: true, createdBy: 1, createdAt: null, updatedBy: 1, updatedAt: null, ...over,
});

describe('bank account logic', () => {
  describe('permissions', () => {
    const has = (...codes: string[]) => (c: string) => codes.includes(c);

    it('FACT_VIEW_PAYMENT reads, FACT_MANAGE_BANK_ACCOUNTS reads and writes, nothing else does', () => {
      expect(bankAccountsAccess(has('FACT_VIEW_PAYMENT'))).toEqual({ canRead: true, canManage: false });
      expect(bankAccountsAccess(has('FACT_MANAGE_BANK_ACCOUNTS'))).toEqual({ canRead: true, canManage: true });
      expect(bankAccountsAccess(has('FACT_MANAGE_PAYMENT', 'FACT_BANK_RECONCILIATION'))).toEqual({ canRead: false, canManage: false });
      expect(bankAccountsAccess(has())).toEqual({ canRead: false, canManage: false });
    });
  });

  describe('strategy', () => {
    it('labels, help and colour per strategy, in selector order', () => {
      expect(BANK_STRATEGIES).toEqual(['SWIFT_AUTO_MATCH', 'DOMESTIC_PROBABILISTIC', 'MANUAL_ONLY']);
      expect(strategyView('SWIFT_AUTO_MATCH')).toMatchObject({
        key: 'PAYMENTS.BANK_ACCOUNTS.STRATEGY.SWIFT_AUTO_MATCH',
        hintKey: 'PAYMENTS.BANK_ACCOUNTS.STRATEGY.SWIFT_AUTO_MATCH_HINT', variant: 'teal', known: true,
      });
      expect(strategyView('DOMESTIC_PROBABILISTIC')?.key).toBe('PAYMENTS.BANK_ACCOUNTS.STRATEGY.DOMESTIC_PROBABILISTIC');
      expect(strategyView('MANUAL_ONLY')).toMatchObject({ variant: 'warning', chip: 'bg-warning/10 text-warning' });
    });

    it('case and spaces ignored; no code = no badge; unknown code = neutral badge keeping the code', () => {
      expect(strategyView(' manual_only ')?.code).toBe('MANUAL_ONLY');
      expect(normalizeStrategy('swift_auto_match')).toBe('SWIFT_AUTO_MATCH');
      expect(strategyView(null)).toBeNull();
      expect(strategyView('  ')).toBeNull();
      expect(strategyView('AI_MATCH')).toMatchObject({
        code: 'AI_MATCH', key: 'PAYMENTS.BANK_ACCOUNTS.STRATEGY.UNKNOWN', variant: 'neutral', known: false,
      });
      expect(normalizeStrategy('AI_MATCH')).toBeNull();
    });

    it('MANUAL_ONLY is the only strategy that refuses a file import', () => {
      expect(isManualOnly(account({ strategy: 'MANUAL_ONLY' }))).toBe(true);
      expect(isManualOnly(account({ strategy: 'SWIFT_AUTO_MATCH' }))).toBe(false);
      expect(isManualOnly(null)).toBe(false);
      expect(canImportWith(account({ strategy: 'MANUAL_ONLY' }))).toBe(false);
      expect(canImportWith(account({ strategy: 'DOMESTIC_PROBABILISTIC' }))).toBe(true);
      expect(canImportWith(null)).toBe(true);
    });
  });

  describe('masked identifier', () => {
    it('shows the API mask as is, nothing without an identifier', () => {
      expect(displayMask('•••• 0000')).toBe('•••• 0000');
      expect(displayMask('•••• AB12')).toBe('•••• AB12');
      expect(displayMask(null)).toBeNull();
      expect(displayMask(undefined)).toBeNull();
      expect(displayMask('  ')).toBeNull();
    });

    it('never shows a value that is not the API mask (defence if a clear value ever came back)', () => {
      // Valeurs synthétiques : aucune n'est un identifiant réel.
      expect(displayMask('ZZ00TESTTEST0000')).toBe(MASK_FALLBACK);
      expect(displayMask('•••• 00000')).toBe(MASK_FALLBACK);
      expect(displayMask('•••• 00 00')).toBe(MASK_FALLBACK);
      expect(displayMask('0000')).toBe(MASK_FALLBACK);
      expect(displayMask('**** 0000')).toBe(MASK_FALLBACK);
    });

    it('option label = label · bank · currency · mask, missing parts dropped', () => {
      expect(accountOptionLabel(account())).toBe('Compte principal · Banque Test · EUR · •••• 0000');
      expect(accountOptionLabel(account({ bankName: null, identifierMasked: null }))).toBe('Compte principal · EUR');
      expect(accountOptionLabel(account({ identifierMasked: 'ZZ00TESTTEST0000' }))).toBe('Compte principal · Banque Test · EUR · ••••');
    });
  });

  describe('import account picker', () => {
    it('keeps active accounts of the import entity only, sorted by label', () => {
      const list = [
        account({ id: 1, label: 'Zeta', paysId: 53 }),
        account({ id: 2, label: 'alpha', paysId: 53 }),
        account({ id: 3, label: 'Beta', paysId: 53, active: false }),
        account({ id: 4, label: 'Autre entité', paysId: 179 }),
      ];
      expect(importAccountChoices(list, 53).map(a => a.id)).toEqual([2, 1]);
      expect(importAccountChoices(list, 179).map(a => a.id)).toEqual([4]);
      // Entité non précisée : le serveur a résolu la même pour la liste et l'import.
      expect(importAccountChoices(list, null).map(a => a.id)).toEqual([2, 4, 1]);
      expect(importAccountChoices(null, 53)).toEqual([]);
    });

    it('currency hint and manual-only explanation for the chosen account', () => {
      expect(importAccountView(account({ currency: 'tnd', strategy: 'SWIFT_AUTO_MATCH' }))).toMatchObject({
        currency: 'TND', manualOnly: false, strategy: { code: 'SWIFT_AUTO_MATCH' },
      });
      expect(importAccountView(account({ strategy: 'MANUAL_ONLY' }))?.manualOnly).toBe(true);
      expect(importAccountView(null)).toBeNull();
    });

    it('a selection that left the choices falls back to "no account"', () => {
      const choices = [account({ id: 7 })];
      expect(keepSelectedAccount(7, choices)).toBe(7);
      expect(keepSelectedAccount(8, choices)).toBeNull();
      expect(keepSelectedAccount(null, choices)).toBeNull();
    });

    it('selector values: "no account" by default, an id otherwise', () => {
      expect(accountSelectionValue(null)).toBe(NO_ACCOUNT);
      expect(accountSelectionValue(12)).toBe('12');
      expect(parseAccountSelection('12')).toBe(12);
      expect(parseAccountSelection(NO_ACCOUNT)).toBeNull();
      expect(parseAccountSelection('')).toBeNull();
      expect(parseAccountSelection('abc')).toBeNull();
      expect(parseAccountSelection('-3')).toBeNull();
      expect(parseAccountSelection(undefined)).toBeNull();
    });

    it('a listed statement shows its linked account label and strategy (no mask in that DTO)', () => {
      expect(importLinkedAccount({ bankAccountId: 3, bankAccountLabel: ' Compte devises ', bankAccountStrategy: 'SWIFT_AUTO_MATCH' }))
        .toEqual({ label: 'Compte devises', strategy: 'SWIFT_AUTO_MATCH' });
      expect(importLinkedAccount({ bankAccountId: 3, bankAccountLabel: null })).toEqual({ label: '#3', strategy: null });
      expect(importLinkedAccount({ bankAccountId: null })).toBeNull();
      expect(importLinkedAccount({})).toBeNull();
      expect(importLinkedAccount(null)).toBeNull();
    });

    it('403 hides the picker silently, other errors show a message', () => {
      expect(accountsLoadOutcome({ status: 403 })).toBe('hidden');
      expect(accountsLoadOutcome({ status: 500 })).toBe('error');
      expect(accountsLoadOutcome(null)).toBe('error');
    });
  });

  describe('encryption key', () => {
    it('reads the status endpoint as available / missing / unknown', () => {
      expect(encryptionStateOf({ available: true })).toBe('available');
      expect(encryptionStateOf({ available: false })).toBe('missing');
      expect(encryptionStateOf(null)).toBe('unknown');
      expect(encryptionStateOf({})).toBe('unknown');
    });

    it('a RG_BANK_ACCOUNT_KEY_MISSING refusal switches to missing, other refusals keep the state', () => {
      const keyMissing = { status: 422, error: { detail: 'Clé absente.', rule: RULE_KEY_MISSING } };
      expect(serverRule(keyMissing)).toBe('RG_BANK_ACCOUNT_KEY_MISSING');
      expect(encryptionAfterError('available', keyMissing)).toBe('missing');
      expect(encryptionAfterError('unknown', keyMissing)).toBe('missing');
      const duplicate = { status: 422, error: { detail: 'Doublon.', rule: 'RG_BANK_ACCOUNT_DUPLICATE' } };
      expect(encryptionAfterError('available', duplicate)).toBe('available');
      expect(serverRule({ status: 500 })).toBeNull();
      expect(serverRule({ error: 'texte' })).toBeNull();
    });
  });
});
