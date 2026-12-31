import type { McrGranularity, McrSnapshotDto } from './mcr.model';
import { isIsoDate, isoOfDate } from '../recouvrement-plans/payment-plan.logic';
import { formatDate } from '../payments-display';

/**
 * Règles pures du Missing Cash Ratio (F.06 phase 2, WP2F.1) — écarts, badge de dérive, période et
 * série de la tendance — séparées du composant pour être testées sans DOM.
 *
 * Le ratio affiché est celui du classeur P&L (Template, lignes 69-75) : missing cash ÷ GR1 moyen ; un
 * MCR qui MONTE est une mauvaise nouvelle (plus de trésorerie immobilisée), d'où le rouge à la hausse.
 * Le serveur reste juge du dépassement (`aboveThreshold`) ; l'écran ne fait que le montrer.
 */

/** Lecture du MCR (carte du tableau de bord, vue Indicateurs). */
export const MCR_READ_PERMISSION = 'FACT_VIEW_RECOUVREMENT_KPI';
/** « Calculer maintenant » / « Recalculer » (`POST /mcr/run`) et paramètres MCR. */
export const MCR_RUN_PERMISSION = 'FACT_MANAGE_RECOUVREMENT_SETTINGS';

/**
 * Gestes de la carte selon les permissions (le serveur revérifie) : « Calculer maintenant » sans
 * instantané, « Recalculer aujourd'hui » avec — FACT_MANAGE_RECOUVREMENT_SETTINGS dans les deux cas ;
 * sans elle et sans instantané, une note dit que la valeur arrivera au prochain calcul quotidien.
 */
export function mcrCardActions(has: (code: string) => boolean, hasSnapshot: boolean):
  { computeNow: boolean; recompute: boolean; waitHint: boolean } {
  const canRun = has(MCR_RUN_PERMISSION);
  return { computeNow: canRun && !hasSnapshot, recompute: canRun && hasSnapshot, waitHint: !canRun && !hasSnapshot };
}

/** Tendance par défaut : 90 jours jusqu'à aujourd'hui (défaut du serveur). */
export const MCR_TREND_DEFAULT_DAYS = 90;
/** Garde-fou du serveur (`McrController.MAX_TREND_DAYS`). */
export const MCR_TREND_MAX_DAYS = 800;
/** Au plus 8 dates sous l'axe : les autres barres gardent la leur dans l'infobulle. */
export const MCR_AXIS_LABELS = 8;

type Translate = (key: string, params?: Record<string, unknown>) => string;

function locale(lang: string | null | undefined): string {
  return (lang ?? '').toLowerCase().startsWith('en') ? 'en-GB' : 'fr-FR';
}

// ── Mise en forme ────────────────────────────────────────────────────────────

/** « 2,35 » / « 2.35 » (2 décimales) ; `—` sans ratio. */
export function formatRatio(v: number | null | undefined, lang: string | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return new Intl.NumberFormat(locale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
}

/** Graduation de l'axe : une décimale au plus (« 1 », « 2,5 »). */
export function formatRatioTick(v: number, lang: string | null | undefined): string {
  return new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 1 }).format(v);
}

/** Écart signé : « +0,25 », « −0,10 » (signe moins typographique), « 0,00 » ; `—` sans écart. */
export function formatRatioDelta(v: number | null | undefined, lang: string | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const rounded = Math.round(v * 100) / 100;
  if (rounded === 0) return formatRatio(0, lang);
  const abs = formatRatio(Math.abs(rounded), lang);
  return rounded > 0 ? `+${abs}` : `\u2212${abs}`;
}

// ── Écarts ───────────────────────────────────────────────────────────────────

export type McrDeltaDirection = 'up' | 'down' | 'flat';

export interface McrDelta {
  /** Ratio courant − ratio antérieur ; null quand il n'y a rien de comparable. */
  value:     number | null;
  direction: McrDeltaDirection | null;
  /** L'instantané comparé ; null s'il n'existe pas ou si c'est le courant lui-même. */
  previous:  McrSnapshotDto | null;
}

/**
 * Écart du ratio courant avec un instantané antérieur (une semaine, un mois avant). Le serveur renvoie
 * le plus proche instantané À la date ou avant : sans calcul depuis, ce peut être le courant lui-même —
 * ce n'est alors pas une comparaison (`previous` null). « Stable » quand l'écart arrondi à 2 décimales
 * est nul.
 */
