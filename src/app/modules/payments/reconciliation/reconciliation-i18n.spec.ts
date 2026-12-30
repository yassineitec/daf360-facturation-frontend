import fr from '../../../../../public/i18n/fr.json';
import en from '../../../../../public/i18n/en.json';
import {
  MT103_SOURCES, REFUSAL_TITLES, confidenceView, mt103SourceKey,
} from './match.logic';
import { agingRange } from './unmatched-aging.logic';
import { checkManualTransaction, emptyManualTxForm } from './manual-transaction.logic';
import type { ManualTxForm } from './manual-transaction.logic';
import type { BankAccountDto } from '../bank-accounts/bank-account.model';

/**
 * Textes de l'écran de rapprochement ajoutés par le lot P3-F1b (F.06 phase 3, WP3.5) : chaque clé existe en
 * FR et en EN, avec les mêmes paramètres {{…}} ; chaque clé produite par les règles ou écrite dans les
 * gabarits a un texte.
 */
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

function expectBoth(keys: readonly string[]): void {
  for (const key of keys) {
    expect(typeof at(fr, key), `fr:${key}`).toBe('string');
    expect(typeof at(en, key), `en:${key}`).toBe('string');
    expect(params(at(en, key) as string), key).toEqual(params(at(fr, key) as string));
  }
}

/** Espaces de noms ajoutés par le lot P3-F1b. */
const P3F1B_NAMESPACES = [
  'PAYMENTS.RECON.MATCH', 'PAYMENTS.RECON.REFUSAL', 'PAYMENTS.RECON.MT103_SOURCE', 'PAYMENTS.RECON.TX',
  'PAYMENTS.RECON.IMPORT_MATCH', 'PAYMENTS.RECON.AGING', 'PAYMENTS.MANUAL_TX',
];

