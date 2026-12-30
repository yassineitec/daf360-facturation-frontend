import type { AccountingExportKind, KpiDefinition, KpiRate, RecouvrementKpiDto } from './kpi.model';
import { isIsoDate, isoOfDate } from '../recouvrement-plans/payment-plan.logic';
import { daysBetween } from '../recouvrement-mcr/mcr.logic';
import { formatNativeAmount, formatPercent } from '../recouvrement-format';
import { formatDate } from '../payments-display';
import { periodLabel, provisionRunStatusView } from '../recouvrement-provisions/provision.logic';

/**
 * Règles pures de la vue Indicateurs et exports du recouvrement (F.06 phase 2, WP2F.6) : périodes
 * (mêmes bornes que le serveur), mise en forme des taux (`null` = pas de base), paramètres et noms
 * des exports comptables, sections visibles selon les permissions.
 */

/** Indicateurs (et carte MCR). */
export const KPI_PERMISSION = 'FACT_VIEW_RECOUVREMENT_KPI';
/** Exports Excel pour le cabinet comptable. */
export const EXPORT_PERMISSION = 'FACT_EXPORT_ACCOUNTING';
/** Garde de la route : l'une suffit — chaque section revérifie la sienne. */
export const KPI_SCREEN_PERMISSIONS = [KPI_PERMISSION, EXPORT_PERMISSION];

/** Période du taux de perte : 36 mois au plus (`RecouvrementKpiService.MAX_PERIOD_MONTHS`). */
export const KPI_MAX_MONTHS = 36;
/** Encaissements / pertes : 731 jours au plus (`AccountingExportService.MAX_DAYS`). */
export const EXPORT_MAX_DAYS = 731;
/** Provisions : 36 périodes au plus (`AccountingExportService.MAX_PERIODS`). */
export const EXPORT_MAX_PERIODS = 36;

export type HasPermission = (code: string) => boolean;

/** Sections de la vue : indicateurs (avec la carte MCR) et panneau d'exports. */
export function kpiSections(has: HasPermission): { kpi: boolean; exports: boolean } {
  return { kpi: has(KPI_PERMISSION), exports: has(EXPORT_PERMISSION) };
}

// ── Périodes ─────────────────────────────────────────────────────────────────

const ymd = (iso: string) => iso.split('-').map(Number);

/** Mois COMPLETS entre deux dates (sémantique `ChronoUnit.MONTHS.between`). */
export function completeMonthsBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = ymd(fromIso);
  const [ty, tm, td] = ymd(toIso);
  let months = (ty - fy) * 12 + (tm - fm);
  if (months > 0 && td < fd) months--;
  if (months < 0 && td > fd) months++;
  return months;
}

function nextDay(iso: string): string {
  const [y, m, d] = ymd(iso);
  return isoOfDate(new Date(y, m - 1, d + 1));
}

/** 12 mois glissants : du 1er du mois, 11 mois avant, à aujourd'hui (défaut du serveur). */
export function defaultKpiPeriod(today: Date): { from: string; to: string } {
  return { from: isoOfDate(new Date(today.getFullYear(), today.getMonth() - 11, 1)), to: isoOfDate(today) };
}

/** Clé i18n de l'erreur de période du taux de perte, `null` si elle peut partir. */
export function kpiPeriodError(from: string | null | undefined, to: string | null | undefined): string | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return 'RECOUVREMENT.KPI.ERRORS.DATE_INVALID';
  if (from! > to!) return 'RECOUVREMENT.KPI.ERRORS.RANGE_ORDER';
  if (completeMonthsBetween(from!, nextDay(to!)) > KPI_MAX_MONTHS) return 'RECOUVREMENT.KPI.ERRORS.RANGE_MAX';
  return null;
}

/** Mois en cours, du 1er à aujourd'hui (défaut des exports côté serveur). */
export function currentMonthRange(today: Date): { from: string; to: string } {
  return { from: isoOfDate(new Date(today.getFullYear(), today.getMonth(), 1)), to: isoOfDate(today) };
}

