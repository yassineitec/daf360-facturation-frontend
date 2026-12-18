import { BadgeVariant } from '@khalilrebhiitec/daf360';
import { MissionDto, MissionScope } from './mission-approval.service';
import { currencyFractionDigits } from '../../../shared/currency-decimals.util';

/**
 * The one shape both views of `/finance/cost/missions` render, mirroring `ApprovalItem` on
 * the cost-approval queue next door: the card grid, the table and the filters all read
 * this, so they cannot drift apart the way two near-identical template blocks do.
 */
export interface MissionApprovalMetric {
  label: string;
  value: string;
}

export interface MissionApprovalItem {
  id: number;
  /** Traveller — the card title and the table's identity column. */
  employee: string;
  /** Subject of the mission — the second identity line. */
  title: string;
  paysName: string;
  destination: string;
  scope: MissionScope;
  periodLabel: string;
  /** Who submitted the expenses — the person finance asks when the sheet is odd. */
  submittedBy: string;
  /** Total in its own currency (see {@link formatMoney}). */
  amountLabel: string;
  /** Sortable figure behind {@link amountLabel}. */
  amount: number;
  currency: string;
  metrics: MissionApprovalMetric[];
  mission: MissionDto;
}

export const MISSION_SCOPE_VARIANT: Record<MissionScope, BadgeVariant> = {
  NATIONAL:      'info',
  INTERNATIONAL: 'secondary',
};

export function missionScopeKey(scope: MissionScope): string {
  return `FACTURATION.MISSIONS.SCOPE_${scope}`;
}

/** Translation key of an expense line category — fallback when the line carries no label (older rh-service). */
export function expenseCategoryKey(category: string): string {
  return `FACTURATION.MISSIONS.CAT_${category}`;
}

/**
 * The BCP-47 tag for the active UI language — the same en-GB / fr-FR mapping the rest of
 * the finance app uses.
 */
export function localeOf(lang: string | null | undefined): string {
  return lang === 'en' ? 'en-GB' : 'fr-FR';
}

/**
 * An amount in ITS OWN currency, never through `DisplayCurrencyPipe`: the finance
 * currency switcher converts affaire amounts, and converting the figure being approved
 * would validate a number that is neither what was declared nor what the employee receives.
 */
export function formatMoney(value: number | null | undefined, currency: string | null | undefined,
                            locale = 'fr-FR'): string {
  if (value === null || value === undefined) return '—';
  const digits = currencyFractionDigits(currency);
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(value);
  return currency ? `${formatted} ${currency}` : formatted;
}

export function missionAmountLabel(mission: MissionDto, locale = 'fr-FR'): string {
  return formatMoney(mission.expenseTotal, mission.expenseCurrency, locale);
}

export function missionDestination(mission: MissionDto): string {
  if (mission.destinationLabel) return mission.destinationLabel;
  return mission.countryLabel ? `${mission.city}, ${mission.countryLabel}` : mission.city;
}

export function missionDate(iso: string | null, locale = 'fr-FR'): string {
  if (!iso) return '—';
  // A LocalDate ("2026-12-16") parsed with new Date() is UTC midnight and shifts a day back in
  // negative-offset zones: build the local date from its parts instead.
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const date = y && m && d ? new Date(y, m - 1, d) : new Date(iso);
  return isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Label of an expense line's type: the label sent by the HR API (configurable types, V156),
 * else this app's translation of the code, else the code itself — then « · sub-expense » (V157).
 */
export function expenseCategoryLabel(
  line: {
    category: string; categoryLabelFr?: string | null; categoryLabelEn?: string | null;
    subcategoryLabelFr?: string | null; subcategoryLabelEn?: string | null;
  },
  lang: string | null | undefined,
  instant: (key: string) => string,
): string {
  const en = !!lang?.startsWith('en');
  const own = en ? (line.categoryLabelEn || line.categoryLabelFr) : (line.categoryLabelFr || line.categoryLabelEn);
  const key = expenseCategoryKey(line.category);
  const t = own ? null : instant(key);
  const type = own || (t && t !== key ? t : line.category);
  const sub = en ? (line.subcategoryLabelEn || line.subcategoryLabelFr) : (line.subcategoryLabelFr || line.subcategoryLabelEn);
  return sub ? `${type} · ${sub}` : type;
}
