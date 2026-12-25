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

export interface NiceScale {
  min: number;
  max: number;
  step: number;
  /** De `min` à `max` inclus, par pas de `step` (contient 0). */
  ticks: number[];
}

/**
 * Échelle « ronde » d'un axe : ~4 intervalles de 1, 2, 2.5 ou 5 × 10ⁿ.
 * `niceScale(1_780_000)` → `0, 500k, 1M, 1.5M, 2M`. Un `min` négatif étend l'axe sous 0.
 */
export function niceScale(max: number, min = 0): NiceScale {
  const hi = Math.max(0, Number.isFinite(max) ? max : 0);
  const lo = Math.min(0, Number.isFinite(min) ? min : 0);
  const range = hi - lo;
  if (range <= 0) return { min: 0, max: 1, step: 1, ticks: [0, 1] };
  const raw = range / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const nice = [1, 2, 2.5, 5, 10].find(c => c >= norm - 1e-9) ?? 10;
  const step = nice * mag;
  const sMin = Math.floor(lo / step + 1e-9) * step;
  const sMax = Math.ceil(hi / step - 1e-9) * step;
  const n = Math.round((sMax - sMin) / step);
  const ticks = Array.from({ length: n + 1 }, (_, i) => Number((sMin + i * step).toFixed(10)) || 0);
  return { min: ticks[0], max: ticks[ticks.length - 1], step, ticks };
}

const round1 = (x: number) => Number(x.toFixed(1));

/** Longueur de l'arc d'un anneau de rayon `r` pour `pct` % (borné 0–100). */
export function arcLength(pct: number, r: number): number {
  const p = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
  return round1((2 * Math.PI * r * p) / 100);
}

/** `stroke-dasharray` d'un segment d'anneau : `"arc circonférence"` (`donutArc(50, 46)` → `144.5 289`). */
export function donutArc(pct: number, r: number): string {
  return `${arcLength(pct, r)} ${round1(2 * Math.PI * r)}`;
}