describe('reconciliation i18n (FR + EN) — P3-F1b', () => {
  it('same keys in both languages, no blank text, same {{parameters}}', () => {
    for (const ns of P3F1B_NAMESPACES) {
      const f = leaves(at(fr, ns), ns);
      const e = leaves(at(en, ns), ns);
      expect(f.size, ns).toBeGreaterThan(0);
      expect([...e.keys()].sort(), ns).toEqual([...f.keys()].sort());
      for (const [key, text] of f) {
        expect(text.trim(), key).not.toBe('');
        expect((e.get(key) ?? '').trim(), key).not.toBe('');
        expect(params(e.get(key) ?? ''), key).toEqual(params(text));
      }
    }
  });

  it('every key the matching rules produce has a text', () => {
    const keys = [
      ...[95, 75, 10].map(s => confidenceView(s)!.labelKey),
      ...Object.values(REFUSAL_TITLES),
      'PAYMENTS.RECON.REFUSAL.FOUR_EYES', 'PAYMENTS.RECON.REFUSAL.FORBIDDEN', 'PAYMENTS.RECON.REFUSAL.REFRESHED',
      ...[...MT103_SOURCES, 'SOMETHING_NEW'].map(s => mt103SourceKey(s)!.key),
      ...['NOT_OPEN', 'DEBIT', 'CHOOSE', 'CHOOSE_AMBIGUOUS', 'CURRENCY'].map(k => `PAYMENTS.RECON.MATCH.SELECT.${k}`),
    ];
    expectBoth(keys);
  });

  it('every text of the transaction table, its detail and the confirmation exists', () => {
    expectBoth([
      'PAYMENTS.TX_TABLE.EMPTY', 'PAYMENTS.TX_TABLE.ERROR_REJECT',
      'PAYMENTS.RECON.TX.FOUR_EYES_SHORT', 'PAYMENTS.RECON.TX.FOUR_EYES_HINT', 'PAYMENTS.RECON.TX.READ_ONLY',
      ...['DATE', 'REF', 'PAYER', 'AMOUNT', 'STATUS', 'PROPOSED_INVOICE', 'ACTIONS'].map(k => `PAYMENTS.TX_TABLE.COL.${k}`),
      ...['CONFIRM', 'CHOOSE', 'PARTIAL', 'REJECT', 'MATCH', 'ACOMPTE', 'DOCUMENT'].map(k => `PAYMENTS.TX_TABLE.BTN.${k}`),
      ...['UNMATCHED', 'PROPOSED', 'CONFIRMED', 'REJECTED', 'PARTIALLY_MATCHED', 'ACOMPTE'].map(k => `PAYMENTS.STATUT.${k}`),
      ...['TITLE', 'TEXT_PLAIN', 'UNKNOWN_INVOICE', 'UNKNOWN_CLIENT', 'CONFIRM_BTN', 'ERROR', 'DONE', 'DONE_RECEIPT']
        .map(k => `PAYMENTS.CONFIRM.${k}`),
      'PAYMENTS.MANUAL_MATCH.ERROR', 'PAYMENTS.PARTIAL.ERROR', 'PAYMENTS.ACOMPTE.ERROR',
      ...['TITLE', 'TX_LABEL', 'SEARCH_LABEL', 'SELECTED_PLAIN', 'CONFIRM_BTN'].map(k => `PAYMENTS.MANUAL_MATCH.${k}`),
      'PAYMENTS.COMMON.CANCEL', 'PAYMENTS.COMMON.SAVING', 'PAYMENTS.COMMON.DRAFT', 'PAYMENTS.COMMON.DUE_PREFIX',
      'PAYMENTS.COMMON.SEARCH_PH', 'PAYMENTS.COMMON.SEARCHING',
      ...['DOCUMENT_TITLE', 'DOCUMENT_HINT', 'DOCUMENT_DONE', 'UPLOAD', 'UPLOAD_ERROR', 'CLOSE']
        .map(k => `RECOUVREMENT.RECEIPTS.MODAL.${k}`),
    ]);
    expect(params(at(fr, 'PAYMENTS.CONFIRM.TEXT_PLAIN') as string)).toEqual(['amount', 'client', 'date', 'invoice']);
    expect(at(fr, 'PAYMENTS.CONFIRM.TEXT_PLAIN') as string).not.toMatch(/<[a-z]/i);
  });

  it('every text of the reject confirmation exists, with the parameters the rule passes (P3-F1c)', () => {
    expectBoth([
      ...['REJECT_TITLE', 'REJECT_TEXT', 'REJECT_PROPOSED', 'REJECT_FINAL'].map(k => `PAYMENTS.RECON.TX.${k}`),
      'PAYMENTS.TX_TABLE.BTN.REJECT', 'PAYMENTS.COMMON.CANCEL',
    ]);
    expect(params(at(fr, 'PAYMENTS.RECON.TX.REJECT_TEXT') as string)).toEqual(['amount', 'date', 'reference']);
    expect(params(at(en, 'PAYMENTS.RECON.TX.REJECT_PROPOSED') as string)).toEqual(['invoice']);
  });

  it('every text of the statements list and the selected statement header exists (strategy, tolerance)', () => {
    expectBoth([
      ...['NO_ACCOUNT', 'NO_ACCOUNT_SHORT', 'TOLERANCE', 'TOLERANCE_SHORT', 'TOLERANCE_TITLE']
        .map(k => `PAYMENTS.RECON.IMPORT_MATCH.${k}`),
      'PAYMENTS.BANK_ACCOUNTS.PICKER.LINKED',
    ]);
    expect(params(at(fr, 'PAYMENTS.RECON.IMPORT_MATCH.TOLERANCE_SHORT') as string)).toEqual(['value']);
  });

  it('every text of the unmatched aging card exists, with the parameters the rules pass', () => {
    const bounded = agingRange(8, 30);
    const open = agingRange(91, null);
    expectBoth([
      bounded.labelKey, open.labelKey,
      ...['LINES', 'OLDEST', 'COL_AGE', 'COL_LINES', 'COL_AMOUNT', 'BAR_TITLE', 'CURRENCY_TITLE', 'HINT', 'AS_OF']
        .map(k => `PAYMENTS.RECON.AGING.${k}`),
      'PAYMENTS.RECON.UNMATCHED_TITLE',
    ]);
    expect(params(at(fr, bounded.labelKey) as string)).toEqual(Object.keys(bounded.labelParams).sort());
    expect(params(at(en, open.labelKey) as string)).toEqual(Object.keys(open.labelParams).sort());
  });

  it('every text of the manual entry exists, and every error its rules can produce', () => {
    expectBoth([
      ...['TITLE', 'INFO', 'DATE', 'AMOUNT', 'CURRENCY', 'REFERENCE', 'REF_PH', 'DESCRIPTION', 'DESC_PH', 'CREATE_BTN', 'ERROR',
          'ACCOUNT', 'ACCOUNT_NONE', 'ACCOUNT_HINT', 'NO_ACCOUNT', 'ACCOUNTS_ERROR', 'MANUAL_ONLY_INFO', 'CURRENCY_LOCKED',
          'SOURCE_DOC', 'SOURCE_DOC_PH', 'SOURCE_DOC_HINT', 'PAYER', 'PAYER_PH', 'MT103', 'MT103_HINT', 'ENTERED_BY', 'FOUR_EYES']
        .map(k => `PAYMENTS.MANUAL_TX.${k}`),
      'PAYMENTS.BANK_ACCOUNTS.PICKER.LOADING', 'PAYMENTS.BANK_ACCOUNTS.PICKER.MANUAL_ENTRY',
      ...['MANUAL_TEXT', 'TRANSACTIONS_TEXT', 'ACTIONS_TEXT', 'UNMATCHED_TEXT'].map(k => `GUIDE.RECONCILIATION.${k}`),
    ]);
    const manualOnly = { id: 4, strategy: 'MANUAL_ONLY', currency: 'EGP' } as Pick<BankAccountDto, 'id' | 'strategy' | 'currency'>;
    const swift = { id: 5, strategy: 'SWIFT_AUTO_MATCH', currency: 'USD' } as Pick<BankAccountDto, 'id' | 'strategy' | 'currency'>;
    const ok: ManualTxForm = { ...emptyManualTxForm(), transactionDate: '2026-12-15', amount: 10 };
    const cases: [Partial<ManualTxForm>, Pick<BankAccountDto, 'id' | 'strategy' | 'currency'> | null][] = [
      [{ transactionDate: '' }, null],
      [{ amount: 0 }, null],
      [{ amount: '1.2345' }, null],
      [{ currency: 'EURO' }, null],
      [{}, manualOnly],
      [{ sourceDocumentRef: 'stored:x' }, null],
      [{ reference: 'r'.repeat(256) }, null],
      [{ mt103Reference: 'm'.repeat(101) }, swift],
    ];
    const keys = new Set(cases.map(([over, acc]) => checkManualTransaction({ ...ok, ...over }, acc).errorKey));
    expect(keys.has(null)).toBe(false);
    expect(keys.size).toBe(7);
    expectBoth([...keys] as string[]);
    expect(params(at(fr, 'PAYMENTS.MANUAL_TX.ERRORS.TOO_LONG') as string)).toEqual(['max']);
  });
});
