import fr from '../../../../../public/i18n/fr.json';
import en from '../../../../../public/i18n/en.json';
import { BANK_STRATEGIES, strategyView } from '../../payments/bank-accounts/bank-account.logic';
import { IDENTIFIER_TYPES, checkBankAccountForm } from './bank-account-form.logic';
import type { BankAccountForm, BankAccountFormContext } from './bank-account-form.logic';
import { ENTITY_TOLERANCE_BOUNDS, checkEntityTolerance } from './bank-match-settings.logic';

/** Chaque texte des comptes bancaires existe en FR et en EN, avec les mêmes paramètres {{…}}. */
type Tree = { [k: string]: string | Tree };

function leaves(tree: unknown, prefix: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string) => {
    if (typeof node === 'string') { out.set(path, node); return; }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Tree)) walk(v, path ? `${path}.${k}` : k);
    }
  };
  walk(tree, prefix);
  return out;
}

function at(root: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((n, k) => (n && typeof n === 'object' ? (n as Tree)[k] : undefined), root);
}

const params = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]).sort();

/** Les espaces de noms ajoutés par les comptes bancaires (F.06 phase 3, WP3.5). */
const NAMESPACES = ['ADMIN.BANK_ACCOUNTS', 'PAYMENTS.BANK_ACCOUNTS', 'ADMIN.TABS.BANK_ACCOUNTS'];

describe('bank accounts i18n (FR + EN)', () => {
  it('same keys in both languages, no blank text, same {{parameters}}', () => {
    for (const ns of NAMESPACES) {
      const f = leaves(at(fr, ns), ns);
      const e = leaves(at(en, ns), ns);
      expect(f.size).toBeGreaterThan(0);
      expect([...e.keys()].sort()).toEqual([...f.keys()].sort());
      for (const [key, text] of f) {
        expect(text.trim(), key).not.toBe('');
        expect((e.get(key) ?? '').trim(), key).not.toBe('');
        expect(params(e.get(key) ?? ''), key).toEqual(params(text));
      }
    }
  });

  it('every strategy and identifier-type label the screens ask for exists', () => {
    const keys = [
      ...[...BANK_STRATEGIES, 'SOMETHING_NEW'].flatMap(s => [strategyView(s)!.key, strategyView(s)!.hintKey]),
      ...IDENTIFIER_TYPES.map(t => `PAYMENTS.BANK_ACCOUNTS.IDENTIFIER_TYPE.${t}`),
    ];
    for (const key of keys) {
      expect(typeof at(fr, key), key).toBe('string');
      expect(typeof at(en, key), key).toBe('string');
    }
  });

  it('every text of the import account picker (reconciliation screen) exists', () => {
    const keys = [
      'LABEL', 'NONE', 'HINT', 'LOADING', 'CURRENCY_HINT', 'MANUAL_ONLY_TITLE', 'MANUAL_ONLY_TEXT', 'MANUAL_ENTRY',
      'NO_ACCOUNT', 'MANAGE', 'LOAD_ERROR', 'LINKED',
    ].map(k => `PAYMENTS.BANK_ACCOUNTS.PICKER.${k}`);
    for (const key of keys) {
      expect(typeof at(fr, key), key).toBe('string');
      expect(typeof at(en, key), key).toBe('string');
    }
    expect(params(at(fr, 'PAYMENTS.BANK_ACCOUNTS.PICKER.CURRENCY_HINT') as string)).toEqual(['currency']);
  });

  it('every form error the rules can produce has a text', () => {
    const ok: BankAccountForm = {
      label: 'Compte principal', bankName: '', currency: 'EUR', strategy: 'MANUAL_ONLY', tolerance: '', identifierType: 'IBAN',
    };
    const ctx: BankAccountFormContext = { editing: null, encryption: 'available' };
    const cases: [Partial<BankAccountForm>, string, BankAccountFormContext][] = [
      [{ label: '' }, '', ctx],
      [{ label: 'x'.repeat(101) }, '', ctx],
      [{ label: 'Compte 1234 5678' }, '', ctx],
      [{ bankName: 'b'.repeat(101) }, '', ctx],
      [{ bankName: 'Banque 1234 5678' }, '', ctx],
      [{ currency: '' }, '', ctx],
      [{ strategy: '' }, '', ctx],
      [{ tolerance: '101' }, '', ctx],
      [{ identifierType: 'SWIFT' }, 'AB12', ctx],
      [{ identifierType: 'OTHER' }, 'AB', ctx],
      [{}, '0000 0000 0000 0000', ctx],
      [{ identifierType: 'IBAN' }, '', { editing: { identifierType: 'RIB' }, encryption: 'available' }],
      [{}, 'AB12', { editing: null, encryption: 'missing' }],
    ];
    const produced = new Set(cases.map(([over, id, c]) => checkBankAccountForm({ ...ok, ...over }, id, c).errorKey));
    expect(produced.has(null)).toBe(false);
    expect(produced.size).toBe(cases.length);
    for (const key of produced) {
      expect(typeof at(fr, key!), key!).toBe('string');
      expect(typeof at(en, key!), key!).toBe('string');
    }
  });

  it('every text of the entity matching tolerance card exists (P3-F1b), errors with the bounds they receive', () => {
    const errors = new Set(['', 'abc', '101', '0.5'].map(v => checkEntityTolerance(v).errorKey).filter((k): k is string => !!k));
    expect(errors.size).toBe(2);
    const keys = [
      ...errors,
      ...['TITLE', 'INTRO', 'LOADING', 'FIELD', 'FIELD_HINT', 'CURRENT', 'OVERRIDE_HINT', 'SYSTEM_DEFAULT', 'UPDATED', 'SAVED',
          'ERRORS.LOAD', 'ERRORS.SAVE'].map(k => `ADMIN.BANK_ACCOUNTS.MATCHING.${k}`),
      'ADMIN.BANK_ACCOUNTS.TOLERANCE_DEFAULT', 'ADMIN.BANK_ACCOUNTS.TOLERANCE_DEFAULT_VALUE',
    ];
    for (const key of keys) {
      expect(typeof at(fr, key), key).toBe('string');
      expect(typeof at(en, key), key).toBe('string');
    }
    const bounds = Object.keys(ENTITY_TOLERANCE_BOUNDS).sort();
    expect(params(at(fr, 'ADMIN.BANK_ACCOUNTS.MATCHING.ERRORS.RANGE') as string)).toEqual(bounds);
    expect(params(at(en, 'ADMIN.BANK_ACCOUNTS.MATCHING.FIELD_HINT') as string)).toEqual(bounds);
  });
});
