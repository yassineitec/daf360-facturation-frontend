import {
  Component, DestroyRef, Injector, OnInit, TemplateRef, afterNextRender, computed, effect, inject, input, signal,
  untracked, viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AccordionCardComponent, BadgeOptions, BarChartComponent, ButtonComponent, DafCellDirective, DataTableComponent,
  DrawerComponent, FormFieldComponent, FormFieldOptions, MetricCardComponent, ModalService, PageComponent, PageHeaderComponent,
  ProgressBarComponent, RadioGroupComponent, RadioOption, SearchToolbarComponent, SectionCardComponent,
  SelectComponent, SelectOption, SkeletonComponent, StatusBadgeComponent, TableColumn, TableConfig, TableRow, TabsComponent, tabParam,
  ToggleComponent,
} from '@khalilrebhiitec/daf360';
import type {
  AccordionCardOptions, BarChartBar, BarChartOptions, BreadcrumbItem, ButtonOptions, DrawerConfig, FilterField, FilterResult,
  MetricCardOptions, MetricDelta, ModalButton, PageHeaderBadge, ProgressBarOptions, SearchToolbarFilterConfig, TabItem, ToggleOptions,
} from '@khalilrebhiitec/daf360';

import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyRateService, FxAt, stockAt } from '../../../core/currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { sumInCurrency } from '../../../shared/display-sum';
import { tableTools } from '../../../shared/table-tools';
import { UserStore } from '../../../core/user.store';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { ClientService } from '../../clients/client.service';
import { AffaireService } from '../../affaires/affaire.service';
import { PaysRefDto, paysLabel } from '../../affaires/affaire.model';
import { PlReportService } from '../pl-report.service';
import { PlPeriodService } from '../pl-period.service';
import { BudgetReferenceService } from '../budget-reference.service';
import { ExportBudgetStatusComponent, isBudgetMissing } from '../export-budget-status.component';
import { VarianceCommentaryService } from '../variance-commentary.service';
import { PlTemplateStatementComponent } from '../pl-template-statement/pl-template-statement.component';
import { ClosePeriodModel, PlClosePeriodFormComponent } from '../pl-close-period-form.component';
import { TableActionComponent } from '../../../shared/table-action.component';
import { plErrorMessage } from '../pl-error';
import { ToastService } from '../../../core/toast.service';
import {
  BudgetReferenceDto, PlActivityKind, PlCloseBlockingLine, PlModifiedRowDto, PlPeriodDto, PlReportActivityEntry, PlReportDto, PlReportLineDto, PlReportStatus, PlTemplateRowDto,
  ReopenMethod, TemplateGridDto, TemplateOverrideChange, VarianceCommentaryDto,
  VarianceSectionType, WorkbookVersion,
} from '../pl-reporting.model';

/** `daf-badge` variant per `PlReport.status` — same mapping as `reporting-list.component.ts`
 *  (duplicated locally rather than imported: that file is owned by a parallel Task 3.1/3.3
 *  effort and is explicitly off-limits for this task). */
const REPORT_STATUS_VARIANT: Record<PlReportStatus, NonNullable<BadgeOptions['variant']>> = {
  DRAFT:                'neutral',
  SUBMITTED:            'info',
  CD_ENDORSED:          'primary',
  GROUP_ACCEPTED:       'success',
  AMENDMENT_REQUESTED:  'warning',
  SUPERSEDED:           'neutral',
};

/** Fixed display order for the 4 cross-cutting narrative sections. */
const SECTION_ORDER: VarianceSectionType[] = ['REVENUE', 'COST', 'EBITDA', 'OTHER_NOTABLE'];

/** Icon of each cross-cutting section's accordion card. */
const SECTION_ICON: Record<VarianceSectionType, string> = {
  REVENUE:       'payments',
  COST:          'trending_down',
  EBITDA:        'account_balance_wallet',
  OTHER_NOTABLE: 'star',
};

/** How much of the narrative the closed accordion card shows as its sub-line. */
const SECTION_PREVIEW_LENGTH = 90;

// ── Client-side table filters — same helpers as the affaire detail's TS/factures/paiements
//    toolbars (each list is loaded whole, so filtering never needs a backend call). ──────────

/** Borne de montant saisie en texte ('1 500,50' accepté) → nombre, ou null si vide/invalide. */
function parseAmount(raw: string): number | null {
  const s = raw.replace(/\s/g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Montant dans [min, max] ; une borne nulle est ignorée, un montant absent est exclu dès
 *  qu'une borne est posée. */
function inAmountRange(amount: number | null | undefined, min: number | null, max: number | null): boolean {
  if (min == null && max == null) return true;
  if (amount == null) return false;
  return (min == null || amount >= min) && (max == null || amount <= max);
}

/** Valeur(s) d'un filtre multi-sélection (tableau, valeur seule ou vide) → liste de chaînes. */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(x => String(x ?? '')).filter(Boolean);
  return v == null || v === '' ? [] : [String(v)];
}

function asText(result: FilterResult, key: string): string {
  const v = result[key];
  return typeof v === 'string' ? v : '';
}

/** Recap "Écart" filter values: favourable / unfavourable to the result, or no budget. */
type VarianceFilter = 'good' | 'bad' | 'no-budget' | 'cmp-good' | 'cmp-bad';

/** How a line's variance reads: good for the result, bad, or nothing to say. */
type RecapTone = 'good' | 'bad' | 'neutral';

/** Revenue-side catalogue lines (above budget = good); every other line is a cost. */
const REVENUE_CODES = new Set(['REVENUE', 'WIP', 'WIP_PREVIOUS_YEARS', 'INTERCOMPANY', 'INTERSEDE']);

interface LineCommentaryVm {
  line: PlReportLineDto;
  commentary: VarianceCommentaryDto | null;
}

type ReportTab = 'overview' | 'template' | 'recap' | 'commentaires';
type CommentaryTab = 'lines' | 'sections';

interface KpiTile {
  label: string;
  value: string;
  delta: MetricDelta | null;
  options: MetricCardOptions;
  /** Changée par une valeur personnalisée : « Valeur système : … » (infobulle du marqueur). */
  modified?: string | null;
}

/** One version of the month, in the « Versions » section of the drawer. */
interface VersionVm {
  id: number;
  version: number;
  current: boolean;
  statusLabel: string;
  statusVariant: NonNullable<BadgeOptions['variant']>;
  date: string;
  reason: string | null;
  ebitda: string | null;
  archived: boolean;
  canRestore: boolean;
  /** V176: soft delete of this version (accepted once: needs FACT_ACCEPT_PL_REPORT). */
  canDelete: boolean;
  /** The month's live version (the one the others were replaced by). */
  live: boolean;
}

/** One key/value row of the left details panel (`.dp-row`). `ok` paints it as a done state. */
interface DetailRow {
  label: string;
  value: string;
  ok?: boolean;
}

/** One button of the « Workflow » card. */
interface WorkflowActionVm {
  id: string;
  options: ButtonOptions;
  run: () => void;
}

/** The workflow transitions that ask for a confirmation first. */
type ConfirmedStep = 'SUBMIT' | 'ENDORSE' | 'ACCEPT';

// ── Vue générale : les sections de la feuille « Template » ──────────────────────────────────
//
// Une section = une cellule fusionnée de la colonne B du classeur (B4:B9, B11:B45, B47:B54,
// B56:B63, + « Cash-in » ligne 65). Un groupe = une cellule fusionnée de la colonne D (ou la
// colonne C « 3D party » pour Invoiced / WIP), ses lignes = les lignes Excel qu'elle couvre.
// Une ligne que le serveur ne renvoie pas (9, 49, 50, 62, 63 : jamais calculées) est ignorée.

/**
 * Les 7 chiffres clés — D15, D24, D29, D38, D40, D42, D65 du classeur : les graphiques de la Vue
 * générale, et les KPI du haut sauf les encaissements (`kpi: false`). `pct` : EBITDA % (HT), lu
 * sur la ligne 42 du serveur (EBITDA HT / CA brut 2 HT). `chart` : proposé dans le graphique
 * d'évolution mensuelle.
 * Tous se lisent « plus haut = mieux » : les coûts sont négatifs dans le classeur, une hausse
 * des coûts fait donc baisser la valeur (écart rouge).
 */
type SummaryKey = 'GR1' | 'GR2' | 'NET_REVENUE' | 'TOTAL_COSTS' | 'EBITDA' | 'EBITDA_PCT' | 'CASH_IN';

interface SummaryMetricDef {
  key: SummaryKey;
  row: number;
  labelKey: string;
  icon: string;
  tone: 'primary' | 'secondary' | 'teal';
  pct?: boolean;
  chart?: boolean;
  /** `false`: kept out of the KPI cards (still in the charts). */
  kpi?: boolean;
}

const SUMMARY_METRICS: SummaryMetricDef[] = [
  { key: 'GR1',         row: 15, labelKey: 'REPORTING.WATERFALL.GROSS_REVENUE_1',  icon: 'receipt_long',           tone: 'primary' },
  { key: 'GR2',         row: 24, labelKey: 'REPORTING.WATERFALL.GROSS_REVENUE_2',  icon: 'payments',               tone: 'primary',   chart: true },
  { key: 'NET_REVENUE', row: 29, labelKey: 'REPORTING.WATERFALL.NET_REVENUE',      icon: 'trending_up',            tone: 'secondary', chart: true },
  { key: 'TOTAL_COSTS', row: 38, labelKey: 'REPORTING.DETAIL.SUMMARY.TOTAL_COSTS', icon: 'trending_down',          tone: 'secondary', chart: true },
  { key: 'EBITDA',      row: 40, labelKey: 'REPORTING.TABLE.EBITDA',               icon: 'account_balance_wallet', tone: 'teal',      chart: true },
  { key: 'EBITDA_PCT',  row: 42, labelKey: 'REPORTING.WATERFALL.EBITDA_PCT',       icon: 'percent',                tone: 'teal',      pct: true },
  { key: 'CASH_IN',     row: 65, labelKey: 'REPORTING.DETAIL.SUMMARY.CASH_IN',     icon: 'point_of_sale',          tone: 'primary',   chart: true, kpi: false },
];

/** « Comparer avec » : aucune comparaison, la moyenne mensuelle de l'année, ou un mois `m1`…`m11`. */
type CompareId = 'none' | 'avg' | `m${number}`;


/** « Activité » timeline: all events, or one kind. */
type ActivityFilter = 'all' | PlActivityKind;

/** One row of the timeline, ready to print. `tone` paints its icon dot. */
interface ActivityItemVm {
  key: string;
  icon: string;
  tone: 'value' | 'status' | 'comment' | 'download';
  title: string;
  change: string | null;
  quote: string | null;
  author: string;
  when: string;
  /** « Rétablir » : remet la valeur d'avant ce changement (valeur personnalisée). */
  restore?: (() => void) | null;
  /** Its label: the earlier value, or the system value for a first custom value. */
  restoreLabel?: string;
  /** « v2 » chip: the month's version the event belongs to (all versions are listed). */
  version?: string | null;
  /** The event belongs to the version on screen. */
  currentVersion?: boolean;
}

const STATUS_ICON: Record<string, string> = {
  GENERATED:           'note_add',
  SUBMITTED:           'send',
  ENDORSED:            'verified',
  ACCEPTED:            'task_alt',
  AMENDMENT_REQUESTED: 'undo',
  REOPENED:            'lock_open',
  NEW_VERSION:         'library_add',
  RESTORED:            'restore',
  ARCHIVED:            'inventory_2',
  UNARCHIVED:          'unarchive',
  VERSION_DELETED:     'delete',
};

/** Cost buckets of the snapshotted `PlPeriodDto`, in the order the cost chart draws them. */
const COST_BUCKETS: { key: keyof PlPeriodDto; label: string }[] = [
  { key: 'costBillableSalaries',       label: 'REPORTING.DETAIL.OVERVIEW.COST.SALARIES' },
  { key: 'costSubconsultants',         label: 'REPORTING.DETAIL.OVERVIEW.COST.SUBCONSULTANTS' },
  { key: 'costOpex',                   label: 'REPORTING.DETAIL.OVERVIEW.COST.OPEX' },
  { key: 'costSoftwareSubscriptions',  label: 'REPORTING.DETAIL.OVERVIEW.COST.SOFTWARE' },
  { key: 'costIntercompany',           label: 'REPORTING.DETAIL.OVERVIEW.COST.INTERCOMPANY' },
  { key: 'costCommunicationMarketing', label: 'REPORTING.DETAIL.OVERVIEW.COST.MARKETING' },
];

/**
 * P&L report detail (F.08) — recap table + variance commentary editor + the 4 cross-cutting
 * narrative sections + the submit/endorse/accept/request-amendment/reopen action bar + Excel/PDF
 * export.
 *
 * Variance commentary save strategy: one "Enregistrer" button PER ROW (not a single page-level
 * batch button). Each row's narrative is independent, backend-wise (`PUT
 * /variance-commentaries/{id}`, one row at a time) and workflow-wise (a Finance Manager typically
 * finishes one line's commentary before moving to the next) — a per-row button gives immediate
 * feedback (saving/saved/error) scoped to that one row, instead of one page-wide "did it all
 * work?" state after a batch call the backend doesn't actually expose as a batch endpoint.
 *
 * Reopens `ngOnInit`'s usual "load once" shape with a reactive `effect()` on the `id` route
 * input instead: `OPTION_1_VERSIONED` reopen can hand back a *different* report id (the new
 * version), and this component then `router.navigate`s to it while staying mounted on the same
 * `:id` route — Angular reuses the component instance in that case and would never re-run
 * `ngOnInit`, so the reload has to react to the input signal itself.
 */
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';

/** Guide de la page — `target` = un `data-guide` du gabarit, `tab` = l'onglet à ouvrir. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.REPORT_DETAIL.${key}_TITLE`, textKey: `GUIDE.REPORT_DETAIL.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'summarize'),
  step('HEADER', 'label', 'report-header'),
  step('IDENTITY', 'badge', 'report-identity'),
  step('ACTIONS', 'send', 'report-actions'),
  step('AMEND', 'undo', 'report-actions'),
  step('EXPORTS', 'download', 'report-actions'),
  step('KPIS', 'insights', 'report-kpis'),
  step('TABS', 'tab', 'report-tabs'),
  step('OVERVIEW', 'dashboard', 'report-panel', 'overview'),
  step('RECAP', 'table_chart', 'report-panel', 'recap'),
  step('COMMENTS', 'rate_review', 'report-panel', 'commentaires'),
  step('END', 'help'),
];

@Component({
  selector: 'app-report-detail',
  imports: [
    TranslatePipe,
    PageComponent, PageHeaderComponent, SectionCardComponent, ButtonComponent, FormFieldComponent,
    DataTableComponent, DafCellDirective, RadioGroupComponent,
    MetricCardComponent, TabsComponent, ProgressBarComponent, BarChartComponent, AccordionCardComponent,
    SearchToolbarComponent, DrawerComponent, SelectComponent, SkeletonComponent, StatusBadgeComponent,
    ToggleComponent, PageGuideComponent, PlTemplateStatementComponent, NgTemplateOutlet,
    PlClosePeriodFormComponent, TableActionComponent, ExportBudgetStatusComponent,
  ],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  templateUrl: './report-detail.component.html',
  /*
   * Same split layout as the affaire and supplier detail pages (30 % sticky details panel +
   * 70 % KPIs/tabs). Component styles, not Tailwind classes, for the reason those two pages
   * give: a remote's styles.css only holds the classes Tailwind already saw, and these sizes
   * (9 px micro-labels, 12.5 px values) exist nowhere else. Class names and values are kept
   * identical to `supplier-detail.component.ts` so the three panels read the same.
   */
  styles: [`
    /* ── Les deux colonnes ─────────────────────────────────────────────────── */
    .detail-split {
      display:     flex;
      flex-wrap:   wrap;
      gap:         2rem;
      align-items: flex-start;
    }
    .detail-aside {
      flex:      0 1 30%;
      min-width: 320px;
      max-width: 420px;
    }
    .detail-main {
      flex:           1 1 480px;
      min-width:      0;
      display:        flex;
      flex-direction: column;
      gap:            1.5rem;
    }

    /* ── Rangées de cartes : des grilles, pas du flex-wrap ─────────────────── */
    /* 6 cartes KPI (D15, D24, D29, D38, D40, D42) sur UNE ligne dès que la colonne le
       permet : requête de conteneur sur la colonne de droite (sa vraie largeur, pas celle de
       l'écran), la valeur se réduit seule pour tenir (dafFitText de la lib). En dessous :
       retour à la ligne automatique. */
    /* Conteneur limité à la rangée de KPI : posé sur toute la colonne, il deviendrait le bloc
       de référence des éléments en position fixe qu'elle contient (menus, popovers). */
    .kpi-wrap { container-type: inline-size; }
    .kpi-row {
      display:     grid;
      gap:         .75rem;
      align-items: stretch;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    }
    @container (min-width: 660px) {
      .kpi-row { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    }

    /* Vue générale : cumul + répartition des coûts côte à côte ; invite sans comparaison. */
    .ov-grid {
      display:               grid;
      gap:                   1.5rem;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      align-items:           stretch;
    }
    .ov-grid > daf-section-card { display: block; height: 100%; }
    .kpi-cell {
      display:        flex;
      flex-direction: column;
      min-width:      0;
      min-height:     118px;
    }
    /* KPI tile: the card fills its grid cell (a custom value is told in its help popover). */
    .kpi-mod-wrap { position: relative; }
    .kpi-mod-wrap > daf-metric-card { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }
    .amt-mod { display: inline-flex; align-items: center; gap: 4px; justify-content: flex-end; }
    .amt-mod__dot { font-size: 14px; color: var(--color-warning, #b45309); cursor: help; }
    .ver { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .5rem; }
    .ver__item {
      display: flex; flex-direction: column; gap: 4px;
      padding: .625rem .75rem; border-radius: .75rem;
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
    }
    .ver__item--current { border-color: var(--color-primary, #2563eb); }
    .ver__head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
    .ver__actions { display: flex; align-items: center; justify-content: flex-end; gap: .125rem; }

    @media (max-width: 1400px) {
      .detail-split { gap: 1.5rem; }
      .detail-aside { min-width: 300px; max-width: 360px; }
    }
    @media (max-width: 1150px) {
      .detail-aside {
        flex:      1 1 100%;
        max-width: none;
        min-width: 0;
      }
      .detail-aside > div { position: static !important; }
    }
    @media (max-width: 640px) {
      .kpi-row { gap: 1rem; }
    }

    /* ══ PANNEAU DE DÉTAILS (colonne gauche) — mêmes classes que la fiche fournisseur ══ */
    .dp { display: flex; flex-direction: column; gap: 12px; }
    .dp-card { display: flex; flex-direction: column; }
    .dp-block {
      display:        flex;
      flex-direction: column;
      gap:            8px;
      padding:        14px 16px;
    }
    .dp-label {
      margin:         0;
      font-size:      9px;
      font-weight:    700;
      letter-spacing: .14em;
      text-transform: uppercase;
      color:          var(--color-on-surface-variant, #44474c);
    }
    .dp-rule {
      height:     1px;
      background: var(--color-outline-variant, #c5c6cd);
      opacity:    .55;
    }
    .dp-rule--major { height: 2px; opacity: .4; }
    .dp-rows { margin: 0; }
    /* No rule between key/value rows (unlike the supplier panel): only the major rule
       between the "Rapport" and "Workflow" blocks separates anything here. */
    .dp-row {
      display:         flex;
      align-items:     baseline;
      justify-content: space-between;
      gap:             12px;
      padding:         6px 0;
    }
    .dp-row--last { padding-bottom: 0; }
    .dp-row__key {
      margin:    0;
      font-size: 12px;
      color:     var(--color-on-surface-variant, #44474c);
    }
    .dp-row__val {
      margin:      0;
      font-size:   12.5px;
      font-weight: 600;
      color:       var(--color-on-surface, #191c1e);
      text-align:  right;
    }
    .dp-flag {
      display:     inline-flex;
      align-items: center;
      gap:         6px;
      font-weight: 600;
      color:       var(--color-on-surface-variant, #44474c);
    }
    .dp-flag__dot {
      width:         6px;
      height:        6px;
      border-radius: 50%;
      background:    var(--color-outline, #75777d);
      flex-shrink:   0;
    }
    .dp-flag--ok               { color: var(--color-tertiary, #00c1ad); }
    .dp-flag--ok .dp-flag__dot { background: var(--color-tertiary, #00c1ad); }

    /* ══ Récap P&L ══ */
    .recap-summary {
      display:               grid;
      gap:                   .75rem;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    }
    .recap-var {
      display:         inline-flex;
      align-items:     center;
      justify-content: flex-end;
      gap:             8px;
      font-weight:     600;
      color:           var(--color-on-surface, #191c1e);
      white-space:     nowrap;
    }
    .recap-var__pct {
      padding:       1px 8px;
      border-radius: 999px;
      font-size:     11px;
      font-weight:   700;
      background:    var(--color-surface-container-high, #e6e8ea);
      color:         var(--color-on-surface-variant, #44474c);
    }
    .recap-var--good { color: var(--color-success, #1b7f4c); }
    .recap-var--good .recap-var__pct {
      background: color-mix(in srgb, var(--color-success, #1b7f4c) 14%, transparent);
      color:      var(--color-success, #1b7f4c);
    }
    .recap-var--bad { color: var(--color-danger, #ba1a1a); }
    .recap-var--bad .recap-var__pct {
      background: color-mix(in srgb, var(--color-danger, #ba1a1a) 12%, transparent);
      color:      var(--color-danger, #ba1a1a);
    }
    .recap-com {
      display:       inline-flex;
      align-items:   center;
      gap:           4px;
      padding:       4px 8px;
      border-radius: 8px;
      font-size:     12px;
      font-weight:   600;
      cursor:        pointer;
    }
    .recap-com:hover { background: var(--color-surface-container-high, #e6e8ea); }
    .recap-com:focus-visible { outline: 2px solid var(--color-primary, #1d2b3e); outline-offset: 2px; }
    .recap-com--reviewed { color: var(--color-tertiary, #00a594); }
    .recap-com--auto     { color: var(--color-on-surface-variant, #44474c); }
    .recap-com--todo     { color: var(--color-warning, #8a5a00); }

    /* ══ Tiroir « Activité » : historique daté ══ */
    .act { display: flex; flex-direction: column; }
    .act__item {
      position: relative;
      display:  flex;
      gap:      12px;
      padding-bottom: 16px;
    }
    .act__item:last-child { padding-bottom: 0; }
    .act__item::before {
      content:    '';
      position:   absolute;
      left:       13px;
      top:        30px;
      bottom:     2px;
      width:      2px;
      background: var(--color-outline-variant, #c5c6cd);
      opacity:    .6;
    }
    .act__item:last-child::before { display: none; }
    .act__icon {
      display:         flex;
      align-items:     center;
      justify-content: center;
      width:           28px;
      height:          28px;
      border-radius:   50%;
      flex-shrink:     0;
      font-size:       16px;
    }
    .act__icon--value    { background: color-mix(in srgb, var(--color-info, #2563eb) 14%, transparent);     color: var(--color-info, #2563eb); }
    .act__icon--status   { background: color-mix(in srgb, var(--color-tertiary, #00c1ad) 16%, transparent); color: var(--color-tertiary, #00a594); }
    .act__icon--comment  { background: color-mix(in srgb, var(--color-warning, #b7791f) 16%, transparent);  color: var(--color-warning, #8a5a00); }
    .act__icon--download { background: var(--color-surface-container-high, #e6e8ea);                        color: var(--color-on-surface-variant, #44474c); }
    .act__body { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .act__title  { font-size: 13px; font-weight: 600; color: var(--color-on-surface, #191c1e); }
    .act__change { font-size: 12.5px; font-weight: 700; color: var(--color-on-surface, #191c1e); font-variant-numeric: tabular-nums; }
    .act__quote {
      margin:        2px 0 0;
      padding:       6px 10px;
      border-left:   3px solid var(--color-outline-variant, #c5c6cd);
      border-radius: 0 8px 8px 0;
      background:    var(--color-surface-container-low, #f2f4f6);
      font-size:     12px;
      color:         var(--color-on-surface-variant, #44474c);
      overflow-wrap: anywhere;
      white-space:   pre-line;
    }
    .act__meta { font-size: 11px; color: var(--color-on-surface-variant, #44474c); }
    /* « v2 » : the month's version the event belongs to; the version on screen is tinted. */
    .act__ver {
      display: inline-block; margin-right: 6px; padding: 0 6px; border-radius: 999px;
      font-size: 10px; font-weight: 700; line-height: 16px;
      background: var(--color-surface-container-high, #e6e8ec); color: var(--color-on-surface-variant, #44474c);
    }
    .act__ver--current {
      background: color-mix(in srgb, var(--color-primary, #1f3a5f) 14%, transparent);
      color: var(--color-primary, #1f3a5f);
    }

    /* Rappel « commentaires encore automatiques » sous l'action principale. */
    .wf-hint {
      display:     flex;
      gap:         6px;
      align-items: center;
      font-size:   12px;
      color:       var(--color-on-surface-variant, #44474c);
    }
    .wf-hint__link {
      margin-left: auto;
      font-weight: 700;
      color:       var(--color-primary, #1d2b3e);
      white-space: nowrap;
      border-radius: 6px;
      padding:     2px 4px;
    }
    .wf-hint__link:hover { text-decoration: underline; }
    .wf-hint__link:focus-visible { outline: 2px solid var(--color-primary, #1d2b3e); outline-offset: 2px; }

    .wf-rule { height: 1px; background: var(--color-outline-variant, #c5c6cd); opacity: .5; }
  `],
})
export class ReportDetailComponent implements OnInit {