/** Le mois précédent entier — la période habituelle d'un envoi au cabinet comptable. */
export function previousMonthRange(today: Date): { from: string; to: string } {
  return {
    from: isoOfDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
    to:   isoOfDate(new Date(today.getFullYear(), today.getMonth(), 0)),
  };
}

const period = (iso: string) => iso.slice(0, 7);

/** Clé i18n de l'erreur de période d'un export, `null` s'il peut partir (bornes du serveur). */
export function exportRangeError(kind: AccountingExportKind, from: string | null | undefined,
                                 to: string | null | undefined): string | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return 'RECOUVREMENT.KPI.ERRORS.DATE_INVALID';
  if (from! > to!) return 'RECOUVREMENT.KPI.ERRORS.RANGE_ORDER';
  if (kind === 'provisions') {
    const [fy, fm] = ymd(from!);
    const [ty, tm] = ymd(to!);
    return (ty - fy) * 12 + (tm - fm) >= EXPORT_MAX_PERIODS ? 'RECOUVREMENT.KPI.ERRORS.EXPORT_MAX_PERIODS' : null;
  }
  return daysBetween(from!, to!) > EXPORT_MAX_DAYS ? 'RECOUVREMENT.KPI.ERRORS.EXPORT_MAX_DAYS' : null;
}

// ── Exports ──────────────────────────────────────────────────────────────────

const EXPORT_PATH: Record<AccountingExportKind, string> = {
  receipts: 'receipts.xlsx', writeOffs: 'write-offs.xlsx', provisions: 'provisions.xlsx',
};

/** Chemin sous `/api/fact/recouvrement/exports/`. */
export function exportPath(kind: AccountingExportKind): string {
  return EXPORT_PATH[kind];
}

export interface ExportRequest {
  paysId:   number | null;
  from:     string;
  to:       string;
  /** Encaissements seulement : SWIFT_INTL, DOMESTIC_WIRE, CHEQUE, OTHER ; vide = tous. */
  channel?: string | null;
  lang:     'fr' | 'en';
}

/**
 * Paramètres d'URL d'un export : entité, période (jours ; mois `AAAA-MM` pour les provisions — celles
 * des mois de la période), canal pour les encaissements, langue des en-têtes.
 */
export function exportParams(kind: AccountingExportKind, r: ExportRequest): Record<string, string> {
  const out: Record<string, string> = { lang: r.lang };
  if (r.paysId != null && r.paysId > 0) out['paysId'] = String(r.paysId);
  if (kind === 'provisions') {
    out['from'] = period(r.from);
    out['to'] = period(r.to);
  } else {
    out['from'] = r.from;
    out['to'] = r.to;
  }
  if (kind === 'receipts' && r.channel?.trim()) out['channel'] = r.channel.trim();
  return out;
}

const FILE_PREFIX: Record<AccountingExportKind, [string, string]> = {
  receipts:   ['Encaissements', 'Receipts'],
  writeOffs:  ['Pertes', 'WriteOffs'],
  provisions: ['Provisions', 'Provisions'],
};

/** « Encaissements_TN_2026-12-01_2026-12-30.xlsx », « Provisions_TN_2026-11.xlsx » (langue de l'export). */
export function exportFileName(kind: AccountingExportKind, lang: 'fr' | 'en', iso: string | null | undefined,
                               from: string, to: string): string {
  const prefix = FILE_PREFIX[kind][lang === 'en' ? 1 : 0];
  const span = kind === 'provisions'
    ? (period(from) === period(to) ? period(from) : `${period(from)}_${period(to)}`)
    : `${from}_${to}`;
  return [prefix, (iso ?? '').trim().toUpperCase() || null, span].filter(Boolean).join('_') + '.xlsx';
}

// ── Mise en forme ────────────────────────────────────────────────────────────