export function mcrDelta(current: McrSnapshotDto | null | undefined,
                         previous: McrSnapshotDto | null | undefined): McrDelta {
  if (!current || !previous || !(previous.snapshotDate < current.snapshotDate)) {
    return { value: null, direction: null, previous: null };
  }
  if (current.ratio == null || previous.ratio == null) return { value: null, direction: null, previous };
  const value = Math.round((current.ratio - previous.ratio) * 1e6) / 1e6;
  const rounded = Math.round(value * 100) / 100;
  return { value, direction: rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat', previous };
}

/** Une hausse du MCR est défavorable (rouge), une baisse favorable (vert). */
export function deltaToneClass(direction: McrDeltaDirection | null | undefined): string {
  return direction === 'up' ? 'text-danger' : direction === 'down' ? 'text-success' : 'text-on-surface-variant';
}

export function deltaIcon(direction: McrDeltaDirection | null | undefined): string {
  return direction === 'up' ? 'trending_up' : direction === 'down' ? 'trending_down' : direction === 'flat' ? 'trending_flat' : '';
}

// ── Dérive ───────────────────────────────────────────────────────────────────

/**
 * État d'alerte de l'instantané, dans l'ordre du serveur :
 * - `above`  : au-dessus de son seuil (jugé par le serveur, `aboveThreshold`) ;
 * - `off`    : pas de seuil au moment du calcul (alerte désactivée) ;
 * - `no-gr1` : GR1 moyen nul (aucun mois clôturé) — le ratio vaut 0 par convention, jamais d'alerte ;
 * - `below`  : sous le seuil ;
 * - `none`   : pas d'instantané.
 */
export type McrDriftState = 'above' | 'below' | 'off' | 'no-gr1' | 'none';

export function mcrDriftState(s: McrSnapshotDto | null | undefined): McrDriftState {
  if (!s) return 'none';
  if (s.aboveThreshold) return 'above';
  if (s.driftThreshold == null) return 'off';
  if (!s.avgGr1) return 'no-gr1';
  return 'below';
}

export interface McrChipView { key: string; chip: string; icon: string; }

export function mcrDriftBadge(state: McrDriftState): McrChipView | null {
  switch (state) {
    case 'above':  return { key: 'RECOUVREMENT.MCR.DRIFT.ABOVE',  chip: 'bg-danger/10 text-danger',   icon: 'warning' };
    case 'below':  return { key: 'RECOUVREMENT.MCR.DRIFT.BELOW',  chip: 'bg-success/10 text-success', icon: 'check_circle' };
    case 'off':    return { key: 'RECOUVREMENT.MCR.DRIFT.OFF',    chip: 'bg-surface-container text-on-surface-variant', icon: 'notifications_off' };
    case 'no-gr1': return { key: 'RECOUVREMENT.MCR.DRIFT.NO_GR1', chip: 'bg-surface-container text-on-surface-variant', icon: 'info' };
    default:       return null;
  }
}

/** Le seuil des paramètres a changé depuis le calcul de l'instantané (le badge suivra au prochain calcul). */
export function thresholdChanged(s: McrSnapshotDto | null | undefined, settingsThreshold: number | null | undefined): boolean {
  if (!s) return false;
  const a = s.driftThreshold ?? null;
  const b = settingsThreshold ?? null;
  if (a == null || b == null) return a !== b;
  return Math.abs(a - b) > 1e-9;
}

/**
 * Une barre de la tendance dépasse la ligne de seuil ACTUELLE (comparaison visuelle avec la ligne
 * tracée) : seuil défini, GR1 moyen non nul, ratio strictement supérieur — la règle du serveur.
 */
export function isAboveLine(s: Pick<McrSnapshotDto, 'ratio' | 'avgGr1'>, threshold: number | null | undefined): boolean {
  return threshold != null && !!s.avgGr1 && s.ratio != null && s.ratio > threshold;
}

// ── Période de la tendance ───────────────────────────────────────────────────

export interface McrDateRange { from: string; to: string; }

/** Jours civils entre deux dates `AAAA-MM-JJ` (UTC : pas de piège d'heure d'été). */
export function daysBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

function shiftDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return isoOfDate(new Date(y, m - 1, d + days));
}

/** 90 jours jusqu'à aujourd'hui (jour local). */
export function defaultTrendRange(today: Date): McrDateRange {
  const to = isoOfDate(today);
  return { from: shiftDays(to, -MCR_TREND_DEFAULT_DAYS), to };
}

/** Clé i18n de l'erreur de période, `null` si elle peut partir (mêmes bornes que le serveur). */
export function trendRangeError(from: string | null | undefined, to: string | null | undefined): string | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return 'RECOUVREMENT.MCR.ERRORS.DATE_INVALID';
  if (from! > to!) return 'RECOUVREMENT.MCR.ERRORS.RANGE_ORDER';
  if (daysBetween(from!, to!) > MCR_TREND_MAX_DAYS) return 'RECOUVREMENT.MCR.ERRORS.RANGE_MAX';
  return null;
}

/**
 * La période étendue pour montrer `date` (jour d'une alerte MCR ouverte depuis une notification) avec
 * une semaine de contexte avant ; jamais plus de 800 jours (le début est alors avancé).
 */
