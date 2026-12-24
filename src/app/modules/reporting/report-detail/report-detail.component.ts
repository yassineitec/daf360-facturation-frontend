import {
  Component, DestroyRef, OnInit, TemplateRef, computed, effect, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AccordionCardComponent, BadgeOptions, BarChartComponent, ButtonComponent, DafCellDirective, DataTableComponent,
  DrawerComponent, FormFieldComponent, FormFieldOptions, MetricCardComponent, ModalService, PageComponent, PageHeaderComponent,
  ProgressBarComponent, RadioGroupComponent, RadioOption, SearchToolbarComponent, SectionCardComponent,
  SelectComponent, SelectOption, SkeletonComponent, TableColumn, TableConfig, TableRow, TabsComponent, tabParam,
} from '@khalilrebhiitec/daf360';
import type {
  AccordionCardOptions, BarChartBar, BarChartOptions, BreadcrumbItem, ButtonOptions, DrawerConfig, FilterField, FilterResult,
  MetricCardOptions, MetricDelta, PageHeaderBadge, ProgressBarOptions, SearchToolbarFilterConfig, TabItem,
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
import { VarianceCommentaryService } from '../variance-commentary.service';
import { PlTemplateGridComponent } from '../pl-template-grid/pl-template-grid.component';
import { ToastService } from '../../../core/toast.service';
import {
  PlPeriodDto, PlReportDto, PlReportLineDto, PlReportStatus, PlTemplateRowDto,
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

/** `daf-filter` renders a select as `string[]` internally and emits a scalar — normalise both. */
function asFilterValue(result: FilterResult, key: string): string {
  const v = result[key];
  if (Array.isArray(v)) return (v[0] as string) ?? '';
  return typeof v === 'string' ? v : '';
}

function asText(result: FilterResult, key: string): string {
  const v = result[key];
  return typeof v === 'string' ? v : '';
}

/** Recap "Écart" filter values. */
type VarianceFilter = '' | 'over' | 'under' | 'no-budget';

interface LineCommentaryVm {
  line: PlReportLineDto;
  commentary: VarianceCommentaryDto | null;
}

type ReportTab = 'overview' | 'template' | 'recap' | 'commentaires' | 'reserve';
type CommentaryTab = 'lines' | 'sections';

interface KpiTile {
  label: string;
  value: string;
  delta: MetricDelta | null;
  options: MetricCardOptions;
}

/** One key/value row of the left details panel (`.dp-row`). `ok` paints it as a done state. */
interface DetailRow {
  label: string;
  value: string;
  ok?: boolean;
}

/** One step of the workflow tile: done (date known), current (where the report sits), todo. */
interface WorkflowStep {
  label: string;
  date: string | null;
  state: 'done' | 'current' | 'todo';
}

/** Position of each status on the F.08 path; AMENDMENT_REQUESTED sits back at the draft step. */
const WORKFLOW_POSITION: Record<PlReportStatus, number> = {
  DRAFT:               0,
  AMENDMENT_REQUESTED: 0,
  SUBMITTED:           1,
  CD_ENDORSED:         2,
  GROUP_ACCEPTED:      3,
  SUPERSEDED:          3,
};

// ── Vue générale : les sections de la feuille « Template » ──────────────────────────────────
//
// Une section = une cellule fusionnée de la colonne B du classeur (B4:B9, B11:B45, B47:B54,
// B56:B63, + « Cash-in » ligne 65). Un groupe = une cellule fusionnée de la colonne D (ou la
// colonne C « 3D party » pour Invoiced / WIP), ses lignes = les lignes Excel qu'elle couvre.
// Une ligne que le serveur ne renvoie pas (9, 49, 50, 62, 63 : jamais calculées) est ignorée.

/**
 * Les 7 chiffres clés — D15, D24, D29, D38, D40, D42, D65 du classeur : les graphiques de la Vue
 * générale, et les KPI du haut sauf les encaissements (`kpi: false`). `pct` : EBITDA %, recalculé
 * par mois comme le serveur (EBITDA / CA brut 2). `chart` : proposé dans le graphique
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


type TplSectionId = 'kpis' | 'income' | 'assets' | 'liabilities' | 'cash';

/**
 * How a group of the sheet reads in the statement:
 * - `group` — a header (the column-D label, collapsible) with its lines indented under it;
 * - `lead`  — the group's first row IS its total (« Total Receivables »), the « of which » rows
 *             indented under it (balance sheet);
 * - `total` — a cascade subtotal (GR1, GR2, Net Revenue, Total Costs, EBITDA): a coloured band;
 * - `line`  — a lone row outside any group (Normalization).
 */
type TplGroupKind = 'group' | 'lead' | 'total' | 'line';

interface TplGroupDef {
  /** Suffixe i18n `REPORTING.DETAIL.SECTIONS.GROUP.<key>` (titre d'en-tête de groupe). */
  key: string;
  kind: TplGroupKind;
  rows: number[];
}

interface TplSectionDef {
  id: TplSectionId;
  icon: string;
  /** `tiles`: a few headline figures (KPIs, cash-in); `statement`: the P&L / balance table. */
  layout: 'tiles' | 'statement';
  groups: TplGroupDef[];
}

const TEMPLATE_SECTIONS: TplSectionDef[] = [
  { id: 'kpis', icon: 'speed', layout: 'tiles', groups: [
    { key: 'KPIS', kind: 'line', rows: [4, 5, 6, 7, 8] },
  ] },
  { id: 'income', icon: 'receipt_long', layout: 'statement', groups: [
    { key: 'THIRD_PARTY',   kind: 'group', rows: [11, 12, 13] },
    { key: 'GR1',           kind: 'total', rows: [15] },
    { key: 'INTERNAL_COGS', kind: 'group', rows: [17, 18, 19, 20] },
    { key: 'NORMALIZATION', kind: 'line',  rows: [22] },
    { key: 'GR2',           kind: 'total', rows: [24] },
    { key: 'EXTERNAL_COGS', kind: 'group', rows: [26, 27] },
    { key: 'NET_REVENUE',   kind: 'total', rows: [29] },
    { key: 'SALARY',        kind: 'group', rows: [31, 32] },
    { key: 'OTHER_COSTS',   kind: 'group', rows: [34, 35, 36] },
    { key: 'TOTAL_COSTS',   kind: 'total', rows: [38] },
    { key: 'EBITDA',        kind: 'total', rows: [40, 42] },
    { key: 'EXTRAORDINARY', kind: 'group', rows: [44, 45] },
  ] },
  { id: 'assets', icon: 'account_balance', layout: 'statement', groups: [
    { key: 'RECEIVABLES', kind: 'lead', rows: [47, 48, 49, 50] },
    { key: 'WIP',         kind: 'lead', rows: [52, 53, 54] },
  ] },
  { id: 'liabilities', icon: 'request_quote', layout: 'statement', groups: [
    { key: 'PAYABLES',   kind: 'lead', rows: [56, 57, 58, 59] },
    { key: 'TO_RECEIVE', kind: 'lead', rows: [61, 62, 63] },
  ] },
  // `point_of_sale`, never `savings` (the piggy bank is banned from the app).
  { id: 'cash', icon: 'point_of_sale', layout: 'tiles', groups: [
    { key: 'CASH_IN', kind: 'line', rows: [65] },
  ] },
];

/** One formatted figure of a row: the month's value, the YTD and their signs. */
interface StmtFigure {
  month: string;
  ytd: string;
  negative: boolean;
  negativeYtd: boolean;
}

/** One row of the statement table. */
type StmtRowVm =
  | ({ kind: 'header'; key: string; label: string; open: boolean; count: number })
  | ({ kind: 'line'; key: string; label: string; indent: boolean; strong: boolean } & StmtFigure)
  | ({ kind: 'total'; key: string; label: string; grand: boolean; extra: string | null } & StmtFigure);

/** One headline tile (KPIs, cash-in). */
interface StatTileVm {
  key: string;
  label: string;
  month: string;
  ytd: string;
  negative: boolean;
}

interface TplSectionVm {
  id: TplSectionId;
  layout: 'tiles' | 'statement';
  rows: StmtRowVm[];
  tiles: StatTileVm[];
}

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
    SearchToolbarComponent, DrawerComponent, SelectComponent, SkeletonComponent,
    PageGuideComponent, PlTemplateGridComponent,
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

    /* ══ Vue générale : état financier (compte de résultat, bilan) et tuiles (KPI, cash-in) ══ */
    .stmt-wrap { overflow-x: auto; }
    .stmt {
      width:           100%;
      border-collapse: separate;
      border-spacing:  0;
      font-size:       13px;
      font-variant-numeric: tabular-nums;
    }
    .stmt__th {
      padding:        0 12px 10px;
      font-size:      10px;
      font-weight:    800;
      letter-spacing: .12em;
      text-transform: uppercase;
      text-align:     right;
      white-space:    nowrap;
      color:          var(--color-on-surface-variant, #44474c);
      border-bottom:  2px solid var(--color-outline-variant, #c5c6cd);
    }
    .stmt__th--label  { text-align: left; padding-left: 4px; width: 50%; }
    .stmt td, .stmt th[scope='row'] {
      padding:       9px 12px;
      border-bottom: 1px solid color-mix(in srgb, var(--color-outline-variant, #c5c6cd) 45%, transparent);
    }
    .stmt__label {
      text-align:  left;
      font-weight: 500;
      color:       var(--color-on-surface, #191c1e);
      padding-left: 4px !important;
    }
    .stmt__label--indent { padding-left: 30px !important; font-weight: 400; color: var(--color-on-surface-variant, #44474c); }
    .stmt__num {
      text-align:  right;
      white-space: nowrap;
      font-weight: 600;
      color:       var(--color-on-surface, #191c1e);
    }
    .stmt__num--ytd { font-weight: 500; color: var(--color-on-surface-variant, #44474c); }
    .stmt__line:hover td, .stmt__line:hover th { background: var(--color-surface-container-low, #f2f4f6); }
    .stmt__line--strong .stmt__label, .stmt__line--strong .stmt__num { font-weight: 700; color: var(--color-on-surface, #191c1e); }

    /* En-tête de groupe (colonne D du classeur), repliable. */
    .stmt__group th {
      padding:       14px 0 4px;
      text-align:    left;
      border-bottom: 1px solid color-mix(in srgb, var(--color-outline-variant, #c5c6cd) 45%, transparent);
    }
    .stmt__toggle {
      display:        inline-flex;
      align-items:    center;
      gap:            4px;
      padding:        2px 6px 2px 0;
      border-radius:  6px;
      font-size:      11px;
      font-weight:    800;
      letter-spacing: .1em;
      text-transform: uppercase;
      color:          var(--color-on-surface-variant, #44474c);
      cursor:         pointer;
    }
    .stmt__toggle:hover { color: var(--color-on-surface, #191c1e); }
    .stmt__toggle:focus-visible { outline: 2px solid var(--color-primary, #1d2b3e); outline-offset: 2px; }
    .stmt__chevron { font-size: 18px; transition: transform .15s; }
    .stmt__chevron--closed { transform: rotate(-90deg); }
    @media (prefers-reduced-motion: reduce) { .stmt__chevron { transition: none; } }
    .stmt__count { margin-left: 4px; font-weight: 600; letter-spacing: 0; text-transform: none; }

    /* Sous-totaux de la cascade : bandeau teinté ; EBITDA : bandeau plein. */
    .stmt__total td, .stmt__total th {
      background:    color-mix(in srgb, var(--color-tertiary, #00c1ad) 9%, transparent);
      border-top:    1px solid color-mix(in srgb, var(--color-tertiary, #00c1ad) 35%, transparent);
      border-bottom: 1px solid color-mix(in srgb, var(--color-tertiary, #00c1ad) 35%, transparent);
    }
    .stmt__total .stmt__label, .stmt__total .stmt__num { font-weight: 800; color: var(--color-on-surface, #191c1e); }
    .stmt__total .stmt__num--ytd { font-weight: 700; }
    .stmt__total--grand td, .stmt__total--grand th {
      background: var(--color-primary, #1d2b3e);
      border-color: var(--color-primary, #1d2b3e);
    }
    .stmt__total--grand .stmt__label, .stmt__total--grand .stmt__num { color: #fff; font-size: 14px; }
    /* Négatif sur le bandeau sombre : rouge clair lisible (et non le rouge de .stmt-neg). */
    .stmt__total--grand .stmt-neg { color: #ffb4ab !important; }
    .stmt__total td:first-child, .stmt__total th:first-child { border-radius: 8px 0 0 8px; }
    .stmt__total td:last-child { border-radius: 0 8px 8px 0; }
    .stmt__chip {
      display:       inline-block;
      margin-left:   8px;
      padding:       1px 8px;
      border-radius: 999px;
      font-size:     11px;
      font-weight:   700;
      background:    rgba(255, 255, 255, .18);
    }

    .stmt-neg { color: var(--color-danger, #ba1a1a) !important; }

    @media (max-width: 720px) {
      .stmt__th--label { width: auto; }
    }

    /* Tuiles : indicateurs opérationnels, encaissements. */
    .stat-grid {
      display:               grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap:                   1rem;
    }
    .stat {
      display:        flex;
      flex-direction: column;
      gap:            4px;
      padding:        16px 18px;
      border-radius:  12px;
      background:     var(--color-surface-container-low, #f2f4f6);
    }
    .stat__label {
      font-size:      10px;
      font-weight:    800;
      letter-spacing: .12em;
      text-transform: uppercase;
      color:          var(--color-on-surface-variant, #44474c);
    }
    .stat__value {
      font-size:   22px;
      font-weight: 800;
      line-height: 1.2;
      color:       var(--color-on-surface, #191c1e);
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }
    .stat__ytd { font-size: 11px; color: var(--color-on-surface-variant, #44474c); }

    /* ══ Tiroir « Activité » : étapes verticales reliées par un trait ══ */
    .step {
      position:    relative;
      display:     flex;
      gap:         10px;
      align-items: flex-start;
      padding-bottom: 10px;
    }
    .step:last-child { padding-bottom: 0; }
    .step::before {
      content:    '';
      position:   absolute;
      left:       5px;
      top:        14px;
      bottom:     -2px;
      width:      2px;
      background: var(--color-outline-variant, #c5c6cd);
    }
    .step:last-child::before { display: none; }
    .step--done::before { background: var(--color-tertiary, #00c1ad); }
    .step__dot {
      position:      relative;
      z-index:       1;
      width:         12px;
      height:        12px;
      margin-top:    2px;
      border-radius: 50%;
      border:        2px solid var(--color-outline, #75777d);
      background:    var(--color-surface, #fff);
      flex-shrink:   0;
    }
    .step--done .step__dot    { border-color: var(--color-tertiary, #00c1ad); background: var(--color-tertiary, #00c1ad); }
    .step--current .step__dot { border-color: var(--color-tertiary, #00c1ad); box-shadow: 0 0 0 3px rgba(0, 193, 173, .2); }
    .step__label { font-size: 12.5px; font-weight: 600; color: var(--color-on-surface, #191c1e); }
    .step--todo .step__label { font-weight: 500; color: var(--color-on-surface-variant, #44474c); }
    .step__date  { font-size: 11px; color: var(--color-on-surface-variant, #44474c); }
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

  private readonly reasonTpl  = viewChild.required<TemplateRef<unknown>>('reasonTpl');
  private readonly reopenTpl  = viewChild.required<TemplateRef<unknown>>('reopenTpl');

  id = input<string>();

  // ── Data ─────────────────────────────────────────────────────────────────
  report       = signal<PlReportDto | null>(null);
  lines        = signal<PlReportLineDto[]>([]);
  period       = signal<PlPeriodDto | null>(null);
  commentaries = signal<VarianceCommentaryDto[]>([]);

  loading     = signal(false);
  error       = signal<string | null>(null);
  actionError = signal<string | null>(null);
  actionSaving = signal(false);
  isExportingWorkbook = signal(false);
  isExportingCustomWorkbook = signal(false);

  // ── « Excel personnalisé » : grille du Template, lazy-loaded on first switch to « Personnalisée » ──
  private templateGridLoadedFor: number | null = null;
  readonly templateGrid      = signal<TemplateGridDto | null>(null);
  readonly isLoadingGrid     = signal(false);
  readonly gridError         = signal<string | null>(null);
  readonly savingGrid        = signal(false);
  readonly gridDirty         = signal(false);
  private readonly templateGridCmp = viewChild(PlTemplateGridComponent);

  // ── Workbook Template rows -- lazy-loaded when the tab first opens, per report id ──────────
  private templateLoadedFor: number | null = null;
  isLoadingTemplate = signal(false);
  templateRows      = signal<PlTemplateRowDto[]>([]);
  templateError     = signal(false);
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
      if (rawId != null && rawId !== '' && !Number.isNaN(numId)) this.load(numId);
    });

    // Template rows: fetched with the report (once per report id -- a versioned reopen navigates
    // to a new id on the same component). The KPIs and the overview's sections are built from
    // them, the Template tab shows them as a table.
    effect(() => {
      const id = this.report()?.id;
      if (id == null || id === this.templateLoadedFor) return;
      untracked(() => this.loadTemplate(id));
    });

    // « Personnalisée » grid: fetched the first time that mode is shown for a given report.
    effect(() => {
      const id = this.report()?.id;
      if (this.activeTab() !== 'template' || this.templateMode() !== 'custom'
          || id == null || id === this.templateGridLoadedFor) return;
      untracked(() => this.loadTemplateGrid(id));
    });
  }

  private loadTemplateGrid(reportId: number): void {
    this.templateGridLoadedFor = reportId;
    this.isLoadingGrid.set(true);
    this.gridError.set(null);
    this.reportSvc.getTemplateGrid(reportId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: grid => {
        this.templateGrid.set(grid);
        this.isLoadingGrid.set(false);
      },
      error: () => {
        this.templateGridLoadedFor = null;
        this.templateGrid.set(null);
        this.gridError.set(this.translate.instant('REPORTING.DETAIL.TEMPLATE_CUSTOM.LOAD_ERROR'));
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
      },
      error: (e: { status?: number; error?: { detail?: string; message?: string } }) => {
        this.savingGrid.set(false);
        this.gridError.set(e?.error?.detail ?? e?.error?.message
          ?? this.translate.instant('REPORTING.DETAIL.TEMPLATE_CUSTOM.SAVE_ERROR'));
      },
    });
  }

  saveTemplateGrid(): void { this.templateGridCmp()?.emitSave(); }

  discardTemplateGrid(): void {
    this.templateGridCmp()?.discard();
    this.gridError.set(null);
  }

  private loadTemplate(reportId: number): void {
    this.templateLoadedFor = reportId;
    this.isLoadingTemplate.set(true);
    this.templateError.set(false);
    this.reportSvc.getTemplate(reportId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: view => {
        this.templateRows.set(view.rows);
        this.isLoadingTemplate.set(false);
      },
      error: () => {
        this.templateLoadedFor = null;
        this.templateRows.set([]);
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
    this.loading.set(true);
    this.error.set(null);
    this.actionError.set(null);
    this.reportSvc.getReport(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: detail => {
        this.report.set(detail.report);
        this.lines.set(detail.lines);
        this.loading.set(false);
        this.loadSecondary(detail.report);
      },
      error: () => {
        this.error.set(this.translate.instant('REPORTING.DETAIL.LOAD_ERROR'));
        this.loading.set(false);
      },
    });
  }

  /** `PlPeriodDto` (for `ebitda`/`revenueLocal`) and the commentary rows load in parallel,
   *  once the report (and therefore its `plPeriodId`) is known. */
  private loadSecondary(report: PlReportDto): void {
    forkJoin({
      period:       this.periodSvc.getPeriod(report.plPeriodId),
      commentaries: this.commentarySvc.getByReport(report.id),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ period, commentaries }) => {
        this.period.set(period);
        this.commentaries.set(commentaries);
        this.resetSectionAccordions();
        this.resetLineAccordions();
      },
      error: () => {
        this.actionError.set(this.translate.instant('REPORTING.DETAIL.SECONDARY_LOAD_ERROR'));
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
    return [{
      label:   this.translate.instant(`REPORTING.REPORT_STATUS.${r.status}`),
      variant: REPORT_STATUS_VARIANT[r.status] ?? 'neutral',
      dot:     true,
    }];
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

  private formatVariancePct(v: number | null): string {
    if (v == null) return '—';
    const sign = v > 0 ? '+' : '';
    return `${sign}${v.toFixed(2)}%`;
  }

  /** Lines pre-sorted by `sortOrder` per the DTO contract — re-sorted defensively here since
   *  nothing enforces that order survives a future `commentaries.update` re-assignment. */
  private readonly sortedLines = computed(() => [...this.lines()].sort((a, b) => a.sortOrder - b.sortOrder));

  readonly recapColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Sorted on the raw figures (`_source`), not on the formatted strings — same pattern as
    // the affaire page's TS table.
    const src = (row: TableRow) => row['_source'] as PlReportLineDto;
    return [
      { key: 'label',    label: t('REPORTING.DETAIL.RECAP.LINE'),     type: 'text', sortable: true,
        sortAccessor: row => src(row).sortOrder },
      { key: 'amount',   label: t('REPORTING.DETAIL.RECAP.ACTUAL'),   type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).amountLocal },
      { key: 'budget',   label: t('REPORTING.DETAIL.RECAP.BUDGET'),   type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).budgetAmountLocal },
      { key: 'variance', label: t('REPORTING.DETAIL.RECAP.VARIANCE'), type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).variancePct },
    ];
  });

  // ── Template table — the workbook's own rows, labels and signs, month + YTD ──

  readonly templateColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const month = this.report()?.periodMonth;
    const year = this.report()?.periodYear;
    const monthLabel = month && year
      ? new Date(year, month - 1, 1).toLocaleDateString(this.translate.currentLang() || 'fr', { month: 'long', year: 'numeric' })
      : t('REPORTING.DETAIL.TEMPLATE.MONTH');
    return [
      { key: 'label', label: t('REPORTING.DETAIL.TEMPLATE.LINE'),  type: 'custom' },
      { key: 'month', label: monthLabel,                            type: 'custom', align: 'right' },
      { key: 'ytd',   label: t('REPORTING.DETAIL.TEMPLATE.YTD'),   type: 'custom', align: 'right' },
    ];
  });

  private formatTemplateValue(row: PlTemplateRowDto, v: number | null): string {
    if (v == null) return '—';
    if (row.style === 'PERCENT') return `${v.toFixed(1)}%`;
    // Average FTE is a headcount, not money: no currency, decimals only when it has some.
    if (row.style === 'COUNT') return Number.isInteger(v) ? String(v) : v.toFixed(2);
    if (row.style === 'BALANCE') return this.money(v, this.periodStockAt());
    return this.money(v);
  }

  /** YTD d'une ligne de flux : chaque mois converti à son propre taux moyen puis additionné, comme
   *  le P&L ; sans détail mensuel (ancien serveur), au taux du mois de la période. */
  private formatTemplateYtd(row: PlTemplateRowDto): string {
    const v = row.ytd;
    const months = row.monthly;
    const y = this.period()?.periodYear ?? this.report()?.periodYear;
    if (v == null || row.style === 'PERCENT' || row.style === 'COUNT' || row.style === 'BALANCE'
        || !months?.length || !y) {
      return this.formatTemplateValue(row, v);
    }
    const target = this.displaySvc.selectedCurrency();
    const sum = sumInCurrency(this.rates, target, months
      .map((amount, i) => ({ amount: amount ?? 0, currency: this.reportingCurrency(),
                             at: `${y}-${String(i + 1).padStart(2, '0')}` }))
      .filter(m => m.amount !== 0));
    return this.currency.transform(sum.amount, target, undefined, sum.approximate);
  }

  readonly templateTableRows = computed<TableRow[]>(() => this.templateRows().map(row => ({
    id:     row.excelRow,
    label:  row.label,
    month:  this.formatTemplateValue(row, row.month),
    ytd:    this.formatTemplateYtd(row),
    _strong: row.style === 'SUBTOTAL' || row.style === 'TOTAL',
    _total:  row.style === 'TOTAL',
    _negative: (row.month ?? 0) < 0,
    _negativeYtd: (row.ytd ?? 0) < 0,
  })));

  readonly templateConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    loading:      this.isLoadingTemplate(),
    skeletonRows: 22,
    emptyMessage: this.translate.instant(this.templateError()
      ? 'REPORTING.DETAIL.TEMPLATE.LOAD_ERROR'
      : 'REPORTING.EMPTY'),
  }));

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
  recapVariance  = signal<VarianceFilter>('');
  recapAmountMin = signal('');
  recapAmountMax = signal('');

  readonly recapFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [{
      name:    'variance',
      label:   t('REPORTING.DETAIL.TOOLBAR.VARIANCE'),
      type:    'select',
      options: [
        { value: 'over',      label: t('REPORTING.DETAIL.TOOLBAR.VARIANCE_OVER') },
        { value: 'under',     label: t('REPORTING.DETAIL.TOOLBAR.VARIANCE_UNDER') },
        { value: 'no-budget', label: t('REPORTING.DETAIL.TOOLBAR.NO_BUDGET') },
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
      variance:  this.recapVariance() ? [this.recapVariance()] : [],
      amountMin: this.recapAmountMin(),
      amountMax: this.recapAmountMax(),
    },
  }));

  onRecapFilterApply(result: FilterResult): void {
    this.recapVariance.set(asFilterValue(result, 'variance') as VarianceFilter);
    this.recapAmountMin.set(asText(result, 'amountMin'));
    this.recapAmountMax.set(asText(result, 'amountMax'));
  }

  onRecapFilterReset(): void {
    this.recapVariance.set('');
    this.recapAmountMin.set('');
    this.recapAmountMax.set('');
  }

  private readonly filteredLines = computed(() => {
    const q = this.recapSearch().trim().toLowerCase(), variance = this.recapVariance();
    const min = parseAmount(this.recapAmountMin()), max = parseAmount(this.recapAmountMax());
    return this.sortedLines().filter(l =>
      (variance !== 'over'      || (l.variancePct ?? 0) > 0) &&
      (variance !== 'under'     || (l.variancePct ?? 0) < 0) &&
      (variance !== 'no-budget' || l.budgetAmountLocal == null) &&
      inAmountRange(l.amountLocal, min, max) &&
      (!q || `${l.catalogueLineLabelFr} ${l.catalogueLineCode}`.toLowerCase().includes(q)));
  });

  readonly recapRows = computed<TableRow[]>(() => this.filteredLines().map(line => ({
    id:       line.id,
    label:    line.catalogueLineLabelFr,
    amount:   this.money(line.amountLocal),
    budget:   line.budgetAmountLocal != null ? this.money(line.budgetAmountLocal) : '—',
    variance: this.formatVariancePct(line.variancePct),
    _source:  line,
  })));

  /** Same table setup as the affaire page's TS tab: `tableTools` brings resizable columns
   *  and rows, the column picker, the reset button and a stable `rowId`. */
  readonly recapConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    loading:      this.loading(),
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
   * month value for the report month, its `monthly[m-1]` otherwise. EBITDA % is recomputed per
   * month from EBITDA / CA brut 2, like the server. Null = not computed / no data.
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
      if (m === ym.month) return byRow.get(def.row)?.month ?? null;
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
   *  average. Kept in the address (`?cmp=`). */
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

  // Empty list until the report is known: `tabParam` only validates a non-empty list, so a
  // shared `?cmp=m11` survives the load instead of falling back to « none » meanwhile.
  compareWith = tabParam<CompareId>(
    computed(() => this.reportYm() ? this.compareOptions().map(o => o.value as CompareId) : []),
    'none', { param: 'cmp' });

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
      return {
        // Short label (« CA brut 1 ») so the 7 cards hold on one row.
        label: this.translate.instant(`REPORTING.DETAIL.SUMMARY.SHORT.${def.key}`),
        value: loading && !r ? '…' : r ? this.accounting(this.formatTemplateValue(r, r.month), neg && !def.pct) : '—',
        delta: d ? { value: `${d.rel ?? d.abs} vs ${cmpLabel}`, direction: d.trend === 'flat' ? 'neutral' : d.trend } : null,
        options: neg
          ? { icon: def.icon, iconColor: 'text-danger', iconBg: 'bg-danger/10', valueColor: 'text-danger' }
          : { icon: def.icon, ...TONES[def.tone] },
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

  // ── Vue générale : sections du classeur (colonne B), groupes (colonne D) en cartes ──

  /** Section shown in the overview's pill bar (`?section=`), Income Statement first. */
  overviewSection = tabParam<TplSectionId>(TEMPLATE_SECTIONS.map(s => s.id), 'income', { param: 'section' });

  readonly overviewSectionTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    return TEMPLATE_SECTIONS.map(s => ({
      id: s.id, icon: s.icon, label: this.translate.instant(`REPORTING.DETAIL.SECTIONS.${s.id.toUpperCase()}`),
    }));
  });

  /** Collapsed statement groups (`<section>.<group>` keys) — all open by default. */
  private readonly collapsedGroups = signal<ReadonlySet<string>>(new Set());

  toggleGroup(key: string): void {
    this.collapsedGroups.update(set => {
      const next = new Set(set);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  /** A Template row's label in the UI language (`SECTIONS.ROW.<excelRow>`), the server's
   *  English workbook label when no translation exists. */
  private rowLabel(r: PlTemplateRowDto): string {
    const key = `REPORTING.DETAIL.SECTIONS.ROW.${r.excelRow}`;
    const t = this.translate.instant(key);
    return t && t !== key ? t : r.label;
  }

  /** Excel's accounting format: a negative amount in parentheses, without its minus sign. */
  private accounting(formatted: string, negative: boolean): string {
    if (!negative) return formatted;
    const unsigned = formatted.replace(/[-−‐]/, '').trim();
    return `(${unsigned})`;
  }

  private figure(r: PlTemplateRowDto): StmtFigure {
    const money = r.style !== 'PERCENT' && r.style !== 'COUNT';
    const negative = (r.month ?? 0) < 0;
    const negativeYtd = (r.ytd ?? 0) < 0;
    return {
      month: this.accounting(this.formatTemplateValue(r, r.month), money && negative),
      ytd:   this.accounting(this.formatTemplateYtd(r), money && negativeYtd),
      negative, negativeYtd,
    };
  }

  /** Every section as a statement table (or headline tiles), formatted like the Template tab.
   *  Rows the server did not send are skipped; a group left without rows disappears. */
  readonly overviewSections = computed<TplSectionVm[]>(() => {
    this.translate.currentLang();
    const byRow = this.templateByRow();
    const collapsed = this.collapsedGroups();
    const t = (k: string) => this.translate.instant(k);

    return TEMPLATE_SECTIONS.map(s => {
      const present = (rows: number[]) =>
        rows.map(n => byRow.get(n)).filter((r): r is PlTemplateRowDto => !!r);

      if (s.layout === 'tiles') {
        const tiles = s.groups.flatMap(g => present(g.rows)).map(r => ({
          key: String(r.excelRow),
          label: this.rowLabel(r),
          month: this.formatTemplateValue(r, r.month),
          ytd: this.formatTemplateYtd(r),
          negative: (r.month ?? 0) < 0,
        }));
        return { id: s.id, layout: s.layout, rows: [], tiles };
      }

      const rows: StmtRowVm[] = [];
      for (const g of s.groups) {
        const lines = present(g.rows);
        if (!lines.length) continue;
        const key = `${s.id}.${g.key}`;

        if (g.kind === 'total') {
          // EBITDA's band carries EBITDA % (row 42) as a chip instead of a row of its own.
          const [main, pct] = lines;
          rows.push({
            kind: 'total', key, label: this.rowLabel(main), grand: g.key === 'EBITDA',
            extra: pct ? this.formatTemplateValue(pct, pct.month) : null,
            ...this.figure(main),
          });
        } else if (g.kind === 'line') {
          for (const r of lines) {
            rows.push({ kind: 'line', key: `${key}.${r.excelRow}`, label: this.rowLabel(r),
                        indent: false, strong: false, ...this.figure(r) });
          }
        } else if (g.kind === 'lead') {
          // The group's own total first, in bold; its « of which » rows indented below.
          const [lead, ...rest] = lines;
          rows.push({ kind: 'line', key: `${key}.${lead.excelRow}`, label: this.rowLabel(lead),
                      indent: false, strong: true, ...this.figure(lead) });
          for (const r of rest) {
            rows.push({ kind: 'line', key: `${key}.${r.excelRow}`, label: this.rowLabel(r),
                        indent: true, strong: false, ...this.figure(r) });
          }
        } else {
          const open = !collapsed.has(key);
          rows.push({ kind: 'header', key, label: t(`REPORTING.DETAIL.SECTIONS.GROUP.${g.key}`),
                      open, count: lines.length });
          if (open) {
            for (const r of lines) {
              rows.push({ kind: 'line', key: `${key}.${r.excelRow}`, label: this.rowLabel(r),
                          indent: true, strong: false, ...this.figure(r) });
            }
          }
        }
      }
      return { id: s.id, layout: s.layout, rows, tiles: [] };
    });
  });

  /** Column headings of the statement: « Déc. 2026 » / « Cumul 2026 ». */
  readonly statementColumns = computed(() => {
    this.translate.currentLang();
    const r = this.report();
    if (!r) return { month: '', ytd: '' };
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const m = new Date(r.periodYear, r.periodMonth - 1, 1).toLocaleDateString(locale, { month: 'short', year: 'numeric' });
    return {
      month: m.charAt(0).toUpperCase() + m.slice(1),
      ytd:   this.translate.instant('REPORTING.DETAIL.SECTIONS.YTD_YEAR', { year: r.periodYear }),
    };
  });

  readonly activeOverviewSection = computed(() =>
    this.overviewSections().find(s => s.id === this.overviewSection()) ?? null);

  /** The open section's name — the statement table's `<caption>` (screen readers). */
  readonly activeSectionLabel = computed(() =>
    this.overviewSectionTabs().find(t => t.id === this.overviewSection())?.label ?? '');

  /** « Décembre 2026 » — the month the section cards' main values belong to. */
  readonly overviewMonthLabel = computed(() => {
    this.translate.currentLang();
    const r = this.report();
    if (!r) return '';
    const s = new Date(r.periodYear, r.periodMonth - 1, 1).toLocaleDateString(
      this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR', { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  });

  // ── Drawer « Activité » : avancement du workflow + commentaires rédigés ──

  readonly activityOpen = signal(false);

  readonly activityConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('REPORTING.DETAIL.ACTIVITY.TITLE'),
      icon:       'timeline',
      side:       'right',
      width:      '400px',
      showToggle: false,
      closeLabel: this.translate.instant('REPORTING.DETAIL.CLOSE'),
    };
  });

  /** « Voir les commentaires » from the drawer: the tab opens behind, the drawer gets out of the way. */
  goToCommentaries(): void {
    this.activityOpen.set(false);
    this.activeTab.set('commentaires');
  }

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
      // « Réserve » : le classeur par sections (ex-Vue générale), gardé tel quel en attendant
      // sa fusion avec la grille « Personnalisée ».
      { id: 'reserve',      label: t('REPORTING.DETAIL.TABS.RESERVE') },
    ];
  });

  /** `tabParam` and not a bare signal: a link to one tab can be shared and survives a reload. */
  activeTab = tabParam<ReportTab>(computed(() => this.tabs().map(t => t.id as ReportTab)), 'overview');

  /** Template tab: « Système » (the read-only view above, unchanged) or « Personnalisée »
   *  (Excel-like grid with overrides of closed months). Own URL key (`?tpl=`). */
  readonly templateModeTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'system', icon: 'lock',      label: t('REPORTING.DETAIL.TEMPLATE_CUSTOM.MODE_SYSTEM') },
      { id: 'custom', icon: 'edit_note', label: t('REPORTING.DETAIL.TEMPLATE_CUSTOM.MODE_CUSTOM') },
    ];
  });

  templateMode = tabParam<'system' | 'custom'>(['system', 'custom'], 'system', { param: 'tpl' });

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

  readonly workflowSteps = computed<WorkflowStep[]>(() => {
    const r = this.report();
    if (!r) return [];
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const pos = WORKFLOW_POSITION[r.status] ?? 0;
    const accepted = r.status === 'GROUP_ACCEPTED' || r.status === 'SUPERSEDED';
    const steps: [string, string | null][] = [
      ['REPORTING.DETAIL.OVERVIEW.STEP.DRAFT',    r.createdAt],
      ['REPORTING.DETAIL.OVERVIEW.STEP.SUBMITTED', r.submittedAt],
      ['REPORTING.DETAIL.OVERVIEW.STEP.ENDORSED',  r.cdEndorsedAt],
      ['REPORTING.DETAIL.OVERVIEW.STEP.ACCEPTED',  r.groupAcceptedAt],
    ];
    return steps.map(([key, at], i) => ({
      label: t(key),
      date:  at && i <= pos ? this.formatDate(at) : null,
      // The last step is "done", not "current", once Group accepted: nothing is pending.
      state: i < pos || (accepted && i === pos) ? 'done' : i === pos ? 'current' : 'todo',
    }));
  });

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
      error: () => {
        this.savingCommentaryIds.update(s => { const copy = new Set(s); copy.delete(c.id); return copy; });
        this.actionError.set(this.translate.instant('REPORTING.DETAIL.ACTION_ERROR'));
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
    const statusLabel =
      this.isDirty(c)               ? t('REPORTING.DETAIL.SECTION.MODIFIED')
      : !text                       ? t('REPORTING.DETAIL.SECTION.TO_WRITE')
      : c.status === 'UNDER_REVIEW' ? t('REPORTING.DETAIL.COMMENTARY.STATUS.UNDER_REVIEW')
      :                               t('REPORTING.DETAIL.COMMENTARY.STATUS.DRAFT');
    return { title, subtitle: preview || undefined, icon, statusLabel };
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
    const title = vm.line.catalogueLineLabelFr;
    if (!vm.commentary) {
      return { title, icon: 'notes', disabled: true,
               statusLabel: this.translate.instant('REPORTING.DETAIL.COMMENTARY.NO_COMMENTARY') };
    }
    return this.commentaryAccordionOptions(title, 'notes', vm.commentary);
  }

  // ── Action bar — status + permission gated (see class doc) ──────────────

  readonly status = computed<PlReportStatus | null>(() => this.report()?.status ?? null);

  readonly canSubmit = computed(() =>
    this.userStore.hasPermission('FACT_MANAGE_PL_REPORT')
    && ['DRAFT', 'AMENDMENT_REQUESTED'].includes(this.status() ?? ''));

  readonly canEndorse = computed(() =>
    this.userStore.hasPermission('FACT_ENDORSE_PL_REPORT') && this.status() === 'SUBMITTED');

  readonly canAccept = computed(() =>
    this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT') && this.status() === 'CD_ENDORSED');

  readonly canRequestAmendment = computed(() =>
    (this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT') || this.userStore.hasPermission('FACT_ENDORSE_PL_REPORT'))
    && ['SUBMITTED', 'CD_ENDORSED'].includes(this.status() ?? ''));

  readonly canReopen = computed(() =>
    this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT') && this.status() === 'GROUP_ACCEPTED');

  /**
   * The quick-actions card's single large button: the next step of the workflow the viewer
   * may take. The three statuses are mutually exclusive (DRAFT/AMENDMENT → submit,
   * SUBMITTED → endorse, CD_ENDORSED → accept), so at most one ever applies.
   */
  readonly primaryAction = computed<{ run: () => void; options: ButtonOptions } | null>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const base = { variant: 'primary' as const, size: 'lg' as const, fullWidth: true,
                   loading: this.actionSaving(), disabled: this.actionSaving() };
    if (this.canSubmit()) {
      return { run: () => this.submit(),  options: { ...base, iconStart: 'send',         label: t('REPORTING.DETAIL.ACTIONS.SUBMIT') } };
    }
    if (this.canEndorse()) {
      return { run: () => this.endorse(), options: { ...base, iconStart: 'verified',     label: t('REPORTING.DETAIL.ACTIONS.ENDORSE') } };
    }
    if (this.canAccept()) {
      return { run: () => this.accept(),  options: { ...base, iconStart: 'check_circle', label: t('REPORTING.DETAIL.ACTIONS.ACCEPT') } };
    }
    return null;
  });

  readonly amendmentButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return { variant: 'secondary', size: 'sm', fullWidth: true, iconStart: 'undo', disabled: this.actionSaving(),
             label: this.translate.instant('REPORTING.DETAIL.ACTIONS.REQUEST_AMENDMENT_SHORT') };
  });

  readonly reopenButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return { variant: 'secondary', size: 'sm', fullWidth: true, iconStart: 'lock_open', disabled: this.actionSaving(),
             label: this.translate.instant('REPORTING.DETAIL.ACTIONS.REOPEN') };
  });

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
        const e = err as { error?: { detail?: string; message?: string } };
        this.actionError.set(e?.error?.detail ?? e?.error?.message
          ?? this.translate.instant('REPORTING.DETAIL.ACTION_ERROR'));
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
    const fallback = this.translate.instant('REPORTING.DETAIL.ACTION_ERROR');
    const body = (err as { error?: unknown } | null)?.error;
    if (body instanceof Blob) {
      try {
        const text = await body.text();
        const parsed = JSON.parse(text);
        return parsed?.detail ?? parsed?.message ?? fallback;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }

  /** Full 7-tab workbook export -- keyed by `PlPeriod.id` (via the joined `period()`), not
   *  `report.id`: backend `PlPeriodService.exportWorkbook`. The only export of the page
   *  (the 1-sheet Excel, PDF and "rates used" actions were removed on 2026-12-24). */
  downloadWorkbook(version: WorkbookVersion = 'system'): void {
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
