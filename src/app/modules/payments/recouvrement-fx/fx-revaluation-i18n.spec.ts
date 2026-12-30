import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fr from '../../../../../public/i18n/fr.json';
import en from '../../../../../public/i18n/en.json';
import {
  FX_RATE_STATUSES, checkCloseNote, fxActions, fxRateStatusView, fxRefusal, fxRunOutcomeView, fxRunStatusView,
} from './fx-revaluation.logic';

/**
 * Textes de la vue « Réévaluation de change » (F.06 phase 3, P3-F1c) : chaque clé existe en FR et en EN, avec
 * les mêmes paramètres {{…}} ; chaque clé produite par les règles ou écrite dans le composant a un texte.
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

const source = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');

describe('fx revaluation i18n (FR + EN) — P3-F1c', () => {
  it('same keys in both languages, no blank text, same {{parameters}}', () => {
    const f = leaves(at(fr, 'RECOUVREMENT.FX'), 'RECOUVREMENT.FX');
    const e = leaves(at(en, 'RECOUVREMENT.FX'), 'RECOUVREMENT.FX');
    expect(f.size).toBeGreaterThan(50);
    expect([...e.keys()].sort()).toEqual([...f.keys()].sort());
    for (const [key, text] of f) {
      expect(text.trim(), key).not.toBe('');
      expect((e.get(key) ?? '').trim(), key).not.toBe('');
      expect(params(e.get(key) ?? ''), key).toEqual(params(text));
    }
    expectBoth(['FACTURATION.layout.NAV.RECOVERY_FX']);
  });

  it('every key the rules produce has a text', () => {
    const today = new Date(2026, 11, 30);
    const keys = [
      ...['OPEN', 'LOCKED', null].map(s => fxRunStatusView(s).key),
      ...FX_RATE_STATUSES.map(s => fxRateStatusView(s)!.key!),
      ...['COMPUTED', 'COMPUTED_AND_LOCKED', 'LOCKED_WITHOUT_RECOMPUTE', 'ALREADY_LOCKED', 'X'].map(o => fxRunOutcomeView(o).key),
      ...[409, 403, 404, 422, 500].map(status => fxRefusal({ status, error: {} }, 'f').titleKey),
      fxActions({ status: 'LOCKED', missingRateCount: 0 }, '2026-11', () => true, today).runBlockedKey!,
      fxActions({ status: 'OPEN', missingRateCount: 0 }, '2026-10', () => true, today).runBlockedKey!,
      checkCloseNote('', 1).errorKey!,
      checkCloseNote('x'.repeat(501), 0).errorKey!,
    ];
    expectBoth(keys);
  });

  it('every RECOUVREMENT.FX key written in the screen and its rules exists', () => {
    const files = ['./recouvrement-fx.component.html', './recouvrement-fx.component.ts', './fx-revaluation.logic.ts'];
    const keys = new Set<string>();
    for (const file of files) {
      for (const m of source(file).matchAll(/'(RECOUVREMENT\.FX\.[A-Z0-9_.]+[A-Z0-9_])'/g)) keys.add(m[1]);
    }
    expect(keys.size).toBeGreaterThan(40);
    expectBoth([...keys]);
    // Clés partagées lues par l'écran.
    expectBoth(['PAYMENTS.COMMON.CANCEL', 'COMMON.PAGINATION.PER_PAGE', 'COMMON.PAGINATION.SUMMARY',
                'COMMON.PAGINATION.FIRST', 'COMMON.PAGINATION.LAST', 'RECOUVREMENT.RECEIVABLE.OPEN']);
  });
});
