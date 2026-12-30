import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fr from '../../../../../public/i18n/fr.json';
import en from '../../../../../public/i18n/en.json';
import { MCR_WIP_SOURCES, wipComparisonView, wipSourceView } from './mcr-wip.logic';

/**
 * Textes de la source du WIP du MCR (F.06 phase 3, P3-F1c) : FR + EN, mêmes paramètres {{…}}, et chaque clé
 * produite par les règles ou écrite dans la carte MCR, la comparaison et Admin › Recouvrement existe.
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

describe('mcr WIP source i18n (FR + EN) — P3-F1c', () => {
  it('same keys in both languages, no blank text, same {{parameters}}', () => {
    const f = leaves(at(fr, 'RECOUVREMENT.MCR.WIP'), 'RECOUVREMENT.MCR.WIP');
    const e = leaves(at(en, 'RECOUVREMENT.MCR.WIP'), 'RECOUVREMENT.MCR.WIP');
    expect(f.size).toBeGreaterThan(20);
    expect([...e.keys()].sort()).toEqual([...f.keys()].sort());
    for (const [key, text] of f) {
      expect(text.trim(), key).not.toBe('');
      expect((e.get(key) ?? '').trim(), key).not.toBe('');
      expect(params(e.get(key) ?? ''), key).toEqual(params(text));
    }
    expectBoth(['ADMIN.RECOUVREMENT_SETTINGS.MCR.WIP_SOURCE', 'ADMIN.RECOUVREMENT_SETTINGS.MCR.WIP_SOURCE_HINT']);
  });

  it('every key the rules produce has a text (labels, hints, statuses)', () => {
    const v = wipComparisonView({
      paysId: 1, asOf: null, currency: 'EUR', plReferenceMonth: null, wipFactor: 1, selectedSource: 'PM_TOOL',
      effectiveSource: 'PL_INTERIM', fallback: true,
      plInterim: { source: 'PL_INTERIM', available: true, status: 'AVAILABLE', wip: 0, intercompanyWip: 0, wipAfterFactor: 0,
                   intercompanyWipAfterFactor: 0, missingData: [] },
      pmTool: null,
    }, 'fr');
    expectBoth([
      ...MCR_WIP_SOURCES.flatMap(s => [wipSourceView(s).key, wipSourceView(s).hintKey]),
      v.plInterim.statusKey, v.pmTool.statusKey,
    ]);
  });

  it('every RECOUVREMENT.MCR.WIP / admin MCR key written in the card, the comparison and the admin card exists', () => {
    const files = [
      './mcr-wip-comparison.component.ts', './mcr-card.component.html',
      '../../admin/recouvrement-settings/recouvrement-settings-admin.component.html',
      '../../admin/recouvrement-settings/recouvrement-settings-admin.component.ts',
    ];
    const keys = new Set<string>();
    for (const file of files) {
      for (const m of source(file).matchAll(/'((?:RECOUVREMENT\.MCR\.WIP|ADMIN\.RECOUVREMENT_SETTINGS\.MCR)\.[A-Z0-9_.]+[A-Z0-9_])'/g)) {
        keys.add(m[1]);
      }
    }
    expect([...keys].filter(k => k.startsWith('RECOUVREMENT.MCR.WIP')).length).toBeGreaterThan(15);
    expect(keys.has('ADMIN.RECOUVREMENT_SETTINGS.MCR.WIP_SOURCE')).toBe(true);
    expectBoth([...keys]);
  });
});
