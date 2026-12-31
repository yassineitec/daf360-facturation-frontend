import { bankAccountsAccess } from '../../payments/bank-accounts/bank-account.logic';
import {
  ENTITY_TOLERANCE_BOUNDS, accountToleranceLabel, checkEntityTolerance, matchSettingsUi, matchSettingsView, toleranceDirty,
} from './bank-match-settings.logic';

describe('bank-match-settings.logic — tolerance validation (0-100)', () => {
  it('accepts a percentage from 0 to 100 with at most 4 decimals', () => {
    expect(checkEntityTolerance('0')).toEqual({ errorKey: null, value: 0 });
    expect(checkEntityTolerance(0.5)).toEqual({ errorKey: null, value: 0.5 });
    expect(checkEntityTolerance('1,25')).toEqual({ errorKey: null, value: 1.25 });
    expect(checkEntityTolerance('100')).toEqual({ errorKey: null, value: 100 });
    expect(checkEntityTolerance('0.1234')).toEqual({ errorKey: null, value: 0.1234 });
    expect(ENTITY_TOLERANCE_BOUNDS).toEqual({ min: 0, max: 100, decimals: 4 });
  });

  it('requires a value — the entity default can never be blank', () => {
    expect(checkEntityTolerance('')).toEqual({ errorKey: 'ADMIN.BANK_ACCOUNTS.MATCHING.ERRORS.REQUIRED', value: null });
    expect(checkEntityTolerance('   ')).toEqual({ errorKey: 'ADMIN.BANK_ACCOUNTS.MATCHING.ERRORS.REQUIRED', value: null });
    expect(checkEntityTolerance(null).errorKey).toBe('ADMIN.BANK_ACCOUNTS.MATCHING.ERRORS.REQUIRED');
  });

  it('refuses negative, above 100, more than 4 decimals, exponent or text', () => {
    for (const bad of ['-0.1', '100.0001', '101', '0.12345', '1e2', 'abc', -1]) {
      expect(checkEntityTolerance(bad), String(bad)).toEqual({ errorKey: 'ADMIN.BANK_ACCOUNTS.MATCHING.ERRORS.RANGE', value: null });
    }
  });

  it('compares the input with the saved value numerically', () => {
    expect(toleranceDirty('0.5', 0.5)).toBe(false);
    expect(toleranceDirty('0,50', 0.5)).toBe(false);
    expect(toleranceDirty('0.75', 0.5)).toBe(true);
    expect(toleranceDirty('', 0.5)).toBe(true);
    expect(toleranceDirty('0.5', null)).toBe(true);
  });
});

describe('bank-match-settings.logic — permission-driven visibility', () => {
  it('hides the card without read right, read-only for FACT_VIEW_PAYMENT, editable for FACT_MANAGE_BANK_ACCOUNTS', () => {
    expect(matchSettingsUi(bankAccountsAccess(() => false))).toEqual({ showCard: false, editable: false });
    expect(matchSettingsUi(bankAccountsAccess(c => c === 'FACT_VIEW_PAYMENT'))).toEqual({ showCard: true, editable: false });
    expect(matchSettingsUi(bankAccountsAccess(c => c === 'FACT_MANAGE_BANK_ACCOUNTS'))).toEqual({ showCard: true, editable: true });
  });
});

describe('bank-match-settings.logic — display', () => {
  it('shows the stored value, or the system default when the entity has none', () => {
    expect(matchSettingsView({ paysId: 53, defaultTolerancePct: 0.25, systemDefaultPct: 0.5, stored: true, updatedAt: '2026-12-30T10:00:00Z' }))
      .toEqual({ valuePct: 0.25, systemDefaultPct: 0.5, isSystemDefault: false, updatedAt: '2026-12-30T10:00:00Z' });
    expect(matchSettingsView({ paysId: 53, defaultTolerancePct: 0.5, systemDefaultPct: 0.5, stored: false }))
      .toMatchObject({ valuePct: 0.5, isSystemDefault: true, updatedAt: null });
    expect(matchSettingsView({ paysId: 53 })).toMatchObject({ valuePct: 0.5, systemDefaultPct: 0.5, isSystemDefault: true });
    expect(matchSettingsView(null)).toBeNull();
  });

  it('labels an account tolerance: its own, else the entity default with its value when known', () => {
    const fmt = (n: number) => `${n} %`;
    const t = (k: string, p?: Record<string, unknown>) => (p ? `${k}(${p['value']})` : k);
    expect(accountToleranceLabel(0.25, 0.5, fmt, t)).toBe('0.25 %');
    expect(accountToleranceLabel(0, 0.5, fmt, t)).toBe('0 %');
    expect(accountToleranceLabel(null, 0.5, fmt, t)).toBe('ADMIN.BANK_ACCOUNTS.TOLERANCE_DEFAULT_VALUE(0.5 %)');
    expect(accountToleranceLabel(null, null, fmt, t)).toBe('ADMIN.BANK_ACCOUNTS.TOLERANCE_DEFAULT');
  });
});