  readonly guideSteps = GUIDE_STEPS;

  /** L'onglet de l'utilisateur, rendu à la fermeture du guide (qui ouvre ceux qu'il explique). */
  private tabBeforeGuide: string | null = null;

  onGuideTab(tab: string): void {
    this.tabBeforeGuide ??= this.activeTab();
    this.activeTab.set(tab as never);
  }

  onGuideClosed(): void {
    if (this.tabBeforeGuide) this.activeTab.set(this.tabBeforeGuide as never);
    this.tabBeforeGuide = null;
  }
  private readonly reportSvc     = inject(PlReportService);
  private readonly periodSvc     = inject(PlPeriodService);
  private readonly commentarySvc = inject(VarianceCommentaryService);
  private readonly translate     = inject(TranslateService);
  private readonly currency      = inject(DisplayCurrencyPipe);
  private readonly modals        = inject(ModalService);
  private readonly userStore     = inject(UserStore);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly rates         = inject(CurrencyRateService);
  private readonly displaySvc    = inject(CurrencyDisplayService);
  private readonly toast         = inject(ToastService);
  private readonly clientSvc     = inject(ClientService);
  private readonly affaireSvc    = inject(AffaireService);
  private readonly router        = inject(Router);
  private readonly route         = inject(ActivatedRoute);
  private readonly destroyRef    = inject(DestroyRef);
  private readonly injector      = inject(Injector);

  private readonly reasonTpl  = viewChild.required<TemplateRef<unknown>>('reasonTpl');
  private readonly reopenTpl  = viewChild.required<TemplateRef<unknown>>('reopenTpl');

  id = input<string>();

  // ── Data ─────────────────────────────────────────────────────────────────
  report       = signal<PlReportDto | null>(null);
  lines        = signal<PlReportLineDto[]>([]);
  period       = signal<PlPeriodDto | null>(null);
  commentaries = signal<VarianceCommentaryDto[]>([]);

  /** First load only: `daf-page` shows its whole-page skeleton (lib rule: never on reloads). */
  loading     = signal(false);
  /** Another version (or report) is opening on the same page: the page stays, each block
   *  shows its own skeleton and the previous version's data is gone (nothing stale to act on). */
  readonly switching = signal(false);
  /** The report is being fetched: first load or version switch (Récap skeleton rows). */
  readonly busy = computed(() => this.loading() || this.switching());
  /** Commentaries are fetched after the report: their tab shows skeletons until they land. */
  readonly commentariesLoading = signal(false);
  error       = signal<string | null>(null);
  actionError = signal<string | null>(null);
  actionSaving = signal(false);
  isExportingWorkbook = signal(false);
  isExportingCustomWorkbook = signal(false);

  // ── Onglet Template : grille système + valeurs personnalisées, chargée à la 1re ouverture ──
  private templateGridLoadedFor: number | null = null;
  readonly templateGrid      = signal<TemplateGridDto | null>(null);
  readonly isLoadingGrid     = signal(false);
  readonly gridError         = signal<string | null>(null);
  readonly savingGrid        = signal(false);
  readonly gridDirty         = signal(false);
  /** The statement stays mounted (hidden) once the tab was opened: unsaved edits survive a
   *  switch to another tab, and its details drawer is rendered at the page root. */
  readonly templateVisited   = signal(false);
  readonly templateStatement = viewChild(PlTemplateStatementComponent);

  // ── Workbook Template rows -- lazy-loaded when the tab first opens, per report id ──────────
  private templateLoadedFor: number | null = null;
  isLoadingTemplate = signal(false);
  templateRows      = signal<PlTemplateRowDto[]>([]);
  templateError     = signal(false);
  /** Catalogue line code → amount of each month up to the report's (null = period not closed):
   *  the recap's comparison with another month, from the same Template call. */
  readonly catalogueMonthly = signal<Record<string, (number | null)[]>>({});
  /** The report id last loaded — a new id resets « Comparer avec ». */
  private loadedId: number | null = null;
  /** Les lignes du Template n'ont encore jamais été reçues : KPI et graphiques de la vue
   *  générale montrent un squelette (et pas « … » ni un graphique vide qui se lirait « 0 »). */
  readonly templatePending = computed(() => this.isLoadingTemplate() && !this.templateRows().length);
  /** La période (coûts du mois) arrive avec les commentaires, après le rapport. */
  readonly periodPending = computed(() => !!this.report() && !this.period() && !this.actionError());

  /** Country reference list — only to name the report's `paysId` in the header and panel. */
  private readonly paysList = signal<PaysRefDto[]>([]);

  /**
   * The 13 ARX entities with their real reporting currency (`pays_ref.devise` — "EUR" for
   * Tunisia, "USD" for Egypt). `paysList` above (from `ClientService.getPays()`, the
   * 194-country reference list) never populates `devise` — only `GET /ref/pays/arx-entities`
   * does (see `PaysRefDto.devise`'s own doc comment) — so this is a second, separate fetch,
   * mirroring `reporting-list.component.ts`'s identical need.
   */
  private readonly entities = signal<PaysRefDto[]>([]);

  /** Real reporting currency for the loaded report's `paysId` — falls back to "EUR" (the group
   *  template's own default) only if it isn't an ARX entity yet, never to the previous
   *  hardcoded "TND". */
  readonly reportingCurrency = computed(() => {
    const paysId = this.period()?.paysId ?? this.report()?.paysId;
    return this.entities().find(e => e.id === paysId)?.devise ?? this.currencyContext.defaultCurrency() ?? 'EUR';
  });

  /** Mois de la période (« YYYY-MM ») : les montants du P&L, calculés dans la devise de l'entité,
   *  passent dans la devise d'affichage au taux moyen de CE mois (flux), comme le calcul du P&L —
   *  et non au taux du mois en cours. */
  readonly periodAt = computed<FxAt>(() => {
    const y = this.period()?.periodYear ?? this.report()?.periodYear;
    const m = this.period()?.periodMonth ?? this.report()?.periodMonth;
    return y && m ? `${y}-${String(m).padStart(2, '0')}` : undefined;
  });

  /** Soldes de la période (créances, dettes, WIP) : taux de fin du mois de la période. */
  readonly periodStockAt = computed<FxAt>(() => {
    const at = this.periodAt();
    return typeof at === 'string' ? stockAt(at) : 'stock';
  });

  /** Montant de la période dans la devise d'affichage. */
  private money(v: number | null | undefined, at: FxAt = this.periodAt()): string {
    return this.currency.transform(v ?? null, this.reportingCurrency(), at);
  }

  readonly canManageCommentary = computed(() => this.userStore.hasPermission('FACT_MANAGE_PL_REPORT'));

  // ── Lifecycle ────────────────────────────────────────────────────────────
  /** See class doc: an `effect()`, not just `ngOnInit`, so navigating to a new report id
   *  (OPTION_1_VERSIONED reopen) on the same route reloads without a fresh component instance. */
  constructor() {
    effect(() => {
      const rawId = this.id();
      const numId = Number(rawId);
      // id 0 is a valid identity value (reseeded dev tables) — only skip a missing/non-numeric id.
      // untracked: load() reads report() / activeTab(); tracked, every report it sets would
      // re-run this effect -> load again -> an endless request loop. Only the id drives it.
      if (rawId != null && rawId !== '' && !Number.isNaN(numId)) untracked(() => this.load(numId));
    });

    // Template rows: fetched with the report (once per report id -- a versioned reopen navigates
    // to a new id on the same component). The KPIs and the overview's sections are built from
    // them, the Template tab shows them as a table.
    effect(() => {
      const id = this.report()?.id;
      if (id == null || id === this.templateLoadedFor) return;
      untracked(() => this.loadTemplate(id));
    });

    // Template tab: the grid is fetched the first time the tab is shown for a given report
    // (it builds the whole workbook server-side, hence not with the report).
    effect(() => {
      const id = this.report()?.id;
      if (this.activeTab() !== 'template' || id == null) return;
      untracked(() => {
        this.templateVisited.set(true);
        if (id !== this.templateGridLoadedFor) this.loadTemplateGrid(id);
      });
    });

    // « Activité » drawer: its timeline is fetched at every opening (a save or a download made
    // since is there). Another report's list is dropped first, so it never shows stale.
    effect(() => {
      const r = this.report();
      if (!this.activityOpen() || !r) return;
      if (r.id !== this.activityLoadedFor) this.activity.set(null);
      this.activityLoadedFor = r.id;
      untracked(() => this.loadActivity(r.id));
    });

    // Every version of the month (one list call per report): the « Versions » section of the
    // drawer, and for a superseded one the version that replaced it.
    effect(() => {
      const r = this.report();
      this.newerVersion.set(null);
      this.monthVersions.set([]);
      if (!r) return;
      untracked(() => this.loadVersions(r));
    });
  }