export function trendRangeIncluding(range: McrDateRange, date: string | null | undefined): McrDateRange {
  if (!isIsoDate(date)) return range;
  let { from, to } = range;
  if (date! > to) to = date!;
  if (date! < from) from = shiftDays(date!, -7);
  if (daysBetween(from, to) > MCR_TREND_MAX_DAYS) from = shiftDays(to, -MCR_TREND_MAX_DAYS);
  return { from, to };
}

// ── Série du graphique ───────────────────────────────────────────────────────

/** Semaine ISO 8601 d'une date `AAAA-MM-JJ`. */
export function isoWeek(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

function shortDate(iso: string, lang: string | null | undefined): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(lang), { day: '2-digit', month: '2-digit' }).format(new Date(y, m - 1, d));
}

/** Une barre de `daf-bar-chart` (forme `BarChartBar`), une par instantané. */
export interface McrTrendBar {
  id:           string;
  label:        string;
  value:        number;
  valueLabel:   string;
  tooltipLines: string[];
  highlight:    boolean;
}

/**
 * Instantanés → barres, du plus ancien au plus récent. Valeur = ratio (borné à 0 pour le dessin, la
 * vraie valeur reste dans l'infobulle) ; une barre au-dessus de la ligne de seuil est mise en avant ;
 * au plus {@link MCR_AXIS_LABELS} dates sous l'axe, la plus récente toujours écrite.
 */
export function mcrTrendBars(points: readonly McrSnapshotDto[], threshold: number | null | undefined,
                             granularity: McrGranularity, lang: string | null | undefined, t: Translate): McrTrendBar[] {
  const sorted = points.filter(p => isIsoDate(p?.snapshotDate))
    .slice().sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate));
  const n = sorted.length;
  const step = Math.max(1, Math.ceil(n / MCR_AXIS_LABELS));
  return sorted.map((p, i) => {
    const above = isAboveLine(p, threshold);
    const full = formatDate(p.snapshotDate, lang);
    const lines = [
      granularity === 'WEEKLY' ? t('RECOUVREMENT.MCR.TREND.WEEK_OF', { week: isoWeek(p.snapshotDate), date: full }) : full,
      t('RECOUVREMENT.MCR.TREND.RATIO', { value: formatRatio(p.ratio, lang) }),
    ];
    if (above) lines.push(t('RECOUVREMENT.MCR.DRIFT.ABOVE'));
    if (p.approximate) lines.push(t('RECOUVREMENT.MCR.APPROXIMATE_SHORT'));
    return {
      id: p.snapshotDate,
      label: (n - 1 - i) % step === 0 ? shortDate(p.snapshotDate, lang) : '',
      value: Math.max(0, p.ratio ?? 0),
      valueLabel: formatRatio(p.ratio, lang),
      tooltipLines: lines,
      highlight: above,
    };
  });
}

/**
 * Couleur du graphique : avec au moins une barre au-dessus du seuil, `danger` (les barres en avant en
 * rouge, les autres au repos en gris) ; sinon la teinte du recouvrement pour toutes — `daf-bar-chart`
 * peint TOUTES les barres de sa variante quand aucune n'est mise en avant.
 */
export function mcrChartVariant(bars: readonly Pick<McrTrendBar, 'highlight'>[]): 'danger' | 'teal' {
  return bars.some(b => b.highlight) ? 'danger' : 'teal';
}

// ── Entité et lien profond ───────────────────────────────────────────────────

function parseIds(list: string | null | undefined): number[] {
  return (list ?? '').split(',').map(Number).filter(id => Number.isInteger(id) && id > 0);
}

/**
 * Entités proposées par le sélecteur de la carte (utilisateur multi-entités) : un seul drapeau coché →
 * aucune (la carte suit ce pays) ; plusieurs → les entités ARX cochées ; aucun (« Tous les pays ») →
 * les entités ARX du périmètre de la barre ; périmètre inconnu → toutes les entités ARX (le serveur
 * refuse ce qui est hors périmètre, 403).
 */
export function mcrEntityIds(arxIds: readonly number[], flags: string | null | undefined,
                             headerIds: readonly number[] | null | undefined): number[] {
  const checked = parseIds(flags);
  if (checked.length === 1) return [];
  const scope = checked.length > 1 ? checked : (headerIds ?? []);
  if (!scope.length) return [...arxIds];
  const set = new Set(scope);
  return arxIds.filter(id => set.has(id));
}

/** `?mcr=AAAA-MM-JJ&mcrPaysId=…` (lien d'une alerte MCR_DRIFT) → la date et l'entité à montrer. */
export function mcrFocusFromParams(date: string | null | undefined, paysId: string | null | undefined):
  { date: string | null; paysId: number | null } | null {
  const d = isIsoDate(date) ? date! : null;
  const n = Number(paysId);
  const p = Number.isInteger(n) && n > 0 ? n : null;
  return d || p ? { date: d, paysId: p } : null;
}