/** Un taux en pourcent, `—` quand le serveur n'a pas de base (dénominateur nul → `null`). */
export function kpiRateText(rate: number | null | undefined, lang: string | null | undefined): string {
  return formatPercent(rate, lang);
}

/** La raison d'un taux absent, pour l'infobulle. */
export function kpiRateHintKey(rate: number | null | undefined): string | null {
  return rate == null ? 'RECOUVREMENT.KPI.NO_BASE' : null;
}

/** Libellé et définition d'un indicateur dans la langue de l'écran (fournis par le serveur). */
export function kpiDefinition(defs: readonly KpiDefinition[] | null | undefined, code: string,
                              lang: string | null | undefined): { label: string; definition: string } | null {
  const d = (defs ?? []).find(x => x.code === code);
  if (!d) return null;
  const en = (lang ?? '').toLowerCase().startsWith('en');
  return { label: (en ? d.labelEn : d.labelFr) || d.code, definition: (en ? d.definitionEn : d.definitionFr) || '' };
}

export interface KpiRateFigures { byAmount: string; byCount: string; amount: string; count: number; noBase: boolean; }

export interface KpiFigures {
  open:        { amount: string; count: number };
  dispute:     KpiRateFigures;
  contentious: KpiRateFigures;
  writeOff:    { rate: string; amount: string; invoiced: string; count: number; partialCount: number;
                 invoicedCount: number; period: string; noBase: boolean };
  provision:   null | {
    total: string; base: string; coverage: string; period: string; status: { key: string; chip: string; icon: string };
    reviewedBy: string | null; reviewedAt: string | null; pendingValidation: boolean; approximate: boolean; lines: number;
  };
}

/**
 * Les chiffres d'une réponse, mis en forme dans sa devise (« ≈ » devant chaque montant quand un taux
 * est approché). Un bloc absent se lit comme zéro — jamais d'erreur d'affichage.
 */
export function kpiFigures(k: RecouvrementKpiDto, lang: string | null | undefined): KpiFigures {
  const approx = k.fxApproximate ? '≈ ' : '';
  const money = (v: number | null | undefined) => (v == null ? '—' : approx + formatNativeAmount(v, k.currency, lang));
  const rate = (r: KpiRate | null): KpiRateFigures => ({
    byAmount: kpiRateText(r?.rateByAmount, lang),
    byCount:  kpiRateText(r?.rateByCount, lang),
    amount:   money(r?.amount ?? 0),
    count:    r?.count ?? 0,
    noBase:   r?.rateByAmount == null,
  });
  const w = k.writeOff;
  const p = k.provision;
  return {
    open: { amount: money(k.open?.amount ?? 0), count: k.open?.count ?? 0 },
    dispute: rate(k.dispute),
    contentious: rate(k.contentious),
    writeOff: {
      rate: kpiRateText(w?.rate, lang),
      amount: money(w?.amountWrittenOff ?? 0),
      invoiced: money(w?.amountInvoiced ?? 0),
      count: w?.count ?? 0,
      partialCount: w?.partialCount ?? 0,
      invoicedCount: w?.invoicedCount ?? 0,
      period: w?.from && w?.to ? `${formatDate(w.from, lang)} – ${formatDate(w.to, lang)}` : '',
      noBase: w?.rate == null,
    },
    provision: p ? {
      total: money(p.total ?? 0),
      base: money(p.base ?? 0),
      coverage: kpiRateText(p.coverageRate, lang),
      period: periodLabel(p.period, lang),
      status: provisionRunStatusView(p.status),
      reviewedBy: p.reviewedByName?.trim() || (p.reviewedBy != null ? `#${p.reviewedBy}` : null),
      reviewedAt: p.reviewedAt ? formatDate(p.reviewedAt, lang) : null,
      pendingValidation: !!p.pendingAccountantValidation,
      approximate: !!p.approximate,
      lines: p.lineCount ?? 0,
    } : null,
  };
}