  private loadTemplateGrid(reportId: number): void {
    this.templateGridLoadedFor = reportId;
    this.isLoadingGrid.set(true);
    this.gridError.set(null);
    this.reportSvc.getTemplateGrid(reportId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: grid => {
        if (this.templateGridLoadedFor !== reportId) return; // another version opened meanwhile
        this.templateGrid.set(grid);
        this.isLoadingGrid.set(false);
      },
      error: (err: unknown) => {
        if (this.templateGridLoadedFor !== reportId) return;
        this.templateGridLoadedFor = null;
        this.templateGrid.set(null);
        this.gridError.set(plErrorMessage(err, this.translate, 'REPORTING.DETAIL.TEMPLATE_CUSTOM.LOAD_ERROR',
          { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' }));
        this.isLoadingGrid.set(false);
      },
    });
  }

  /** The grid's `save` output: PUT the pending changes, then show the returned grid (which
   *  resets the grid's pending edits). 422 = business rule, its `detail` is shown as is. */
  saveTemplateOverrides(changes: TemplateOverrideChange[]): void {
    const report = this.report();
    if (!report || !changes.length) return;
    this.savingGrid.set(true);
    this.gridError.set(null);
    this.reportSvc.saveTemplateOverrides(report.id, changes).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: grid => {
        this.savingGrid.set(false);
        this.templateGrid.set(grid);
        this.toast.success(this.translate.instant('REPORTING.DETAIL.TEMPLATE_CUSTOM.SAVED'));
        // The report's figures follow its custom values (KPIs, Récap, comments): fetch them again.
        this.reloadFigures(report.id);
        if (this.activityOpen()) this.loadActivity(report.id);
      },
      error: (e: unknown) => {
        this.savingGrid.set(false);
        const msg = plErrorMessage(e, this.translate, 'REPORTING.DETAIL.TEMPLATE_CUSTOM.SAVE_ERROR');
        this.gridError.set(msg);
        // The error banner lives in the Template tab: from elsewhere (« Rétablir » in the
        // drawer, from the overview) the user would see nothing.
        if (this.activeTab() !== 'template') this.toast.error(msg);
      },
    });
  }

