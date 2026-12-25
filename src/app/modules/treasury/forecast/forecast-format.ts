/** Mise en forme des montants et des mois du prévisionnel, au format du template Stitch. */

const SYMBOLS: Record<string, string> = { EUR: '€', USD: '$', GBP: '£', CHF: 'CHF', JPY: '¥' };

export function currencySymbol(currency: string | null | undefined): string {
  const c = (currency ?? '').toUpperCase();
  return SYMBOLS[c] ?? c;
}

/**
 * `1 250 000 €` — entier, espaces de milliers, symbole en suffixe comme le template.
 * `sign: true` → `+680 000 €` / `-150 000 €` (zéro sans signe). `approx` préfixe `≈ `.
 */
export function fmtAmount(
  v: number | null | undefined, currency: string | null | undefined,
  opts: { sign?: boolean; approx?: boolean; locale?: string } = {},
): string {
  if (v == null || Number.isNaN(v)) return '—';
  const rounded = Math.round(v);
  const body = new Intl.NumberFormat(opts.locale ?? 'fr-FR', { maximumFractionDigits: 0 }).format(Math.abs(rounded));
  const sign = rounded < 0 ? '-' : (opts.sign && rounded > 0 ? '+' : '');
  const sym = currencySymbol(currency);
  return `${opts.approx ? '≈ ' : ''}${sign}${body}${sym ? '\u00a0' + sym : ''}`;
}

/** `1.25M`, `680k`, `950` — axes et barres de graphique. */
export function fmtCompact(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return '—';
  const a = Math.abs(v);
  const s = v < 0 ? '-' : '';
  const trim = (x: number) => String(Number(x.toFixed(2)));
  if (a >= 1_000_000) return `${s}${trim(a / 1_000_000)}M`;
  if (a >= 1_000) return `${s}${trim(Number((a / 1_000).toFixed(a >= 100_000 ? 0 : 1)))}k`;
  return `${s}${Math.round(a)}`;
}

const FR_MONTHS = ['JAN', 'FÉV', 'MAR', 'AVR', 'MAI', 'JUIN', 'JUIL', 'AOÛT', 'SEP', 'OCT', 'NOV', 'DÉC'];

/** `2026-12` → `DÉC 2026` (fr) / `DEC 2026` (en). */
export function monthLabel(key: string | null | undefined, locale = 'fr-FR'): string {
  if (!key) return '';
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return key;
  if (locale.startsWith('fr')) return `${FR_MONTHS[m - 1]} ${y}`;
  const short = new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'short' })
    .replace('.', '').toUpperCase();
  return `${locale.startsWith('en') ? short.slice(0, 3) : short} ${y}`;
}

/** `2026-12` → `Déc 2026` — sous-libellés des cartes KPI. */
export function monthLabelTitle(key: string | null | undefined, locale = 'fr-FR'): string {
  const l = monthLabel(key, locale);
  return l ? l.charAt(0) + l.slice(1).toLowerCase() : '';
}

/** `{y, m}` (m = 1..12) → `AAAA-MM`. */
export function ymKey(y: number, m: number): string {
  return `${y}-${String(m).padStart(2, '0')}`;
}