  /** After custom values changed: the Template view, the lines and the commentaries again,
   *  without the page skeleton (the report itself does not change). */
  private reloadFigures(reportId: number): void {
    this.loadTemplate(reportId);
    forkJoin({
      detail:       this.reportSvc.getReport(reportId),
      commentaries: this.commentarySvc.getByReport(reportId),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ detail, commentaries }) => {
        if (this.report()?.id !== reportId) return;
        this.lines.set(detail.lines);
        this.commentaries.set(commentaries);
      },
      // The values are saved; only the refreshed figures failed: they stay those before the save.
      error: () => this.toast.warning(this.translate.instant('REPORTING.ERRORS.FIGURES_NOT_REFRESHED')),
    });
  }

  /**
   * The Template grid of a version that can no longer change shows that version's own custom
   * values (2026-12-26): say so above it, and warn when only its own month was saved.
   */
  readonly templateValuesNote = computed<{ warn: boolean; text: string } | null>(() => {
    this.translate.currentLang();
    const g = this.templateGrid();
    if (!g || !g.valuesSource || g.valuesSource === 'LIVE') return null;
    const n = g.valuesVersion ?? this.report()?.version ?? '';
    if (g.valuesSource === 'SNAPSHOT') {
      return { warn: false, text: this.translate.instant('REPORTING.DETAIL.TEMPLATE_CUSTOM.SNAPSHOT', { n }) };
    }
    const ym = this.reportYm();
    const month = ym ? this.monthName(ym.year, ym.month, 'long') : '';
    return { warn: true, text: this.translate.instant('REPORTING.DETAIL.TEMPLATE_CUSTOM.SNAPSHOT_OWN_MONTH', { n, month }) };
  });

  /** Template rows changed by custom values, with their system values (V174). */
  readonly templateModified = signal<Map<number, PlModifiedRowDto>>(new Map());
  /** false: an old version whose own figures were never saved (shows the month's current ones). */
  readonly figuresSaved = signal(true);
  readonly overrideCount = signal(0);

  private loadTemplate(reportId: number): void {
    this.templateLoadedFor = reportId;
    this.isLoadingTemplate.set(true);
    this.templateError.set(false);
    this.reportSvc.getTemplate(reportId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: view => {
        if (this.templateLoadedFor !== reportId) return; // another version opened meanwhile
        this.templateRows.set(view.rows);
        this.catalogueMonthly.set(view.catalogueMonthly ?? {});
        this.templateModified.set(new Map((view.modifiedRows ?? []).map(r => [r.excelRow, r])));
        this.figuresSaved.set(view.figuresSaved !== false);
        this.overrideCount.set(view.overrideCount ?? 0);
        this.isLoadingTemplate.set(false);
        // The overview is ready: fetch the Template grid in the background, so the tab opens
        // at once (2026-12-26). Once per version; the tab's own effect skips it if it is there.
        if (this.templateGridLoadedFor !== reportId) this.loadTemplateGrid(reportId);
      },
      error: () => {
        if (this.templateLoadedFor !== reportId) return;
        this.templateLoadedFor = null;
        this.templateRows.set([]);
        this.catalogueMonthly.set({});
        this.templateModified.set(new Map());
        this.templateError.set(true);
        this.isLoadingTemplate.set(false);
      },
    });
  }

  ngOnInit(): void {
    // The constructor's effect() handles the report load (see there). Only the country
    // names are fetched here — a failure just leaves the raw id out of the header.
    this.clientSvc.getPays().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next:  pays => this.paysList.set(pays),
      error: () => this.paysList.set([]),
    });
    this.affaireSvc.getArxEntities().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next:  entities => this.entities.set(entities),
      error: () => this.entities.set([]),
    });
  }

  load(id: number): void {
    // « Comparer avec » always starts empty on a report — a refresh after an action on the
    // same report keeps the user's choice.
    const otherReport = id !== this.loadedId;
    if (otherReport) this.compareWith.set('none');
    this.loadedId = id;
    if (!this.report()) {
      // First load: the page's own skeleton.
      this.loading.set(true);
      this.commentariesLoading.set(true);
    } else if (otherReport) {
      // Version switch: keep the page, drop the previous version's data, block skeletons.
      this.switching.set(true);
      this.resetVersionData();
    }
    // Same report again (after an action): refreshed in place, no skeleton, no flash.
    this.error.set(null);
    this.actionError.set(null);
    this.reportSvc.getReport(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: detail => {
        if (this.loadedId !== id) return; // a later switch won
        this.report.set(detail.report);
        this.lines.set(detail.lines);
        this.loading.set(false);
        this.switching.set(false);
        this.loadSecondary(detail.report);
      },
      error: (err: unknown) => {
        if (this.loadedId !== id) return;
        this.error.set(plErrorMessage(err, this.translate, 'REPORTING.DETAIL.LOAD_ERROR',
          { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' }));
        this.loading.set(false);
        this.switching.set(false);
        this.isLoadingTemplate.set(false);
        this.isLoadingGrid.set(false);
        this.commentariesLoading.set(false);
      },
    });
  }

  /**
   * Everything that belongs to one version, emptied when another one opens: KPIs, charts and
   * the Template tab wait for the new Template call, Récap for the new lines, the commentaries
   * for theirs -- each block shows its skeleton meanwhile instead of the previous figures.
   */
  private resetVersionData(): void {
    this.lines.set([]);
    this.commentaries.set([]);
    this.commentariesLoading.set(true);
    this.templateRows.set([]);
    this.catalogueMonthly.set({});
    this.templateModified.set(new Map());
    this.figuresSaved.set(true);
    this.overrideCount.set(0);
    this.templateError.set(false);
    this.isLoadingTemplate.set(true);
    this.templateLoadedFor = null;
    // The grid is rebuilt for the new version (its values and editability differ).
    this.templateGrid.set(null);
    this.templateGridLoadedFor = null;
    this.gridError.set(null);
    this.gridDirty.set(false);
    this.isLoadingGrid.set(this.activeTab() === 'template');
    this.activity.set(null);
  }

  /** `PlPeriodDto` (for `ebitda`/`revenueLocal`) and the commentary rows load in parallel,
   *  once the report (and therefore its `plPeriodId`) is known. */
  private loadSecondary(report: PlReportDto): void {
    forkJoin({
      period:       this.periodSvc.getPeriod(report.plPeriodId),
      commentaries: this.commentarySvc.getByReport(report.id),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ period, commentaries }) => {
        if (this.report()?.id !== report.id) return; // another version opened meanwhile
        this.period.set(period);
        this.commentaries.set(commentaries);
        this.commentariesLoading.set(false);
        this.resetSectionAccordions();
        this.resetLineAccordions();
      },
      error: (err: unknown) => {
        if (this.report()?.id !== report.id) return;
        this.commentariesLoading.set(false);
        this.actionError.set(plErrorMessage(err, this.translate, 'REPORTING.DETAIL.SECONDARY_LOAD_ERROR'));
      },
    });
  }

  /** Same guard as the constructor's effect: id 0 is a valid identity value, so a plain
   *  truthiness test (`if (numId)`) silently skipped the reload after every action on it. */
  refresh(): void {
    const rawId = this.id();
    const numId = Number(rawId);
    if (rawId != null && rawId !== '' && !Number.isNaN(numId)) this.load(numId);
  }

  // ── Header ───────────────────────────────────────────────────────────────

  private periodLabel(p: PlPeriodDto | null): string {
    if (!p) return '';
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const label = new Date(p.periodYear, p.periodMonth - 1, 1)
      .toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  readonly headerTitle = computed(() => {
    this.translate.currentLang();
    const p = this.period();
    const prefix = this.translate.instant('REPORTING.DETAIL.TITLE_PREFIX');
    return p ? `${prefix} ${this.periodLabel(p)}` : prefix;
  });

  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    const r = this.report();
    if (!r) return [];
    this.translate.currentLang();
    const badges: PageHeaderBadge[] = [{
      label:   this.translate.instant(`REPORTING.REPORT_STATUS.${r.status}`),
      variant: REPORT_STATUS_VARIANT[r.status] ?? 'neutral',
      dot:     true,
    }];
    // Rule 2026-12-28: the report exists before the close; its figures are provisional until then.
    if (this.periodOpen()) {
      badges.push({ label: this.translate.instant('REPORTING.DETAIL.PROVISIONAL'), variant: 'warning', dot: true });
    }
    return badges;
  });

  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();
    return [
      { label: this.translate.instant('REPORTING.DETAIL.BACK'), link: ['..'] },
      { label: this.headerTitle() },
      // Dernier fil = onglet daf-tabs actif ; le titre (sans lien → bouton de la lib) ramène
      // au premier onglet via onCrumb.
      ...this.tabCrumb(),
    ];
  });

  private tabCrumb(): BreadcrumbItem[] {
    const tab = this.tabs().find(t => t.id === this.activeTab());
    return tab ? [{ label: tab.label }] : [];
  }

  onCrumb(crumb: BreadcrumbItem): void {
    const first = this.tabs()[0]?.id as ReportTab | undefined;
    if (!crumb.link && first) this.activeTab.set(first);
  }

  /** "Turquie (TR)" — falls back to "#id" until (or if never) the country list loads. */
  readonly paysName = computed(() => {
    const r = this.report();
    if (!r) return '';
    const p = this.paysList().find(x => x.id === r.paysId);
    return p ? `${paysLabel(p, this.translate.currentLang())} (${p.isoCode})` : `#${r.paysId}`;
  });

  /** The h1 of the left column: the period alone — "Rapport P&L" is in the breadcrumb already. */
  readonly pageTitle = computed(() => {
    this.translate.currentLang();
    return this.periodLabel(this.period()) || this.translate.instant('REPORTING.DETAIL.TITLE_PREFIX');
  });

  readonly headerSubtitle = computed(() => {
    const r = this.report();
    if (!r) return '';
    this.translate.currentLang();
    return `${this.paysName()} · ${this.translate.instant('REPORTING.DETAIL.VERSION', { n: r.version })}`;
  });

  // ── Left details panel ───────────────────────────────────────────────────

  readonly reportRows = computed<DetailRow[]>(() => {
    const r = this.report();
    if (!r) return [];
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const p = this.period();
    return [
      { label: t('REPORTING.DETAIL.PANEL.PAYS'),          value: this.paysName() },
      { label: t('REPORTING.DETAIL.PANEL.PERIOD'),        value: this.periodLabel(p) || '—' },
      { label: t('REPORTING.DETAIL.PANEL.PERIOD_STATUS'), value: p ? t(`REPORTING.PERIOD_STATUS.${p.status}`) : '—',
        ok: p?.status === 'APPROVED' },
      { label: t('REPORTING.DETAIL.PANEL.VERSION'),       value: String(r.version) },
      { label: t('REPORTING.DETAIL.PANEL.CREATED'),       value: this.formatDate(r.createdAt) },
    ];
  });

  /** Who-did-what dates of the F.08 path. A missing date reads "En attente", not a dash:
   *  it is a step still ahead, not an unknown value. */
  readonly workflowRows = computed<DetailRow[]>(() => {
    const r = this.report();
    if (!r) return [];
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const row = (key: string, at: string | null): DetailRow => ({
      label: t(key),
      value: at ? this.formatDate(at) : t('REPORTING.DETAIL.PANEL.PENDING'),
      ok:    at != null,
    });
    return [
      row('REPORTING.DETAIL.PANEL.SUBMITTED', r.submittedAt),
      row('REPORTING.DETAIL.PANEL.ENDORSED',  r.cdEndorsedAt),
      row('REPORTING.DETAIL.PANEL.ACCEPTED',  r.groupAcceptedAt),
    ];
  });

  /** Reopen/supersession notes, shown only when the backend recorded one. */
  readonly reopenNote = computed(() => {
    const r = this.report();
    return r?.reopenRationale || r?.supersessionReason || null;
  });

  // ── Recap table ──────────────────────────────────────────────────────────

  /** Lines pre-sorted by `sortOrder` per the DTO contract — re-sorted defensively here since
   *  nothing enforces that order survives a future `commentaries.update` re-assignment. */
  private readonly sortedLines = computed(() => [...this.lines()].sort((a, b) => a.sortOrder - b.sortOrder));

  /** A catalogue line's name in the UI language. */
  lineLabel(line: PlReportLineDto): string {
    return (this.translate.currentLang() === 'en' ? line.catalogueLineLabelEn : line.catalogueLineLabelFr)
      || line.catalogueLineLabelFr || line.catalogueLineCode;
  }

  /** Revenue side of the catalogue: above budget is good there, bad on every cost line. */
  private isRevenue(line: PlReportLineDto): boolean {
    return REVENUE_CODES.has(line.catalogueLineCode);
  }

  /** Real − budget, null without a budget. */
  private varianceAmount(line: PlReportLineDto): number | null {
    return line.budgetAmountLocal == null ? null : (line.amountLocal ?? 0) - line.budgetAmountLocal;
  }

  /** favourable / unfavourable / neutral (no budget, or on target). */
  private varianceTone(line: PlReportLineDto): RecapTone {
    const d = this.varianceAmount(line);
    if (d == null || Math.abs(d) < 0.005) return 'neutral';
    return (d > 0) === this.isRevenue(line) ? 'good' : 'bad';
  }

  /** Months (1-based, up to the report's) whose period is closed, read off the server's
   *  per-line series (all share the same nulls). The report month always counts. */
  private readonly closedMonths = computed(() => {
    const ym = this.reportYm();
    const set = new Set<number>();
    if (!ym) return set;
    const series = Object.values(this.catalogueMonthly());
    for (let m = 1; m <= ym.month; m++) {
      if (m === ym.month || series.some(s => s?.[m - 1] != null)) set.add(m);
    }
    return set;
  });

  /** A line's raw amount for month `m`: its own for the report month; for a closed month the
   *  server's series (0 when the line had nothing); null for a month not closed. */
  private lineAmountAt(line: PlReportLineDto, m: number): number | null {
    const ym = this.reportYm();
    if (!ym) return null;
    if (m === ym.month) return line.amountLocal ?? 0;
    if (!this.closedMonths().has(m)) return null;
    return this.catalogueMonthly()[line.catalogueLineCode]?.[m - 1] ?? 0;
  }

  /**
   * A line against « Comparer avec », in display currency, each month at its own average rate
   * (same rule as the KPI cards): the compared amount (a month, or the mean of the months with
   * a figure), the variance and its tone — favourable/unfavourable like the budget variance.
   * Null without a comparison; `cmp` null when the compared month is not closed.
   */
  private lineCompare(line: PlReportLineDto):
      { cmp: number | null; diff: number | null; pct: number | null; tone: RecapTone; approximate: boolean } | null {
    const c = this.compareWith(), ym = this.reportYm();
    if (c === 'none' || !ym) return null;
    const none = { cmp: null, diff: null, pct: null, tone: 'neutral' as RecapTone, approximate: false };
    let cmp: number | null = null, approximate = false;
    if (c === 'avg') {
      const months = Array.from({ length: ym.month }, (_, i) => i + 1).filter(m => this.lineAmountAt(line, m) != null);
      if (!months.length) return none;
      let sum = 0;
      for (const m of months) {
        const d = this.toDisplay(this.lineAmountAt(line, m)!, m);
        sum += d.amount;
        approximate ||= d.approximate;
      }
      cmp = sum / months.length;
    } else {
      const m = Number(c.slice(1));
      const raw = this.lineAmountAt(line, m);
      if (raw == null) return none;
      const d = this.toDisplay(raw, m);
      cmp = d.amount;
      approximate = d.approximate;
    }
    const cur = this.toDisplay(line.amountLocal ?? 0, ym.month);
    const diff = cur.amount - cmp;
    const pct = Math.abs(cmp) > 0.005 ? (diff / Math.abs(cmp)) * 100 : null;
    const tone: RecapTone = Math.abs(diff) < 0.005 ? 'neutral' : (diff > 0) === this.isRevenue(line) ? 'good' : 'bad';
    return { cmp, diff, pct, tone, approximate: approximate || cur.approximate };
  }

  /** « +1 234,00 TND » / « −… » — a signed display-currency amount. */
  private signedDisplay(v: number, approximate: boolean): string {
    return `${v > 0.005 ? '+' : v < -0.005 ? '−' : ''}${this.fmtDisplay(Math.abs(v), approximate)}`;
  }

  /** At least one line carries a budget: otherwise the Budget / Écart columns say nothing. */
  readonly recapHasBudget = computed(() => this.lines().some(l => l.budgetAmountLocal != null));

  readonly recapColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Sorted on the raw figures (`_source`), not on the formatted strings — same pattern as
    // the affaire page's TS table.
    const src = (row: TableRow) => row['_source'] as PlReportLineDto;
    const cols: TableColumn[] = [
      { key: 'label',    label: t('REPORTING.DETAIL.RECAP.LINE'),     type: 'custom', sortable: true,
        sortAccessor: row => src(row).sortOrder },
      { key: 'amount',   label: t('REPORTING.DETAIL.RECAP.ACTUAL'),   type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => src(row).amountLocal },
    ];
    if (this.recapHasBudget()) {
      cols.push(
        { key: 'budget',   label: t('REPORTING.DETAIL.RECAP.BUDGET'),   type: 'text', align: 'right', sortable: true,
          sortAccessor: row => src(row).budgetAmountLocal },
        { key: 'variance', label: t('REPORTING.DETAIL.RECAP.VARIANCE'), type: 'custom', align: 'right', sortable: true,
          sortAccessor: row => this.varianceAmount(src(row)) },
      );
    }
    // « Comparer avec » chosen: the compared amount and the variance against it.
    const cmpLabel = this.compareLabel(), cmpShort = this.compareShortLabel();
    if (cmpLabel) {
      cols.push(
        { key: 'cmpAmount',   label: cmpLabel, type: 'text', align: 'right', sortable: true,
          sortAccessor: row => this.lineCompare(src(row))?.cmp ?? null },
        { key: 'cmpVariance', label: this.translate.instant('REPORTING.DETAIL.RECAP.VARIANCE_VS', { label: cmpShort ?? cmpLabel }),
          type: 'custom', align: 'right', sortable: true,
          sortAccessor: row => this.lineCompare(src(row))?.diff ?? null },
      );
    }
    cols.push({ key: 'commentary', label: t('REPORTING.DETAIL.RECAP.COMMENTARY'), type: 'custom', align: 'center', width: '120px' });
    return cols;
  });

  /** Revenus / Coûts: real against budget, each line in its own sign convention. */
  readonly recapSummary = computed<KpiTile[]>(() => {
    this.translate.currentLang();
    this.displaySvc.selectedCurrency();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const hasBudget = this.recapHasBudget();
    const sides: { key: 'REVENUE' | 'COSTS'; revenue: boolean; icon: string }[] = [
      { key: 'REVENUE', revenue: true,  icon: 'trending_up' },
      { key: 'COSTS',   revenue: false, icon: 'trending_down' },
    ];
    return sides.map(side => {
      const lines = this.lines().filter(l => this.isRevenue(l) === side.revenue);
      const actual = lines.reduce((s, l) => s + (l.amountLocal ?? 0), 0);
      const budgeted = lines.filter(l => l.budgetAmountLocal != null);
      const budget = budgeted.reduce((s, l) => s + (l.budgetAmountLocal ?? 0), 0);
      let delta: MetricDelta | null = null, deltaColor: string | undefined;
      const cmpShort = this.compareShortLabel();
      if (cmpShort) {
        // « Comparer avec » chosen: the side against the compared month (or average), each
        // line at its own month's rate — the budget stays in the table.
        const compared = lines.map(l => this.lineCompare(l)).filter(c => c?.cmp != null);
        if (!compared.length) {
          delta = { value: t('REPORTING.DETAIL.SUMMARY.NO_COMPARE_DATA', { label: cmpShort }), direction: 'neutral' };
          deltaColor = 'text-on-surface-variant';
        } else {
          const diff = compared.reduce((s, c) => s + (c!.diff ?? 0), 0);
          const base = compared.reduce((s, c) => s + (c!.cmp ?? 0), 0);
          const approximate = compared.some(c => c!.approximate);
          const flat = Math.abs(diff) < 0.005;
          const pct = Math.abs(base) > 0.005 ? ` (${diff > 0 ? '+' : diff < 0 ? '−' : ''}${Math.abs(diff / base * 100).toFixed(1)} %)` : '';
          delta = {
            value: t('REPORTING.DETAIL.RECAP.VS_COMPARE', { diff: this.signedDisplay(diff, approximate), label: cmpShort }) + pct,
            direction: flat ? 'neutral' : diff > 0 ? 'up' : 'down',
          };
          deltaColor = flat ? 'text-on-surface-variant' : (diff > 0) === side.revenue ? 'text-success' : 'text-danger';
        }
      } else if (hasBudget && budgeted.length) {
        const diff = actual - budget;
        const pct = Math.abs(budget) > 0.005 ? ` (${diff > 0 ? '+' : diff < 0 ? '−' : ''}${Math.abs(diff / budget * 100).toFixed(1)} %)` : '';
        const good = Math.abs(diff) < 0.005 ? null : (diff > 0) === side.revenue;
        delta = {
          value: t('REPORTING.DETAIL.RECAP.VS_BUDGET', { budget: this.money(budget) }) + pct,
          direction: Math.abs(diff) < 0.005 ? 'neutral' : diff > 0 ? 'up' : 'down',
        };
        // Literal class names only (Tailwind).
        deltaColor = good == null ? 'text-on-surface-variant' : good ? 'text-success' : 'text-danger';
      }
      return {
        label: t(`REPORTING.DETAIL.RECAP.SUMMARY_${side.key}`, { n: lines.length }),
        value: this.money(actual),
        delta,
        options: { icon: side.icon,
                   iconColor: side.revenue ? 'text-teal' : 'text-secondary',
                   iconBg:    side.revenue ? 'bg-teal/10' : 'bg-secondary/10',
                   ...(deltaColor ? { deltaColor } : {}) },
      };
    });
  });

  /** Open the Commentaires tab on this line's card: opened, every other card closed, and
   *  scrolled into view once the tab has rendered. */
  openLineCommentary(line: PlReportLineDto): void {
    this.commentaryTab.set('lines');
    this.lineOpen.set({ [line.id]: true });
    this.activeTab.set('commentaires');
    afterNextRender({
      read: () => document.getElementById(`line-commentary-${line.id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
    }, { injector: this.injector });
  }

  // ── Template table — the workbook's own rows, labels and signs, month + YTD ──

  private formatTemplateValue(row: PlTemplateRowDto, v: number | null): string {
    if (v == null) return '—';
    if (row.style === 'PERCENT') return `${v.toFixed(1)}%`;
    // Average FTE is a headcount, not money: no currency, decimals only when it has some.
    if (row.style === 'COUNT') return Number.isInteger(v) ? String(v) : v.toFixed(2);
    if (row.style === 'BALANCE') return this.money(v, this.periodStockAt());
    return this.money(v);
  }

  // ── Toolbars (search + filter panel) of the three tables ─────────────────

  /** Panel labels shared by the three toolbars. Each table then adds its own
   *  `initialValues`: `daf-filter` only seeds itself on creation, and every toolbar is
   *  recreated when its tab/sub-tab comes back (`@if`) — without them, coming back showed an
   *  empty panel while the filter was still applied (same reason as the affaire page). */
  private readonly filterConfigBase = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      title:        t('REPORTING.FILTER.FILTERS'),
      applyLabel:   t('REPORTING.FILTER.APPLY'),
      cancelLabel:  t('REPORTING.DETAIL.CANCEL'),
      resetLabel:   t('REPORTING.FILTER.RESET'),
      triggerLabel: t('REPORTING.FILTER.FILTERS'),
    };
  });

  /** The table's empty text: "no line matches" once a search/filter hides every row, the
   *  table's own empty message otherwise. */
  private emptyText(total: number, shown: number, emptyKey: string): string {
    return total > 0 && shown === 0
      ? this.translate.instant('REPORTING.DETAIL.TOOLBAR.NO_MATCH')
      : this.translate.instant(emptyKey);
  }

  // Recap — search on the line label, filter on the variance sign and the actual amount.
  recapSearch    = signal('');
  /** Écarts cochés (OU) — vide = toutes les lignes. */
  recapVariance  = signal<VarianceFilter[]>([]);
  recapAmountMin = signal('');
  recapAmountMax = signal('');

  readonly recapFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    // With « Comparer avec », the variance against that month can be filtered too.
    const cmpShort = this.compareShortLabel();
    return [{
      name:    'variance',
      label:   t('REPORTING.DETAIL.TOOLBAR.VARIANCE'),
      type:    'multiselect',
      options: [
        { value: 'good',      label: t('REPORTING.DETAIL.RECAP.FAVOURABLE') },
        { value: 'bad',       label: t('REPORTING.DETAIL.RECAP.UNFAVOURABLE') },
        { value: 'no-budget', label: t('REPORTING.DETAIL.TOOLBAR.NO_BUDGET') },
        ...(cmpShort ? [
          { value: 'cmp-good', label: t('REPORTING.DETAIL.RECAP.FAVOURABLE_VS', { label: cmpShort }) },
          { value: 'cmp-bad',  label: t('REPORTING.DETAIL.RECAP.UNFAVOURABLE_VS', { label: cmpShort }) },
        ] : []),
      ],
    }, {
      name: 'amountMin', label: t('REPORTING.DETAIL.TOOLBAR.AMOUNT_MIN'), type: 'text',
      placeholder: t('REPORTING.DETAIL.TOOLBAR.AMOUNT_PH'),
    }, {
      name: 'amountMax', label: t('REPORTING.DETAIL.TOOLBAR.AMOUNT_MAX'), type: 'text',
      placeholder: t('REPORTING.DETAIL.TOOLBAR.AMOUNT_PH'),
    }];
  });

  readonly recapFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    ...this.filterConfigBase(),
    initialValues: {
      variance:  this.recapVariance(),
      amountMin: this.recapAmountMin(),
      amountMax: this.recapAmountMax(),
    },
  }));

  onRecapFilterApply(result: FilterResult): void {
    this.recapVariance.set(many(result['variance']) as VarianceFilter[]);
    this.recapAmountMin.set(asText(result, 'amountMin'));
    this.recapAmountMax.set(asText(result, 'amountMax'));
  }

  onRecapFilterReset(): void {
    this.recapVariance.set([]);
    this.recapAmountMin.set('');
    this.recapAmountMax.set('');
  }

  private readonly filteredLines = computed(() => {
    const q = this.recapSearch().trim().toLowerCase();
    // The « vs month » filters only bite while a comparison is chosen.
    const variance = this.recapVariance().filter(v => !v.startsWith('cmp-') || !!this.compareLabel());
    const min = parseAmount(this.recapAmountMin()), max = parseAmount(this.recapAmountMax());
    const matches = (l: PlReportLineDto, v: VarianceFilter): boolean =>
      v === 'good'      ? this.varianceTone(l) === 'good' :
      v === 'bad'       ? this.varianceTone(l) === 'bad' :
      v === 'no-budget' ? l.budgetAmountLocal == null :
      v === 'cmp-good'  ? this.lineCompare(l)?.tone === 'good' :
                          this.lineCompare(l)?.tone === 'bad';
    return this.sortedLines().filter(l =>
      (variance.length === 0 || variance.some(v => matches(l, v))) &&
      inAmountRange(l.amountLocal, min, max) &&
      (!q || `${this.lineLabel(l)} ${l.catalogueLineCode}`.toLowerCase().includes(q)));
  });

  readonly recapRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    this.displaySvc.selectedCurrency();
    const t = (k: string) => this.translate.instant(k);
    const commentaries = this.commentaries();
    return this.filteredLines().map(line => {
      const d = this.varianceAmount(line);
      const tone = this.varianceTone(line);
      const pct = line.variancePct;
      const c = commentaries.find(x => x.catalogueLineId === line.catalogueLineId) ?? null;
      const empty = !c?.narrative?.trim();
      // « Comparer avec »: the compared amount and the variance, toned like the budget one.
      const cp = this.lineCompare(line);
      const cmpTone: RecapTone = cp?.tone ?? 'neutral';
      return {
        cmpAmount:          cp?.cmp != null ? this.fmtDisplay(cp.cmp, cp.approximate) : '—',
        cmpVarianceAmount:  cp?.diff != null ? this.signedDisplay(cp.diff, cp.approximate) : '—',
        cmpVariancePct:     cp?.pct != null ? `${cp.pct > 0 ? '+' : cp.pct < 0 ? '−' : ''}${Math.abs(cp.pct).toFixed(1)} %` : null,
        cmpTone,
        cmpToneLabel: cmpTone === 'neutral' ? ''
          : t(cmpTone === 'good' ? 'REPORTING.DETAIL.RECAP.FAVOURABLE' : 'REPORTING.DETAIL.RECAP.UNFAVOURABLE'),
        id:        line.id,
        label:     this.lineLabel(line),
        side:      t(this.isRevenue(line) ? 'REPORTING.DETAIL.RECAP.SIDE_REVENUE' : 'REPORTING.DETAIL.RECAP.SIDE_COST'),
        amount:    this.money(line.amountLocal),
        // Custom value (V174): marker + the system amount in its tooltip.
        amountModified: !!line.modified,
        amountHint: line.modified
          ? this.translate.instant(line.approximate ? 'REPORTING.DETAIL.FIGURES.SYSTEM_AMOUNT_SPLIT' : 'REPORTING.DETAIL.FIGURES.SYSTEM_AMOUNT',
              { value: this.money(line.systemAmountLocal ?? null) })
          : '',
        budget:    line.budgetAmountLocal != null ? this.money(line.budgetAmountLocal) : '—',
        varianceAmount: d == null ? '—'
          : `${d > 0.005 ? '+' : d < -0.005 ? '−' : ''}${this.money(Math.abs(d))}`,
        variancePct: pct == null ? null : `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(1)} %`,
        tone,
        toneLabel: tone === 'neutral' ? '' : t(tone === 'good' ? 'REPORTING.DETAIL.RECAP.FAVOURABLE' : 'REPORTING.DETAIL.RECAP.UNFAVOURABLE'),
        // Commentary state: none generated / emptied (to write) / reviewed by a person /
        // still the automatic text.
        commentary: !c ? 'none' : empty ? 'todo' : this.isReviewed(c) ? 'reviewed' : 'auto',
        _source:   line,
      };
    });
  });

  /** Same table setup as the affaire page's TS tab: `tableTools` brings resizable columns
   *  and rows, the column picker, the reset button and a stable `rowId`. */
  readonly recapConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    loading:      this.busy(),
    skeletonRows: 13,
    emptyMessage: this.emptyText(this.lines().length, this.filteredLines().length, 'REPORTING.EMPTY'),
    ...tableTools(this.translate),
  }));

  /** Template rows by Excel row number — the KPIs and the overview's sections read from it. */
  private readonly templateByRow = computed(() => new Map(this.templateRows().map(r => [r.excelRow, r])));

  // ── Chiffres clés : KPI du haut + synthèse de la Vue générale ───────────────────────────

  /** Report month and year — the anchor of every comparison. */
  private readonly reportYm = computed(() => {
    const r = this.report();
    return r ? { year: r.periodYear, month: r.periodMonth } : null;
  });

  private ymAt(year: number, month: number): string {
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  private monthName(year: number, month: number, style: 'long' | 'short'): string {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const s = new Date(year, month - 1, 1).toLocaleDateString(locale,
      style === 'long' ? { month: 'long', year: 'numeric' } : { month: 'short' });
    return s.charAt(0).toUpperCase() + s.slice(1).replace(/\.$/, '');
  }

  /**
   * A metric's raw value (reporting currency) for month `m` of the report year: the row's own
   * month value for the report month, its `monthly[m-1]` otherwise. EBITDA % (always HT) is the
   * server's row 42; see the fallback below for earlier months. Null = not computed / no data.
   */
  private rawValue(def: SummaryMetricDef, m: number): number | null {
    const ym = this.reportYm();
    if (!ym) return null;
    const byRow = this.templateByRow();
    const at = (row: number): number | null => {
      const r = byRow.get(row);
      if (!r) return null;
      if (m === ym.month) return r.month;
      return r.monthly?.[m - 1] ?? null;
    };
    if (def.pct) {
      // Row 42 comes from the server, already HT (EBITDA HT / GR2 HT, spec 2026-12-29). The
      // server sends no `monthly` for PERCENT rows yet: until it does, an earlier month falls
      // back to EBITDA (row 40, HT) / GR2 (row 24), whose GR2 is TTC when revenue is counted TTC.
      if (m === ym.month || byRow.get(def.row)?.monthly) return at(def.row);
      const gr2 = at(24), ebitda = at(40);
      return gr2 && ebitda != null ? (ebitda / gr2) * 100 : null;
    }
    return at(def.row);
  }

  /** Raw value of month `m` → display currency, at that month's average rate (flow). */
  private toDisplay(v: number, m: number): { amount: number; approximate: boolean } {
    const ym = this.reportYm()!;
    return sumInCurrency(this.rates, this.displaySvc.selectedCurrency(),
      [{ amount: v, currency: this.reportingCurrency(), at: this.ymAt(ym.year, m) }]);
  }

  private fmtDisplay(amount: number, approximate = false): string {
    return this.currency.transform(amount, this.displaySvc.selectedCurrency(), undefined, approximate);
  }

  /** « Comparer avec » — none by default (no delta); the year's earlier months; the monthly
   *  average. Starts empty on every report (see `compareWith`). */
  readonly compareOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    const ym = this.reportYm();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const opts: SelectOption[] = [{ value: 'none', label: t('REPORTING.DETAIL.SUMMARY.COMPARE_NONE') }];
    if (!ym) return opts;
    for (let m = ym.month - 1; m >= 1; m--) {
      opts.push({ value: `m${m}`, label: this.monthName(ym.year, m, 'long') });
    }
    if (ym.month > 1) opts.push({ value: 'avg', label: t('REPORTING.DETAIL.SUMMARY.COMPARE_AVG', { year: ym.year }) });
    return opts;
  });

  /** Always starts empty (« Aucune »), on every report: not kept in the address, so neither a
   *  reload nor a shared link opens the page on a comparison. `load` resets it per report. */
  readonly compareWith = signal<CompareId>('none');

  onCompareSelected(values: string[]): void {
    const v = values[0] as CompareId | undefined;
    if (v) this.compareWith.set(v);
  }

  /** Short label of the comparison (« Nov. 2026 » / « Moyenne 2026 »), null without one. */
  readonly compareLabel = computed<string | null>(() => {
    this.translate.currentLang();
    const ym = this.reportYm(), c = this.compareWith();
    if (!ym || c === 'none') return null;
    if (c === 'avg') return this.translate.instant('REPORTING.DETAIL.SUMMARY.AVG_SHORT', { year: ym.year });
    return this.monthName(ym.year, Number(c.slice(1)), 'long');
  });

  /** The same, compact for the KPI cards' delta line (« Nov. » / « Moy. 2026 »). */
  private readonly compareShortLabel = computed<string | null>(() => {
    this.translate.currentLang();
    const ym = this.reportYm(), c = this.compareWith();
    if (!ym || c === 'none') return null;
    if (c === 'avg') return this.translate.instant('REPORTING.DETAIL.SUMMARY.AVG_TINY', { year: ym.year });
    return `${this.monthName(ym.year, Number(c.slice(1)), 'short')}.`;
  });

  /** Months of the year up to the report month that carry a value for this metric. */
  private monthsWithData(def: SummaryMetricDef): number[] {
    const ym = this.reportYm();
    if (!ym) return [];
    return Array.from({ length: ym.month }, (_, i) => i + 1).filter(m => this.rawValue(def, m) != null);
  }

  /** The comparison value of a metric, in display currency (or in % for EBITDA %). */
  private compareValue(def: SummaryMetricDef): { value: number; approximate: boolean } | null {
    const c = this.compareWith();
    if (c === 'none') return null;
    if (c === 'avg') {
      if (def.pct) {
        const ytd = this.templateByRow().get(def.row)?.ytd;
        return ytd == null ? null : { value: ytd, approximate: false };
      }
      const months = this.monthsWithData(def);
      if (!months.length) return null;
      let sum = 0, approximate = false;
      for (const m of months) {
        const d = this.toDisplay(this.rawValue(def, m)!, m);
        sum += d.amount;
        approximate ||= d.approximate;
      }
      return { value: sum / months.length, approximate };
    }
    const m = Number(c.slice(1));
    const raw = this.rawValue(def, m);
    if (raw == null) return null;
    return def.pct ? { value: raw, approximate: false } : (() => {
      const d = this.toDisplay(raw, m);
      return { value: d.amount, approximate: d.approximate };
    })();
  }

  /** The report month's value of a metric, in display currency (or in %). */
  private currentValue(def: SummaryMetricDef): { value: number; approximate: boolean } | null {
    const ym = this.reportYm();
    const raw = ym ? this.rawValue(def, ym.month) : null;
    if (raw == null || !ym) return null;
    if (def.pct) return { value: raw, approximate: false };
    const d = this.toDisplay(raw, ym.month);
    return { value: d.amount, approximate: d.approximate };
  }

  /** Delta of the report month against the comparison: absolute (money or points) and relative. */
  private delta(def: SummaryMetricDef): { abs: string; rel: string | null; trend: 'up' | 'down' | 'flat' } | null {
    const cur = this.currentValue(def), cmp = this.compareValue(def);
    if (!cur || !cmp) return null;
    const diff = cur.value - cmp.value;
    const trend = Math.abs(diff) < 0.005 ? 'flat' : diff > 0 ? 'up' : 'down';
    const sign = trend === 'flat' ? '' : diff > 0 ? '+' : '−';
    const abs = def.pct
      ? `${sign}${Math.abs(diff).toFixed(1)} ${this.translate.instant('REPORTING.DETAIL.SUMMARY.POINTS')}`
      : `${sign}${this.fmtDisplay(Math.abs(diff), cur.approximate || cmp.approximate)}`;
    const rel = !def.pct && Math.abs(cmp.value) > 0.005
      ? `${sign}${Math.abs((diff / Math.abs(cmp.value)) * 100).toFixed(1)} %` : null;
    return { abs, rel, trend };
  }

  /** 6 `daf-metric-card` tiles = D15, D24, D29, D38, D40, D42 of the Template sheet, the
   *  report month's value — same figures and formatting as the Template tab and the export.
   *  With a « Comparer avec » choice, each carries its delta (green = better: the costs are
   *  negative in the workbook, so higher costs read as a drop). « … » while the rows load,
   *  « — » when the month could not be computed; a negative value turns its card red. */
  readonly kpiTiles = computed<KpiTile[]>(() => {
    this.translate.currentLang();
    const rows = this.templateByRow();
    const loading = this.isLoadingTemplate();
    const cmpLabel = this.compareShortLabel();
    // Literal class names only: Tailwind never compiles a class assembled at runtime.
    const TONES = {
      primary:   { iconColor: 'text-primary',   iconBg: 'bg-primary/10' },
      secondary: { iconColor: 'text-secondary', iconBg: 'bg-secondary/10' },
      teal:      { iconColor: 'text-teal',      iconBg: 'bg-teal/10' },
    } as const;
    return SUMMARY_METRICS.filter(def => def.kpi !== false).map(def => {
      const r = rows.get(def.row);
      const neg = (r?.month ?? 0) < 0;
      const d = cmpLabel ? this.delta(def) : null;
      // A month is chosen but has no figure (period not closed): say so instead of nothing.
      const noData = !!cmpLabel && !d && r?.month != null;
      const mod = r ? this.templateModified().get(def.row) : undefined;
      const modified = mod && r
        ? this.translate.instant('REPORTING.DETAIL.FIGURES.KPI_HELP',
            { value: this.accounting(this.formatTemplateValue(r, mod.systemMonth), (mod.systemMonth ?? 0) < 0 && !def.pct) })
        : null;
      return {
        modified,
        // Short label (« CA brut 1 ») so the 7 cards hold on one row.
        label: this.translate.instant(`REPORTING.DETAIL.SUMMARY.SHORT.${def.key}`),
        value: loading && !r ? '…' : r ? this.accounting(this.formatTemplateValue(r, r.month), neg && !def.pct) : '—',
        delta: d ? { value: `${d.rel ?? d.abs} vs ${cmpLabel}`, direction: d.trend === 'flat' ? 'neutral' : d.trend }
          : noData ? { value: this.translate.instant('REPORTING.DETAIL.SUMMARY.NO_COMPARE_DATA', { label: cmpLabel }), direction: 'neutral' }
          : null,
        // A custom value changed this tile: no badge (it collided with the icon, and the banner
        // above already says so), the card's own hover popover gives the system value.
        options: {
          ...(neg
            ? { icon: def.icon, iconColor: 'text-danger', iconBg: 'bg-danger/10', valueColor: 'text-danger' }
            : { icon: def.icon, ...TONES[def.tone] }),
          ...(modified ? { helpTitle: this.translate.instant('REPORTING.DETAIL.FIGURES.KPI_HELP_TITLE'), help: modified } : {}),
        },
      };
    });
  });

  /** Column heading of the report month (« Déc. 2026 »). */
  readonly summaryMonthLabel = computed(() => {
    this.translate.currentLang();
    const ym = this.reportYm();
    return ym ? this.monthName(ym.year, ym.month, 'long') : '';
  });

  // ── Graphique « Comparaison » : le mois du rapport face au mois choisi (ou à la moyenne) ──

  /** Money metrics only: EBITDA % has no place on a money scale (it stays in its KPI card). */
  private readonly moneyMetrics = SUMMARY_METRICS.filter(d => !d.pct);

  /**
   * One column per metric, two thin bars side by side: the report month (teal) and the compared
   * month or monthly average (grey). The lib draws no bar below zero: costs (negative in the
   * workbook) are drawn by their size, a negative EBITDA as an empty stub — the tooltip always
   * gives the real values and the variance.
   */
  readonly comparisonBars = computed<BarChartBar[]>(() => {
    this.translate.currentLang();
    this.displaySvc.selectedCurrency();
    const cmpLabel = this.compareLabel(), month = this.summaryMonthLabel();
    if (!cmpLabel || !this.templateRows().length) return [];
    return this.moneyMetrics.map(def => {
      const cur = this.currentValue(def), cmp = this.compareValue(def);
      const size = (v: number | undefined) =>
        v == null ? 0 : def.key === 'TOTAL_COSTS' ? Math.abs(v) : Math.max(0, v);
      const fmt = (v: { value: number; approximate: boolean } | null) =>
        v == null ? '—' : this.accounting(this.fmtDisplay(v.value, v.approximate), v.value < 0);
      const d = this.delta(def);
      return {
        label: this.translate.instant(`REPORTING.DETAIL.SUMMARY.SHORT.${def.key}`),
        value: Math.max(size(cur?.value), size(cmp?.value)),
        group: [
          { value: size(cur?.value), variant: 'tertiary' as const },
          { value: size(cmp?.value), variant: 'neutral' as const },
        ],
        tooltipLines: [
          `${month} : ${fmt(cur)}`,
          `${cmpLabel} : ${fmt(cmp)}`,
          ...(d ? [`${this.translate.instant('REPORTING.DETAIL.SUMMARY.DELTA')} : ${d.abs}${d.rel ? ` (${d.rel})` : ''}`] : []),
        ],
      };
    });
  });

  readonly comparisonOptions = computed<BarChartOptions>(() => {
    this.translate.currentLang();
    return {
      orientation:  'vertical',
      height:       '220px',
      showAxis:     true,
      legend: [
        { label: this.summaryMonthLabel(), variant: 'tertiary' },
        { label: this.compareLabel() ?? '', variant: 'neutral' },
      ],
      emptyMessage: this.translate.instant('REPORTING.DETAIL.SUMMARY.CHART_EMPTY'),
      ariaLabel:    this.translate.instant('REPORTING.DETAIL.SUMMARY.COMPARE_TITLE'),
    };
  });

  readonly hasComparisonData = computed(() =>
    this.comparisonBars().some(b => (b.group ?? []).some(g => g.value !== 0)));

  // ── Graphique « Cumul de l'année » : du CA brut à l'EBITDA, en cumul ──

  /** Year to date of a metric in display currency, each month at its own rate (like the P&L). */
  private ytdDisplay(def: SummaryMetricDef): { amount: number; approximate: boolean } {
    let amount = 0, approximate = false;
    for (const m of this.monthsWithData(def)) {
      const d = this.toDisplay(this.rawValue(def, m)!, m);
      amount += d.amount;
      approximate ||= d.approximate;
    }
    return { amount, approximate };
  }

  /** Horizontal cascade of the YTD: CA brut 1 → CA brut 2 → CA net → coûts → EBITDA, then the
   *  cash actually collected. Costs drawn by their size, in red; the label gives the real value. */
  readonly cumulBars = computed<BarChartBar[]>(() => {
    this.translate.currentLang();
    this.displaySvc.selectedCurrency();
    if (!this.templateRows().length) return [];
    return this.moneyMetrics.map(def => {
      const ytd = this.ytdDisplay(def);
      const label = this.accounting(this.fmtDisplay(ytd.amount, ytd.approximate), ytd.amount < 0);
      const isCost = def.key === 'TOTAL_COSTS';
      const size = isCost ? Math.abs(ytd.amount) : Math.max(0, ytd.amount);
      return {
        label:      this.translate.instant(def.labelKey),
        value:      size,
        valueLabel: label,
        dataLabel:  label,
        // A cost, or a negative result, reads in red.
        segments:   [{ value: size, variant: isCost || ytd.amount < 0 ? 'danger' as const : 'tertiary' as const }],
      };
    });
  });

  readonly cumulOptions = computed<BarChartOptions>(() => {
    this.translate.currentLang();
    return {
      orientation:  'horizontal',
      variant:      'tertiary',
      showAxis:     false,
      showValues:   true,
      emptyMessage: this.translate.instant('REPORTING.DETAIL.SUMMARY.CHART_EMPTY'),
      ariaLabel:    this.translate.instant('REPORTING.DETAIL.SUMMARY.CUMUL_TITLE', { year: this.reportYm()?.year ?? '' }),
    };
  });

  readonly hasCumulData = computed(() => this.cumulBars().some(b => b.value !== 0));

  // ── Graphique d'évolution mensuelle ──

  readonly chartMetricTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    return SUMMARY_METRICS.filter(d => d.chart)
      .map(d => ({ id: d.key, label: this.translate.instant(d.labelKey) }));
  });

  chartMetric = tabParam<SummaryKey>(SUMMARY_METRICS.filter(d => d.chart).map(d => d.key), 'GR2', { param: 'chart' });

  /**
   * One bar per month, January → report month, in display currency. The lib draws no bar
   * below zero: a cost (negative in the workbook) is drawn by its size, a negative EBITDA as an
   * empty stub — its real value stays in the tooltip. The report month and the compared month
   * are highlighted.
   */
  readonly chartBars = computed<BarChartBar[]>(() => {
    this.translate.currentLang();
    this.displaySvc.selectedCurrency();
    const ym = this.reportYm();
    const def = SUMMARY_METRICS.find(d => d.key === this.chartMetric());
    if (!ym || !def || !this.templateRows().length) return [];
    const cmp = this.compareWith();
    const cmpMonth = cmp.startsWith('m') ? Number(cmp.slice(1)) : null;
    const isCost = def.key === 'TOTAL_COSTS';
    return Array.from({ length: ym.month }, (_, i) => i + 1).map(m => {
      const raw = this.rawValue(def, m);
      const d = raw == null ? null : this.toDisplay(raw, m);
      const shown = d == null ? 0 : isCost ? Math.abs(d.amount) : Math.max(0, d.amount);
      const label = d == null ? '—' : this.accounting(this.fmtDisplay(d.amount, d.approximate), d.amount < 0);
      return {
        label:      this.monthName(ym.year, m, 'short'),
        value:      shown,
        valueLabel: `${this.monthName(ym.year, m, 'long')} : ${label}`,
        highlight:  m === ym.month || m === cmpMonth,
      };
    });
  });

  readonly chartOptions = computed<BarChartOptions>(() => {
    this.translate.currentLang();
    const bars = this.chartBars();
    const withData = bars.filter(b => b.value !== 0);
    const avg = withData.length ? withData.reduce((a, b) => a + b.value, 0) / withData.length : undefined;
    return {
      orientation:  'vertical',
      variant:      'tertiary',
      height:       '220px',
      showAxis:     true,
      target:       avg,
      targetLabel:  this.translate.instant('REPORTING.DETAIL.SUMMARY.MONTHLY_AVG'),
      emptyMessage: this.translate.instant('REPORTING.DETAIL.SUMMARY.CHART_EMPTY'),
      ariaLabel:    this.translate.instant('REPORTING.DETAIL.SUMMARY.CHART_TITLE'),
    };
  });

  readonly hasChartData = computed(() => this.chartBars().some(b => b.value !== 0));

  /** Excel's accounting format: a negative amount in parentheses, without its minus sign. */
  private accounting(formatted: string, negative: boolean): string {
    if (!negative) return formatted;
    const unsigned = formatted.replace(/[-−‐]/, '').trim();
    return `(${unsigned})`;
  }

  // ── Drawer « Activité » : avancement du workflow + commentaires rédigés ──

  readonly activityOpen = signal(false);

  readonly activityConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('REPORTING.DETAIL.ACTIVITY.TITLE'),
      icon:       'timeline',
      side:       'right',
      width:      '440px',
      showToggle: false,
      closeLabel: this.translate.instant('REPORTING.DETAIL.CLOSE'),
    };
  });

  /** « Voir les commentaires » from the drawer: the tab opens behind, the drawer gets out of the way. */
  goToCommentaries(): void {
    this.activityOpen.set(false);
    this.activeTab.set('commentaires');
  }

  // ── Historique du tiroir « Activité » : valeurs, statut, commentaires, téléchargements ──

  readonly activity        = signal<PlReportActivityEntry[] | null>(null);
  readonly activityLoading = signal(false);
  readonly activityError   = signal(false);
  readonly activityFilter  = signal<ActivityFilter>('all');
  /** The report id the timeline was last fetched for. */
  private activityLoadedFor: number | null = null;

  /** Reloaded at every opening: what happened since (a save, a download) is there. */
  private loadActivity(reportId: number): void {
    this.activityLoading.set(true);
    this.activityError.set(false);
    this.reportSvc.getActivity(reportId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        if (this.report()?.id !== reportId) return; // another version opened meanwhile
        this.activity.set(list);
        this.activityLoading.set(false);
      },
      error: () => {
        if (this.report()?.id !== reportId) return;
        this.activityError.set(true);
        this.activityLoading.set(false);
      },
    });
  }

  /** Puts an earlier custom value back (it becomes the current one, with an automatic comment
   *  that lands in the history like any change). */
  restoreOverride(month: number, excelRow: number, value: number | null, at: string | null): void {
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const comment = t('REPORTING.DETAIL.ACTIVITY.RESTORED_COMMENT', { date: this.dateTime(at) });
    this.saveTemplateOverrides([{ month, excelRow, value, comment }]);
  }

  retryActivity(): void {
    const id = this.report()?.id;
    if (id != null) this.loadActivity(id);
  }

  readonly activityFilterTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const shownVersion = this.report()?.version ?? null;
    const onlyThis = this.activityThisVersionOnly() && this.versionItems().length > 1;
    const list = (this.activity() ?? []).filter(e => !onlyThis || e.version == null || e.version === shownVersion);
    const count = (k: PlActivityKind) => {
      const n = list.filter(e => e.kind === k).length;
      return n ? { count: n } : {};
    };
    return [
      { id: 'all',      label: t('REPORTING.DETAIL.ACTIVITY.FILTER.ALL') },
      { id: 'VALUE',    label: t('REPORTING.DETAIL.ACTIVITY.FILTER.VALUE'),    ...count('VALUE') },
      { id: 'STATUS',   label: t('REPORTING.DETAIL.ACTIVITY.FILTER.STATUS'),   ...count('STATUS') },
      { id: 'COMMENT',  label: t('REPORTING.DETAIL.ACTIVITY.FILTER.COMMENT'),  ...count('COMMENT') },
      { id: 'DOWNLOAD', label: t('REPORTING.DETAIL.ACTIVITY.FILTER.DOWNLOAD'), ...count('DOWNLOAD') },
    ];
  });

  onActivityFilter(id: string): void {
    this.activityFilter.set(id as ActivityFilter);
  }

  /** The history lists every version of the month; this keeps only the one on screen. */
  readonly activityThisVersionOnly = signal(false);

  readonly activityVersionToggle = computed<ToggleOptions>(() => {
    this.translate.currentLang();
    return { label: this.translate.instant('REPORTING.DETAIL.ACTIVITY.THIS_VERSION_ONLY', { n: this.report()?.version ?? '' }),
             labelPosition: 'right' };
  });

  /** A Template row's name in the UI language, the workbook's English label otherwise. */
  private templateRowName(excelRow: number | null): string {
    if (excelRow == null) return '—';
    const key = `REPORTING.DETAIL.SECTIONS.ROW.${excelRow}`;
    const t = this.translate.instant(key);
    if (t && t !== key) return t;
    return this.templateByRow().get(excelRow)?.label
      ?? this.translate.instant('REPORTING.DETAIL.ACTIVITY.ROW_N', { n: excelRow });
  }

  /** An override value in the entity currency (what was typed), like the Template tab. */
  private activityValue(excelRow: number | null, v: number | null): string {
    if (v == null) return '—';
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const style = excelRow == null ? null : this.templateByRow().get(excelRow)?.style;
    if (style === 'PERCENT') {
      return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(v * 100)} %`;
    }
    if (style === 'COUNT') return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v);
    const n = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(v));
    return `${v < 0 ? `(${n})` : n} ${this.reportingCurrency()}`;
  }

  /** The commentary's line (or cross-cutting section) name. */
  private commentaryTarget(id: number | null): string {
    const c = id == null ? null : this.commentaries().find(x => x.id === id);
    if (!c) return this.translate.instant('REPORTING.DETAIL.ACTIVITY.A_COMMENTARY');
    if (c.catalogueLineId != null) {
      const line = this.lines().find(l => l.catalogueLineId === c.catalogueLineId);
      if (line) return this.lineLabel(line);
    }
    return this.sectionLabel(c.sectionType as VarianceSectionType | null)
      || this.translate.instant('REPORTING.DETAIL.ACTIVITY.A_COMMENTARY');
  }

  private dateTime(iso: string | null): string {
    if (!iso) return '';
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return new Date(iso).toLocaleString(locale, {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }

  readonly activityItems = computed<ActivityItemVm[]>(() => {
    this.translate.currentLang();
    const list = this.activity() ?? [];
    const filter = this.activityFilter();
    const ym = this.reportYm();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const canRestore = this.figuresEditable() && this.userStore.hasPermission('FACT_MANAGE_COST');
    const shownVersion = this.report()?.version ?? null;
    const onlyThis = this.activityThisVersionOnly() && this.versionItems().length > 1;
    // The chip only says something when the month has several versions.
    const several = new Set(list.map(e => e.version).filter(v => v != null)).size > 1 || this.versionItems().length > 1;
    return list
      .filter(e => filter === 'all' || e.kind === filter)
      .filter(e => !onlyThis || e.version == null || e.version === shownVersion)
      .map((e, i) => {
        const base = { key: `${i}-${e.kind}-${e.at}`, author: e.author ?? t('REPORTING.DETAIL.ACTIVITY.SYSTEM_USER'),
                       when: this.dateTime(e.at), change: null as string | null, quote: null as string | null,
                       version: several && e.version != null ? t('REPORTING.DETAIL.ACTIVITY.VERSION_CHIP', { n: e.version }) : null,
                       currentVersion: e.version != null && e.version === shownVersion };
        switch (e.kind) {
          case 'VALUE': {
            const month = ym && e.month ? this.monthName(ym.year, e.month, 'long') : '';
            const before = this.activityValue(e.excelRow, e.previousValue);
            const after = this.activityValue(e.excelRow, e.value);
            // « Rétablir »: the value before this change -- the earlier custom value (UPDATED,
            // REVERTED), or the system value for a first one (CREATED) -- while the report's custom
            // values may still change. The server checks the month too.
            const row = e.excelRow, mo = e.month;
            const old = e.action === 'CREATED' ? null : e.previousValue;
            const restorable = canRestore && row != null && mo != null && (e.action === 'CREATED' || old != null);
            const restore = restorable ? () => this.restoreOverride(mo!, row!, old, e.at) : null;
            return {
              ...base, icon: e.action === 'REVERTED' ? 'undo' : 'edit', tone: 'value' as const,
              title: t(`REPORTING.DETAIL.ACTIVITY.VALUE.${e.action}`, { row: this.templateRowName(e.excelRow), month }),
              change: e.action === 'CREATED' ? after : e.action === 'REVERTED' ? before : `${before} → ${after}`,
              quote: e.comment,
              restore,
              restoreLabel: old == null ? t('REPORTING.DETAIL.ACTIVITY.RESTORE_SYSTEM')
                                        : t('REPORTING.DETAIL.ACTIVITY.RESTORE_VALUE', { value: before }),
            };
          }
          case 'STATUS':
            return {
              ...base, icon: STATUS_ICON[e.action] ?? 'flag', tone: 'status' as const,
              title: t(`REPORTING.DETAIL.ACTIVITY.STATUS.${e.action}`), quote: e.detail,
            };
          case 'COMMENT': {
            const text = (e.comment ?? '').trim();
            return {
              ...base, icon: 'rate_review', tone: 'comment' as const,
              title: t(`REPORTING.DETAIL.ACTIVITY.COMMENT.${e.action}`, { target: this.commentaryTarget(e.commentaryId) }),
              quote: text ? (text.length > 160 ? `${text.slice(0, 160)}…` : text)
                          : (e.action === 'UPDATED' ? t('REPORTING.DETAIL.ACTIVITY.COMMENT_EMPTIED') : null),
            };
          }
          default:
            return {
              ...base, icon: 'download', tone: 'download' as const,
              title: t(`REPORTING.DETAIL.ACTIVITY.DOWNLOAD.${e.action}`),
            };
        }
      });
  });

  // ── Tabs — the active one lives in `?tab=` (same as the affaire / supplier pages) ──

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // A zero count is OMITTED, not `null`: `null` tells daf-tabs "a number is on its way" and
    // keeps the badge's width reserved, which left a blank gap after "Récap P&L" on a report
    // without lines. Both lists arrive with the report, so there is no shift to prevent.
    const count = (n: number) => (n ? { count: n } : {});
    return [
      { id: 'overview',     label: t('REPORTING.DETAIL.TABS.OVERVIEW') },
      { id: 'template',     label: t('REPORTING.DETAIL.TABS.TEMPLATE') },
      { id: 'recap',        label: t('REPORTING.DETAIL.TABS.RECAP'),        ...count(this.lines().length) },
      { id: 'commentaires', label: t('REPORTING.DETAIL.TABS.COMMENTARIES'), ...count(this.commentaries().length) },
    ];
  });

  /** `tabParam` and not a bare signal: a link to one tab can be shared and survives a reload. */
  activeTab = tabParam<ReportTab>(computed(() => this.tabs().map(t => t.id as ReportTab)), 'overview');

  /** The two parts of the commentary tab, same pill sub-tabs as the treasury one (`?comment=`).
   *  Both lists are already loaded with the report — switching costs no call. */
  readonly commentaryTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Zero → omitted, not `null` (see `tabs`): no reserved blank space.
    const count = (n: number) => (n ? { count: n } : {});
    return [
      { id: 'lines',    icon: 'format_list_bulleted', label: t('REPORTING.DETAIL.COMMENTARY.TITLE'),
        ...count(this.lineCommentaryVms().filter(vm => vm.commentary).length) },
      { id: 'sections', icon: 'summarize',            label: t('REPORTING.DETAIL.SECTION.TITLE'),
        ...count(this.sectionCommentaries().length) },
    ];
  });

  commentaryTab = tabParam<CommentaryTab>(['lines', 'sections'], 'lines', { param: 'comment' });

  // ── Overview tab ─────────────────────────────────────────────────────────

  // ── Carte « Workflow » : étapes, état, prochaine action — par statut et par droit ──

  /** The version that replaced this one (SUPERSEDED only), found in the pays' report list. */
  readonly newerVersion = signal<PlReportDto | null>(null);

  /** Every version of this report's month, newest first. */
  readonly monthVersions = signal<PlReportDto[]>([]);

  private loadVersions(r: PlReportDto): void {
    this.reportSvc.getReports(r.paysId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        if (this.report()?.id !== r.id) return;
        this.monthVersions.set(list.filter(x => x.plPeriodId === r.plPeriodId).sort((a, b) => b.version - a.version));
        // From the month's versions, never the stored links: the list holds no deleted version,
        // a previousVersionId may point to one (V176). The next one = the closest higher version.
        const higher = this.monthVersions().filter(x => x.version > r.version);
        this.newerVersion.set(r.status === 'SUPERSEDED' && higher.length
          ? higher.reduce((a, b) => (b.version < a.version ? b : a)) : null);
      },
      // The other versions of the month could not be read: said, not shown as « none ».
      error: () => {
        this.monthVersions.set([]);
        this.toast.warning(this.translate.instant('REPORTING.ERRORS.VERSIONS_NOT_LOADED'));
      },
    });
  }

  /** The drawer's « Versions »: open any, restore an older one into a new version (V174). */
  readonly versionItems = computed<VersionVm[]>(() => {
    this.translate.currentLang();
    this.displaySvc.selectedCurrency();
    const r = this.report();
    if (!r) return [];
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const live = this.monthVersions().find(v => v.status !== 'SUPERSEDED') ?? null;
    const canManage = this.userStore.hasPermission('FACT_MANAGE_PL_REPORT');
    const canReopen = this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT');
    return this.monthVersions().map(v => ({
      id: v.id,
      version: v.version,
      current: v.id === r.id,
      statusLabel: t(`REPORTING.REPORT_STATUS.${v.status}`),
      statusVariant: REPORT_STATUS_VARIANT[v.status] ?? 'neutral',
      date: this.dateTime(v.createdAt),
      reason: v.status === 'SUPERSEDED' ? v.supersessionReason : v.reopenRationale,
      ebitda: v.ebitda != null ? this.money(v.ebitda) : null,
      archived: !!v.archivedAt,
      // Only an older version whose figures were saved, over the live one, by who may.
      canRestore: canManage && live != null && v.id !== live.id && v.ebitda != null
        && (live.status !== 'GROUP_ACCEPTED' || canReopen),
      canDelete: canManage && (canReopen || (v.groupAcceptedAt == null && v.status !== 'GROUP_ACCEPTED')),
      live: live != null && v.id === live.id,
    }));
  });

  // ── « Exporter » a version (2026-12-29): its own stored figures, system or custom values ──

  private readonly exportVersionTpl = viewChild.required<TemplateRef<unknown>>('exportVersionTpl');
  readonly exportValues = signal<'system' | 'custom'>('system');
  /** Version being exported (its button shows the spinner, the others wait). */
  readonly exportingVersionId = signal<number | null>(null);
  private readonly budgetSvc = inject(BudgetReferenceService);
  /** Budget the export will carry; undefined = could not be read. */
  readonly exportBudget = signal<BudgetReferenceDto | null | undefined>(undefined);

  readonly exportValueOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { value: 'system', label: t('REPORTING.DETAIL.VERSIONS.EXPORT_SYSTEM'), hint: t('REPORTING.DETAIL.VERSIONS.EXPORT_SYSTEM_HINT') },
      { value: 'custom', label: t('REPORTING.DETAIL.VERSIONS.EXPORT_CUSTOM'), hint: t('REPORTING.DETAIL.VERSIONS.EXPORT_CUSTOM_HINT') },
    ];
  });

  openExportVersion(v: VersionVm): void {
    const r = this.report();
    if (!r) return;
    this.budgetSvc.getByPaysAndYear(r.paysId, r.periodYear).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next:  budget => this.openExportWindow(v, budget),
      error: () => this.openExportWindow(v, undefined),
    });
  }

  private openExportWindow(v: VersionVm, budget: BudgetReferenceDto | null | undefined): void {
    this.exportBudget.set(budget);
    const missing = budget !== undefined && isBudgetMissing(budget);
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    this.exportValues.set('custom');
    this.modals.open({
      title: t('REPORTING.DETAIL.VERSIONS.EXPORT_TITLE', { n: v.version }),
      icon:  'download',
      body:  this.exportVersionTpl(),
      size:  'sm',
      buttons: [
        this.budgetWindowLeftButton(missing),
        { label: t(missing ? 'REPORTING.EXPORT_BUDGET.WITHOUT' : 'REPORTING.DETAIL.VERSIONS.EXPORT_DOWNLOAD'),
          variant: 'primary', icon: 'download', action: ref => {
            ref.close();
            this.exportVersion(v, this.exportValues());
          } },
      ],
    });
  }

  /** « Annuler », or « Ouvrir le budget » when there is none. */
  private budgetWindowLeftButton(missing: boolean): ModalButton {
    return missing
      ? { label: this.translate.instant('REPORTING.EXPORT_BUDGET.OPEN'), variant: 'secondary', icon: 'request_quote',
          action: ref => { ref.close(); this.router.navigate(['../budget'], { relativeTo: this.route }); } }
      : { label: this.translate.instant('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: ref => ref.close() };
  }

  private readonly workbookBudgetTpl = viewChild.required<TemplateRef<unknown>>('workbookBudgetTpl');

  /** The full workbook's buttons: a budget missing or not approved is said before the download. */
  openWorkbook(version: WorkbookVersion = 'system'): void {
    const p = this.period();
    if (!p) return;
    const busy = version === 'custom' ? this.isExportingCustomWorkbook : this.isExportingWorkbook;
    busy.set(true);
    this.budgetSvc.getByPaysAndYear(p.paysId, p.periodYear).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: budget => {
        busy.set(false);
        const missing = isBudgetMissing(budget);
        if (!missing && budget?.status === 'APPROVED') {
          this.downloadWorkbook(version);
          return;
        }
        this.exportBudget.set(budget);
        const t = (k: string) => this.translate.instant(k);
        this.modals.open({
          title: t('REPORTING.EXPORT_BUDGET.WORKBOOK_TITLE'),
          icon:  'download',
          body:  this.workbookBudgetTpl(),
          size:  'sm',
          buttons: [
            this.budgetWindowLeftButton(missing),
            { label: t(missing ? 'REPORTING.EXPORT_BUDGET.WITHOUT' : 'REPORTING.DETAIL.VERSIONS.EXPORT_DOWNLOAD'),
              variant: 'primary', icon: 'download',
              action: ref => { ref.close(); this.downloadWorkbook(version); } },
          ],
        });
      },
      error: () => { busy.set(false); this.downloadWorkbook(version); },
    });
  }

  private exportVersion(v: VersionVm, values: 'system' | 'custom'): void {
    const r = this.report();
    this.exportingVersionId.set(v.id);
    this.actionError.set(null);
    this.reportSvc.exportVersion(v.id, values).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: blob => {
        this.exportingVersionId.set(null);
        const ym = r ? `${r.periodYear}_${String(r.periodMonth).padStart(2, '0')}` : '';
        this.downloadBlob(blob, `P_L_${ym}_v${v.version}_${values === 'custom' ? 'personnalise' : 'systeme'}.xlsx`);
      },
      error: (err: unknown) => {
        this.exportingVersionId.set(null);
        this.readBlobError(err).then(msg => this.actionError.set(msg));
      },
    });
  }

  /** V176: soft delete of one version. An older one is only hidden; the live one gives its place
   *  back to the highest version left; the last one deletes the month's report (back to the list). */
  deleteVersion(v: VersionVm): void {
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const others = this.monthVersions().filter(x => x.id !== v.id);
    const previous = others.length ? others.reduce((a, b) => (b.version > a.version ? b : a)) : null;
    const text = !others.length ? 'REPORTING.DETAIL.VERSIONS.DELETE_TEXT_LAST'
      : v.live ? 'REPORTING.DETAIL.VERSIONS.DELETE_TEXT_LIVE'
      : 'REPORTING.DETAIL.VERSIONS.DELETE_TEXT_OLD';
    this.modals.open({
      title: t('REPORTING.DETAIL.VERSIONS.DELETE_TITLE', { n: v.version }),
      body:  t(text, { n: v.version, prev: previous?.version }),
      size:  'sm',
      buttons: [
        { label: t('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        {
          label: t('REPORTING.DETAIL.VERSIONS.DELETE'),
          variant: 'primary',
          icon: 'delete',
          action: ref => {
            ref.close();
            this.actionSaving.set(true);
            this.actionError.set(null);
            this.reportSvc.deleteVersion(v.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
              next: current => {
                this.actionSaving.set(false);
                this.toast.success(t('REPORTING.DETAIL.VERSIONS.DELETED', { n: v.version }));
                const shown = this.report();
                if (!current) {
                  this.activityOpen.set(false);
                  this.router.navigate(['..'], { relativeTo: this.route });
                } else if (shown && (shown.id === v.id || shown.id === current.id)) {
                  // The page showed the deleted version, or the one whose status just came back.
                  this.activityOpen.set(false);
                  if (shown.id === current.id) this.load(current.id); else this.openVersion(current.id);
                } else if (shown) {
                  this.loadVersions(shown);
                }
              },
              error: (err: unknown) => {
                this.actionSaving.set(false);
                this.actionError.set(plErrorMessage(err, this.translate, 'REPORTING.DETAIL.ACTION_ERROR', { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' }));
              },
            });
          },
        },
      ],
    });
  }

  restoreVersion(v: VersionVm): void {
    const live = this.monthVersions().find(x => x.status !== 'SUPERSEDED');
    if (!live) return;
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    this.modals.open({
      title: t('REPORTING.DETAIL.VERSIONS.RESTORE_TITLE', { n: v.version }),
      body:  t('REPORTING.DETAIL.VERSIONS.RESTORE_TEXT', { n: v.version, current: live.version, next: live.version + 1 }),
      size:  'sm',
      buttons: [
        { label: t('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        {
          label: t('REPORTING.DETAIL.VERSIONS.RESTORE'),
          variant: 'primary',
          action: ref => {
            ref.close();
            this.activityOpen.set(false);
            this.actionSaving.set(true);
            this.actionError.set(null);
            this.reportSvc.restoreVersion(live.id, v.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
              next: res => {
                this.actionSaving.set(false);
                this.toast.success(t('REPORTING.DETAIL.VERSIONS.RESTORED', { n: v.version, next: res.report.version }));
                // Earlier months whose report is already submitted keep today's values: say which.
                const ym = this.reportYm();
                if (res.skippedMonths?.length && ym) {
                  const months = res.skippedMonths.map(m => this.monthName(ym.year, m, 'long')).join(', ');
                  this.toast.warning(t('REPORTING.DETAIL.VERSIONS.SKIPPED_MONTHS', { months }));
                }
                this.openVersion(res.report.id);
              },
              error: (err: unknown) => {
                this.actionSaving.set(false);
                this.actionError.set(plErrorMessage(err, this.translate, 'REPORTING.DETAIL.ACTION_ERROR', { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' }));
              },
            });
          },
        },
      ],
    });
  }

  /** Commentaries a person still has to look at: empty, or the generated text never saved. */
  readonly commentariesToReview = computed(() =>
    this.commentaries().filter(c => !(c.narrative ?? '').trim() || !this.isReviewed(c)).length);

  /** The large button: the one workflow step the viewer may take (statuses are exclusive). */
  readonly workflowPrimary = computed<WorkflowActionVm | null>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const base = { variant: 'primary' as const, size: 'lg' as const, fullWidth: true,
                   loading: this.actionSaving(), disabled: this.actionSaving() };
    if (this.canClosePeriod()) {
      // Rule 2026-12-29: a month is closed from the 1st of the next month on — shown, greyed, with
      // the date; the order rule (previous month first) is the server's, its message is shown.
      const from = this.closeAvailableFrom();
      return { id: 'close-period', run: () => { if (!from) this.openClosePeriod(); },
               options: { ...base, iconStart: 'lock', label: t('REPORTING.DETAIL.ACTIONS.CLOSE_PERIOD'),
                          disabled: base.disabled || !!from,
                          ...(from ? { title: this.translate.instant('REPORTING.DETAIL.CLOSE_AVAILABLE_FROM', { date: from }) } : {}) } };
    }
    if (this.canSubmit()) {
      const again = this.status() === 'AMENDMENT_REQUESTED';
      return { id: 'submit', run: () => this.confirmStep('SUBMIT'),
               options: { ...base, iconStart: 'send',
                          label: t(again ? 'REPORTING.DETAIL.WORKFLOW.RESUBMIT' : 'REPORTING.DETAIL.ACTIONS.SUBMIT') } };
    }
    if (this.canEndorse()) {
      return { id: 'endorse', run: () => this.confirmStep('ENDORSE'),
               options: { ...base, iconStart: 'verified', label: t('REPORTING.DETAIL.ACTIONS.ENDORSE') } };
    }
    if (this.canAccept()) {
      return { id: 'accept', run: () => this.confirmStep('ACCEPT'),
               options: { ...base, iconStart: 'task_alt', label: t('REPORTING.DETAIL.ACTIONS.ACCEPT') } };
    }
    return null;
  });

  /** Smaller buttons under it: send back, reopen, and the links between versions. */
  readonly workflowSecondary = computed<WorkflowActionVm[]>(() => {
    const r = this.report();
    if (!r) return [];
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const saving = this.actionSaving();
    const list: WorkflowActionVm[] = [];
    if (this.canRequestAmendment()) {
      list.push({ id: 'amend', run: () => this.openRequestAmendmentModal(),
                  options: { variant: 'secondary', size: 'sm', fullWidth: true, iconStart: 'undo', disabled: saving,
                             label: t('REPORTING.DETAIL.ACTIONS.REQUEST_AMENDMENT') } });
    }
    if (this.canRefreshProvisional()) {
      list.push({ id: 'refresh-provisional', run: () => this.refreshProvisional(),
                  options: { variant: 'secondary', size: 'sm', fullWidth: true, iconStart: 'refresh', disabled: saving,
                             label: t('REPORTING.DETAIL.ACTIONS.REFRESH_PROVISIONAL') } });
    }
    const next = this.newerVersion();
    if (r.status === 'SUPERSEDED' && next) {
      list.push({ id: 'newer', run: () => this.openVersion(next.id),
                  options: { variant: 'primary', size: 'md', fullWidth: true, iconEnd: 'arrow_forward',
                             label: t('REPORTING.DETAIL.WORKFLOW.OPEN_NEWER', { n: next.version }) } });
    }
    if (this.canNewVersion()) {
      list.push({ id: 'new-version', run: () => this.openNewVersionModal(),
                  options: { variant: 'secondary', size: 'sm', fullWidth: true, iconStart: 'library_add', disabled: saving,
                             label: t('REPORTING.DETAIL.ACTIONS.NEW_VERSION') } });
    }
    if (this.canReopen()) {
      list.push({ id: 'reopen', run: () => this.openReopenModal(),
                  options: { variant: 'secondary', size: 'sm', fullWidth: true, iconStart: 'lock_open', disabled: saving,
                             label: t('REPORTING.DETAIL.ACTIONS.REOPEN') } });
    }
    // The closest LOWER version still there (a deleted one is never offered, V176).
    const lower = this.monthVersions().filter(x => x.version < r.version);
    const prev = lower.length ? lower.reduce((a, b) => (b.version > a.version ? b : a)) : null;
    if (prev) {
      const prevId = prev.id;
      list.push({ id: 'previous', run: () => this.openVersion(prevId),
                  options: { variant: 'ghost', size: 'sm', fullWidth: true, iconStart: 'history',
                             label: t('REPORTING.DETAIL.WORKFLOW.OPEN_PREVIOUS', { n: prev.version }) } });
    }
    return list;
  });

  /** Tools row under the rule: the full workbook (full name as tooltip) and the drawer. */
  readonly workbookButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const busy = this.isExportingWorkbook();
    return { variant: 'secondary', size: 'sm', fullWidth: true, iconStart: 'table_chart',
             loading: busy, disabled: busy || !this.period(),
             title: t('REPORTING.DETAIL.ACTIONS.EXPORT_WORKBOOK'),
             label: t('REPORTING.DETAIL.ACTIONS.EXPORT_WORKBOOK_SHORT') };
  });

  readonly activityButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return { variant: 'secondary', size: 'sm', fullWidth: true, iconStart: 'timeline',
             title: t('REPORTING.DETAIL.ACTIVITY.TITLE'), label: t('REPORTING.DETAIL.ACTIVITY.BUTTON') };
  });

  /** Another version of this report, on the same route (the id effect reloads). */
  openVersion(id: number): void {
    this.router.navigate(['..', id], { relativeTo: this.route });
  }

  /** « Revoir » next to the reminder: the line commentaries, first one to review open. */
  goToReview(): void {
    const first = this.lineCommentaryVms()
      .find(vm => vm.commentary && (!(vm.commentary.narrative ?? '').trim() || !this.isReviewed(vm.commentary)));
    if (first) {
      this.openLineCommentary(first.line);
    } else {
      this.commentaryTab.set('sections');
      this.activeTab.set('commentaires');
    }
  }

  /** Submit / endorse / accept go through a short confirmation: each hands the report on. */
  private confirmStep(step: ConfirmedStep): void {
    const t = (k: string) => this.translate.instant(k);
    const run = { SUBMIT: () => this.submit(), ENDORSE: () => this.endorse(), ACCEPT: () => this.accept() }[step];
    const again = step === 'SUBMIT' && this.status() === 'AMENDMENT_REQUESTED';
    this.modals.open({
      title: t(`REPORTING.DETAIL.WORKFLOW.CONFIRM.${step}_TITLE`),
      body:  t(`REPORTING.DETAIL.WORKFLOW.CONFIRM.${step}_TEXT`),
      size:  'sm',
      buttons: [
        { label: t('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        {
          label: t(again ? 'REPORTING.DETAIL.WORKFLOW.RESUBMIT' : `REPORTING.DETAIL.ACTIONS.${step}`),
          variant: 'primary',
          action: ref => { ref.close(); run(); },
        },
      ],
    });
  }

  readonly amendmentRequested = computed(() => this.status() === 'AMENDMENT_REQUESTED');

  /** Commentaries with some narrative written, out of all generated ones. */
  readonly commentaryWritten = computed(() =>
    this.commentaries().filter(c => (c.narrative ?? '').trim().length > 0).length);

  readonly commentaryPct = computed(() => {
    const total = this.commentaries().length;
    return total ? Math.round((this.commentaryWritten() / total) * 100) : 0;
  });

  readonly commentaryBarOptions = computed<ProgressBarOptions>(() => ({
    variant: this.commentaryPct() === 100 ? 'teal' : 'warning',
    size:    'sm',
  }));

  readonly costBars = computed<BarChartBar[]>(() => {
    const p = this.period();
    if (!p) return [];
    this.translate.currentLang();
    return COST_BUCKETS.map(b => {
      const value = Number(p[b.key] ?? 0);
      return {
        label:      this.translate.instant(b.label),
        value,
        valueLabel: this.money(value),
      };
    });
  });

  readonly costChartOptions = computed<BarChartOptions>(() => {
    this.translate.currentLang();
    return {
      orientation:  'horizontal',
      variant:      'tertiary',
      showAxis:     false,
      emptyMessage: this.translate.instant('REPORTING.DETAIL.OVERVIEW.COST_EMPTY'),
      ariaLabel:    this.translate.instant('REPORTING.DETAIL.OVERVIEW.COST_TITLE'),
    };
  });

  readonly costTotalDisplay = computed(() =>
    this.money(this.period()?.totalOperatingCost));

  readonly hasCosts = computed(() => this.costBars().some(b => b.value !== 0));

  // ── Variance commentary (per-line) ──────────────────────────────────────

  readonly lineCommentaryVms = computed<LineCommentaryVm[]>(() => {
    const list = this.commentaries();
    return this.sortedLines().map(line => ({
      line,
      commentary: list.find(c => c.catalogueLineId === line.catalogueLineId) ?? null,
    }));
  });

  /** By default only the lines that actually carry a commentary — a catalogue line without
   *  one is just "rien à rédiger", repeated up to 17 times. */
  readonly showAllLines = signal(false);

  readonly visibleLineCommentaryVms = computed(() =>
    this.showAllLines() ? this.lineCommentaryVms() : this.lineCommentaryVms().filter(vm => vm.commentary));

  readonly hiddenLineCount = computed(() =>
    this.lineCommentaryVms().length - this.lineCommentaryVms().filter(vm => vm.commentary).length);

  /** Edited-but-not-yet-saved narrative text, keyed by `VarianceCommentaryDto.id`. */
  private readonly commentaryDrafts = signal<Record<number, string>>({});
  private readonly savingCommentaryIds = signal<Set<number>>(new Set());

  draftFor(c: VarianceCommentaryDto): string {
    const draft = this.commentaryDrafts()[c.id];
    return draft !== undefined ? draft : c.narrative;
  }

  onDraftChange(c: VarianceCommentaryDto, value: string | number | null): void {
    this.commentaryDrafts.update(map => ({ ...map, [c.id]: String(value ?? '') }));
  }

  isDirty(c: VarianceCommentaryDto): boolean {
    const draft = this.commentaryDrafts()[c.id];
    return draft !== undefined && draft !== c.narrative;
  }

  isSavingCommentary(c: VarianceCommentaryDto): boolean {
    return this.savingCommentaryIds().has(c.id);
  }

  commentaryFieldOptions(c: VarianceCommentaryDto): FormFieldOptions {
    return {
      type: 'textarea', rows: 3, fullWidth: true,
      label: this.translate.instant('REPORTING.DETAIL.COMMENTARY.NARRATIVE_LABEL'),
      disabled: !this.canManageCommentary() || this.isSavingCommentary(c),
    };
  }

  saveCommentary(c: VarianceCommentaryDto): void {
    const narrative = this.draftFor(c).trim();
    this.savingCommentaryIds.update(s => new Set(s).add(c.id));
    this.actionError.set(null);
    this.commentarySvc.update(c.id, { narrative }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: updated => {
        this.commentaries.update(list => list.map(item => item.id === updated.id ? updated : item));
        this.commentaryDrafts.update(map => {
          const copy = { ...map };
          delete copy[c.id];
          return copy;
        });
        this.savingCommentaryIds.update(s => { const copy = new Set(s); copy.delete(c.id); return copy; });
      },
      error: (err: unknown) => {
        this.savingCommentaryIds.update(s => { const copy = new Set(s); copy.delete(c.id); return copy; });
        this.actionError.set(plErrorMessage(err, this.translate, 'REPORTING.ERRORS.COMMENT_NOT_SAVED'));
      },
    });
  }

  // ── Cross-cutting narrative sections ────────────────────────────────────

  readonly sectionCommentaries = computed<VarianceCommentaryDto[]>(() => {
    const list = this.commentaries().filter(c => c.catalogueLineId == null && c.sectionType != null);
    return [...list].sort((a, b) =>
      SECTION_ORDER.indexOf(a.sectionType as VarianceSectionType)
      - SECTION_ORDER.indexOf(b.sectionType as VarianceSectionType));
  });

  sectionLabel(type: VarianceSectionType | null): string {
    return type ? this.translate.instant(`REPORTING.DETAIL.SECTION.${type}`) : '';
  }

  /** Open/closed state of each section's accordion card, keyed by commentary id. */
  private readonly sectionOpen = signal<Record<number, boolean>>({});

  /**
   * On each (re)load, open only the first section still to write — or none when all four
   * are written. Decided once per load and then left to the user: deriving it live would
   * close the card just saved and spring the next one open under the cursor.
   */
  private resetSectionAccordions(): void {
    const firstEmpty = this.sectionCommentaries().find(c => !(c.narrative ?? '').trim());
    this.sectionOpen.set(firstEmpty ? { [firstEmpty.id]: true } : {});
  }

  isSectionOpen(c: VarianceCommentaryDto): boolean {
    return this.sectionOpen()[c.id] ?? false;
  }

  onSectionOpenChange(c: VarianceCommentaryDto, open: boolean): void {
    this.sectionOpen.update(map => ({ ...map, [c.id]: open }));
  }

  /**
   * The card header: section name, the start of the narrative as sub-line (so a closed card
   * still says what is written), and a status label that reads from the closed card too —
   * "Modifié" (unsaved edit) > "En relecture" > "Brouillon" > "À rédiger" (empty).
   *
   * No `state`: it would tint the stripe, icon disc and pill (amber/green), and these cards
   * stay in the lib's neutral look — same choice as the roles admin's accordion. The label
   * alone carries the status.
   */
  sectionAccordionOptions(c: VarianceCommentaryDto): AccordionCardOptions {
    return this.commentaryAccordionOptions(
      this.sectionLabel(c.sectionType), c.sectionType ? SECTION_ICON[c.sectionType] : 'notes', c);
  }

  /** Shared by the section cards above and the per-line cards (`lineAccordionOptions`). */
  private commentaryAccordionOptions(title: string, icon: string, c: VarianceCommentaryDto): AccordionCardOptions {
    const t = (k: string) => this.translate.instant(k);
    const text = this.draftFor(c).trim();
    const preview = text.length > SECTION_PREVIEW_LENGTH
      ? `${text.slice(0, SECTION_PREVIEW_LENGTH).trimEnd()}…`
      : text;
    // The server never moves a commentary past DRAFT, so `status` says nothing: what tells
    // apart the generated text from a checked one is whether a person has saved it.
    const statusLabel =
      this.isDirty(c)         ? t('REPORTING.DETAIL.SECTION.MODIFIED')
      : !text                 ? t('REPORTING.DETAIL.SECTION.TO_WRITE')
      : c.figuresChangedAfterReview ? t('REPORTING.DETAIL.COMMENTARY.STATUS.FIGURES_CHANGED')
      : this.isReviewed(c)    ? t('REPORTING.DETAIL.COMMENTARY.STATUS.REVIEWED')
      :                         t('REPORTING.DETAIL.COMMENTARY.STATUS.AUTO');
    return { title, subtitle: preview || undefined, icon, statusLabel };
  }

  /** A person has saved this commentary at least once: the server stamps `reviewedBy` on the
   *  first human save (the generated text has no author), `authoredBy` covers hand-written rows. */
  isReviewed(c: VarianceCommentaryDto): boolean {
    return c.reviewedBy != null || c.authoredBy != null;
  }

  // ── Per-line commentary accordions — same cards, same neutral look ──────

  /** Open/closed state of each catalogue line's card, keyed by `PlReportLineDto.id`. */
  private readonly lineOpen = signal<Record<number, boolean>>({});

  /** Same rule as `resetSectionAccordions`: on each load, open only the first line whose
   *  commentary is still empty. */
  private resetLineAccordions(): void {
    const firstEmpty = this.lineCommentaryVms()
      .find(vm => vm.commentary && !(vm.commentary.narrative ?? '').trim());
    this.lineOpen.set(firstEmpty ? { [firstEmpty.line.id]: true } : {});
  }

  isLineOpen(vm: LineCommentaryVm): boolean {
    return this.lineOpen()[vm.line.id] ?? false;
  }

  onLineOpenChange(vm: LineCommentaryVm, open: boolean): void {
    this.lineOpen.update(map => ({ ...map, [vm.line.id]: open }));
  }

  /** A line without a generated commentary (only listed with "Afficher toutes les lignes")
   *  has nothing to edit: its card is disabled and says so. */
  lineAccordionOptions(vm: LineCommentaryVm): AccordionCardOptions {
    const title = this.lineLabel(vm.line);
    if (!vm.commentary) {
      return { title, icon: 'notes', disabled: true,
               statusLabel: this.translate.instant('REPORTING.DETAIL.COMMENTARY.NO_COMMENTARY') };
    }
    return this.commentaryAccordionOptions(title, 'notes', vm.commentary);
  }

  // ── Action bar — status + permission gated (see class doc) ──────────────

  readonly status = computed<PlReportStatus | null>(() => this.report()?.status ?? null);

  /** Rule 2026-12-28: the month is still OPEN, its figures provisional (closed from this page). */
  readonly periodOpen = computed(() => this.period()?.status === 'OPEN');

  /** Submitting needs the month closed first (the server refuses it too). */
  readonly canSubmit = computed(() =>
    this.userStore.hasPermission('FACT_MANAGE_PL_REPORT') && !this.periodOpen()
    && ['DRAFT', 'AMENDMENT_REQUESTED'].includes(this.status() ?? ''));

  /** « Clôturer la période »: first workflow step while the month is OPEN (same right as before). */
  readonly canClosePeriod = computed(() =>
    this.userStore.hasPermission('FACT_MANAGE_COST') && this.periodOpen()
    && this.status() != null && this.status() !== 'SUPERSEDED');

  /** Date from which the month can be closed (« 01/01/2027 »), or null when it already can:
   *  the 1st of the next month (rule 2026-12-29, enforced by the server). */
  readonly closeAvailableFrom = computed<string | null>(() => {
    const p = this.period();
    if (!p) return null;
    const from = new Date(p.periodYear, p.periodMonth, 1);   // month index = next month
    if (new Date() >= from) return null;
    return from.toLocaleDateString(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR');
  });

  /** « Actualiser les chiffres »: a draft whose month is OPEN, rebuilt from today's data. */
  readonly canRefreshProvisional = computed(() =>
    this.userStore.hasPermission('FACT_MANAGE_PL_REPORT') && this.periodOpen()
    && ['DRAFT', 'AMENDMENT_REQUESTED'].includes(this.status() ?? ''));

  /** Rule 2026-12-30: submitting, endorsing and accepting take three different people (the server
   *  refuses it too). True when this step is the viewer's by right, but they did an earlier one. */
  readonly otherPersonNeeded = computed(() => {
    const me = this.userStore.user()?.userId;
    const r = this.report();
    if (me == null || !r) return false;
    if (r.status === 'SUBMITTED') {
      return this.userStore.hasPermission('FACT_ENDORSE_PL_REPORT') && r.submittedBy === me;
    }
    return r.status === 'CD_ENDORSED' && this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT')
      && (r.submittedBy === me || r.cdEndorsedBy === me);
  });

  readonly canEndorse = computed(() =>
    this.userStore.hasPermission('FACT_ENDORSE_PL_REPORT') && this.status() === 'SUBMITTED' && !this.otherPersonNeeded());

  readonly canAccept = computed(() =>
    this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT') && this.status() === 'CD_ENDORSED' && !this.otherPersonNeeded());

  readonly canRequestAmendment = computed(() =>
    (this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT') || this.userStore.hasPermission('FACT_ENDORSE_PL_REPORT'))
    && ['SUBMITTED', 'CD_ENDORSED'].includes(this.status() ?? ''));

  readonly canReopen = computed(() =>
    this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT') && this.status() === 'GROUP_ACCEPTED');

  /** « Nouvelle version » of a report still in the workflow (an accepted one goes through « Réouvrir »). */
  readonly canNewVersion = computed(() =>
    this.userStore.hasPermission('FACT_MANAGE_PL_REPORT')
    && ['DRAFT', 'AMENDMENT_REQUESTED', 'SUBMITTED', 'CD_ENDORSED'].includes(this.status() ?? ''));

  /** Custom values only change while the report is a draft (or sent back), rule 2026-12-25. */
  readonly figuresEditable = computed(() => ['DRAFT', 'AMENDMENT_REQUESTED'].includes(this.status() ?? ''));

  private readonly newVersionTpl = viewChild.required<TemplateRef<unknown>>('newVersionTpl');

  // ── « Clôturer la période » (rule 2026-12-28: from the report page) ──────

  private readonly closePeriodTpl = viewChild.required<TemplateRef<unknown>>('closePeriodTpl');
  /** The manual inputs of the close window (kept after a refused close of the same month). */
  readonly closeModel = new ClosePeriodModel();
  /** Cost lines still awaiting approval, named by a refused close (links to their invoice). */
  readonly closeBlockingLines = signal<PlCloseBlockingLine[]>([]);

  openClosePeriod(): void {
    const r = this.report();
    const p = this.period();
    if (!r || !p) return;
    if (this.closeModel.periodId !== p.id) this.closeModel.reset(p);
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t('REPORTING.CLOSE_PERIOD_TITLE'),
      icon:  'lock',
      body:  this.closePeriodTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: t('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: t('REPORTING.CLOSE_PERIOD'), variant: 'primary', icon: 'lock', action: ref => {
            ref.close();
            this.submitClosePeriod(r.id);
          } },
      ],
    });
  }

  private submitClosePeriod(reportId: number): void {
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    this.actionSaving.set(true);
    this.actionError.set(null);
    this.closeBlockingLines.set([]);
    this.reportSvc.closePeriod(reportId, this.closeModel.request()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.actionSaving.set(false);
        this.closeModel.periodId = null;
        this.toast.success(t('REPORTING.DETAIL.PERIOD_CLOSED_TOAST'));
        this.load(reportId);
      },
      error: (err: { status?: number; error?: { detail?: string; message?: string; blockingLines?: PlCloseBlockingLine[] } }) => {
        this.actionSaving.set(false);
        const blocking = err?.error?.blockingLines ?? [];
        this.closeBlockingLines.set(blocking);
        this.actionError.set(blocking.length
          ? t('REPORTING.CLOSE_BLOCKED', { count: blocking.length })
          : plErrorMessage(err, this.translate, 'REPORTING.CLOSE_PERIOD_ERROR'));
      },
    });
  }

  refreshProvisional(): void {
    const r = this.report();
    if (!r) return;
    const t = (k: string) => this.translate.instant(k);
    this.actionSaving.set(true);
    this.actionError.set(null);
    this.reportSvc.refreshProvisional(r.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.actionSaving.set(false);
        this.toast.success(t('REPORTING.DETAIL.PROVISIONAL_REFRESHED'));
        this.load(r.id);
      },
      error: (err: unknown) => {
        this.actionSaving.set(false);
        this.actionError.set(plErrorMessage(err, this.translate, 'REPORTING.DETAIL.ACTION_ERROR', { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' }));
      },
    });
  }

  /** A blocking line of a refused close: its cost invoice, in the cost module. */
  openBlockingInvoice(line: PlCloseBlockingLine): void {
    if (line.costInvoiceId == null) return;
    const url = this.router.url.split('?')[0];
    const base = url.includes('/reporting') ? url.slice(0, url.indexOf('/reporting')) : '';
    this.router.navigateByUrl(base + '/cost/' + line.costInvoiceId);
  }

  openNewVersionModal(): void {
    this.reasonText.set('');
    const ref = this.modals.open({
      minWidth: '360px',
      title: this.translate.instant('REPORTING.DETAIL.ACTIONS.NEW_VERSION'),
      size:  'md',
      body:  this.newVersionTpl(),
      buttons: [
        { label: this.translate.instant('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('REPORTING.DETAIL.NEW_VERSION.CONFIRM'),
          variant: 'primary',
          action: () => {
            const reason = this.reasonText().trim();
            if (!reason) return;
            ref.close();
            this.runAction(id => this.reportSvc.newVersion(id, reason));
          },
        },
      ],
    });
  }

  private runAction(call: (id: number) => { subscribe: (o: { next: (v: PlReportDto) => void; error: (e: unknown) => void }) => void }): void {
    const report = this.report();
    if (!report) return;
    const currentId = report.id;
    this.actionSaving.set(true);
    this.actionError.set(null);
    call(currentId).subscribe({
      next: (updated: PlReportDto) => {
        this.actionSaving.set(false);
        if (updated.id !== currentId) {
          // OPTION_1_VERSIONED reopen: the response is the NEW version — navigate to it.
          // The constructor's effect() picks up the new `id()` input and reloads.
          this.router.navigate(['..', updated.id], { relativeTo: this.route });
        } else {
          this.refresh();
        }
      },
      error: (err: unknown) => {
        this.actionSaving.set(false);
        this.actionError.set(plErrorMessage(err, this.translate, 'REPORTING.DETAIL.ACTION_ERROR',
          { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' }));
      },
    });
  }

  submit(): void  { this.runAction(id => this.reportSvc.submit(id)); }
  endorse(): void { this.runAction(id => this.reportSvc.endorse(id)); }
  accept(): void  { this.runAction(id => this.reportSvc.accept(id)); }

  // ── Request amendment — single-field reason modal ───────────────────────

  readonly reasonText = signal('');

  readonly reasonFieldOptions = computed<FormFieldOptions>(() => {
    this.translate.currentLang();
    return {
      type: 'textarea', rows: 3, maxLength: 500, fullWidth: true, required: true,
      label: this.translate.instant('REPORTING.DETAIL.ACTIONS.REASON_LABEL'),
    };
  });

  onReasonChange(value: string | number | null): void {
    this.reasonText.set(String(value ?? ''));
  }

  openRequestAmendmentModal(): void {
    this.reasonText.set('');
    const ref = this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: this.translate.instant('REPORTING.DETAIL.ACTIONS.REQUEST_AMENDMENT'),
      size:  'md',
      body:  this.reasonTpl(),
      buttons: [
        { label: this.translate.instant('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('REPORTING.DETAIL.CONFIRM'),
          variant: 'primary',
          action: () => {
            const reason = this.reasonText().trim();
            if (!reason) return;
            ref.close();
            this.runAction(id => this.reportSvc.requestAmendment(id, { reason }));
          },
        },
      ],
    });
  }

  // ── Reopen — method choice + rationale modal ────────────────────────────

  readonly reopenMethod = signal<ReopenMethod>('OPTION_1_VERSIONED');
  readonly reopenRationale = signal('');

  readonly reopenMethodOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    return [
      {
        value: 'OPTION_1_VERSIONED',
        label: this.translate.instant('REPORTING.DETAIL.REOPEN.OPTION_1_VERSIONED'),
      },
      {
        value: 'OPTION_2_CONSUMED',
        label: this.translate.instant('REPORTING.DETAIL.REOPEN.OPTION_2_CONSUMED'),
      },
    ];
  });

  readonly reopenRationaleFieldOptions = computed<FormFieldOptions>(() => {
    this.translate.currentLang();
    return {
      type: 'textarea', rows: 3, maxLength: 500, fullWidth: true, required: true,
      label: this.translate.instant('REPORTING.DETAIL.REOPEN.RATIONALE_LABEL'),
    };
  });

  onReopenMethodChange(value: string): void {
    this.reopenMethod.set(value as ReopenMethod);
  }

  onReopenRationaleChange(value: string | number | null): void {
    this.reopenRationale.set(String(value ?? ''));
  }

  openReopenModal(): void {
    this.reopenMethod.set('OPTION_1_VERSIONED');
    this.reopenRationale.set('');
    const ref = this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: this.translate.instant('REPORTING.DETAIL.ACTIONS.REOPEN'),
      size:  'md',
      body:  this.reopenTpl(),
      buttons: [
        { label: this.translate.instant('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('REPORTING.DETAIL.CONFIRM'),
          variant: 'primary',
          action: () => {
            const rationale = this.reopenRationale().trim();
            if (!rationale) return;
            ref.close();
            this.runAction(id => this.reportSvc.reopen(id, { method: this.reopenMethod(), rationale }));
          },
        },
      ],
    });
  }

  // ── Export ───────────────────────────────────────────────────────────────

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** With `responseType: 'blob'`, an error response body also arrives as a Blob (never
   *  pre-parsed JSON) — re-read it as text to extract the real `ProblemDetail.detail`.
   *  Same helper as `invoice-detail.component.ts`'s `readBlobError`. */
  private async readBlobError(err: unknown): Promise<string> {
    // A blob request gets its error body as a Blob: read it, then the same wording as everywhere
    // else (pl-error.ts: network, rights, 404, 500 + reference, business rule message).
    const status = (err as { status?: number } | null)?.status;
    const body = (err as { error?: unknown } | null)?.error;
    let parsed: unknown = undefined;
    if (body instanceof Blob) {
      try { parsed = JSON.parse(await body.text()); } catch { parsed = undefined; }
    }
    return plErrorMessage({ status, error: parsed }, this.translate, 'REPORTING.DETAIL.ACTION_ERROR',
      { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' });
  }

  /** Full 7-tab workbook export -- keyed by `PlPeriod.id` (via the joined `period()`), not
   *  `report.id`: backend `PlPeriodService.exportWorkbook`. The only export of the page
   *  (the 1-sheet Excel, PDF and "rates used" actions were removed on 2026-12-24). */
  private downloadWorkbook(version: WorkbookVersion): void {
    const period = this.period();
    if (!period) return;
    const busy = version === 'custom' ? this.isExportingCustomWorkbook : this.isExportingWorkbook;
    busy.set(true);
    this.actionError.set(null);
    this.periodSvc.exportWorkbook(period.id, version).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: blob => {
        busy.set(false);
        const suffix = version === 'custom' ? '_personnalise' : '';
        this.downloadBlob(blob, `P_L_Workbook_${period.periodYear}_${period.periodMonth}${suffix}.xlsx`);
      },
      error: (err: unknown) => {
        busy.set(false);
        this.readBlobError(err).then(msg => this.actionError.set(msg));
      },
    });
  }

  // ── Dates ──────────────────────────────────────────────────────────────────

  private formatDate(iso: string | null): string {
    if (!iso) return '—';
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return new Date(iso).toLocaleDateString(locale);
  }
}
