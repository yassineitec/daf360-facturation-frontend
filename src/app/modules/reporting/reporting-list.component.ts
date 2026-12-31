import { Component, DestroyRef, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { injectFlagEntity } from '../../core/flag-entity';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, BadgeOptions, DafCellDirective, DataTableComponent,
  FilterField, FilterResult, MetricCardComponent, MetricCardOptions, MetricDelta,
  ModalRef, ModalService, PageComponent, PageHeaderComponent, SearchToolbarComponent,
  SearchToolbarFilterConfig, SelectComponent, SelectOption, LoadingComponent, ButtonComponent,
  TableAction, TableColumn, TableConfig, TableRow,
  PageHeaderBadge, RadioGroupComponent, RadioOption,
  SplitValueCardComponent, SplitValueCardItem, SplitValueCardOptions,
  ComboChartComponent, ComboChartCombined, ComboChartLabels, ComboChartPeriod, ComboChartSeries,
  DonutChartComponent, DonutChartLabels, DonutChartSlice,
} from '@khalilrebhiitec/daf360';
import { GroupCatalogueLineService } from './group-catalogue-line.service';
import { FactListService } from '../../core/fact-list.service';
import { ListValueDto } from '../cost/cost.model';
import { BudgetReferenceService } from './budget-reference.service';
import { ExportBudgetStatusComponent, isBudgetMissing } from './export-budget-status.component';
import { PlMonthPickerComponent } from './pl-month-picker.component';
import { PlActionsMenuComponent, PlActionsMenuItem } from './pl-actions-menu.component';
import { ClientService } from '../clients/client.service';
import { AffaireService } from '../affaires/affaire.service';
import { PaysRefDto, paysLabel } from '../affaires/affaire.model';
import { PaysFlagOption } from '../../shared/pays-flag-select/pays-flag-select.component';
import { DisplayCurrencyPipe } from '../../shared/display-currency.pipe';
import { flagDataUri } from '../../shared/country-flags';
import { MonthCalendarComponent, MonthCalendarTaken } from '../../shared/month-calendar.component';
import { tableTools } from '../../shared/table-tools';
import { RowActionsMenuComponent, rowMenuColumn } from '../../shared/row-actions-menu.component';
import { UserStore } from '../../core/user.store';
import { useSideNavAction } from '../../core/side-nav-action.service';
import type { SideNavAction } from '@khalilrebhiitec/daf360';
import { ToastService } from '../../core/toast.service';
import { CurrencyContextService } from '../../core/currency-context.service';
import { CurrencyRateService } from '../../core/currency-rate.service';
import { CurrencyDisplayService } from '../../core/currency-display.service';
import { sumInCurrency } from '../../shared/display-sum';
import { PlPeriodService } from './pl-period.service';
import { plErrorMessage } from './pl-error';
import { ClosePeriodModel, PlClosePeriodFormComponent } from './pl-close-period-form.component';
import { PlReportService } from './pl-report.service';
import {
  BudgetReferenceDto, GroupCatalogueLineDto, PlPeriodCategoryAmountsDto, PlPeriodDto, PlPeriodStatus,
  ExportMonthDto, PlReportDto, PlReportStatus, WorkbookVersion,
} from './pl-reporting.model';

/** `daf-badge` variant per `PlPeriod.status`. */
const PERIOD_STATUS_VARIANT: Record<PlPeriodStatus, NonNullable<BadgeOptions['variant']>> = {
  OPEN:      'info',
  CLOSED:    'warning',
  SUBMITTED: 'primary',
  APPROVED:  'success',
};

/** Dot colour of each period status in the create-period calendar — the same colours as the
 *  `daf-badge` dots of `PERIOD_STATUS_VARIANT` (lib `dotColors`), written out in full for Tailwind. */
const PERIOD_STATUS_DOT: Record<PlPeriodStatus, string> = {
  OPEN:      'bg-primary',
  CLOSED:    'bg-tertiary',
  SUBMITTED: 'bg-primary',
  APPROVED:  'bg-secondary',
};

/** `daf-badge` variant per `PlReport.status`. */
const REPORT_STATUS_VARIANT: Record<PlReportStatus, NonNullable<BadgeOptions['variant']>> = {
  DRAFT:                'neutral',
  SUBMITTED:            'info',
  CD_ENDORSED:          'primary',
  GROUP_ACCEPTED:       'success',
  AMENDMENT_REQUESTED:  'warning',
  SUPERSEDED:           'neutral',
};

/** Filter value for "period without any report" in the report-status filter. */
const NO_REPORT_FILTER = 'NONE';


/** Archive filter: hidden by default, only the archived ones, or everything (V174). */
const ARCHIVE_ACTIVE = '';

/** Bar chart colours (2026-12-29): Coûts dark blue, the EBITDA % curve orange (CA keeps the
 *  palette's green `success`, like « Encaissé » on the affaire page). */
const COSTS_BLUE    = '#1E4E8C';
const EBITDA_ORANGE = '#E08A3C';
const ARCHIVE_ONLY = 'ARCHIVED';
const ARCHIVE_ALL = 'ALL';

/** A report can be archived once finished: accepted (Groupe) or replaced. */
const ARCHIVABLE_STATUSES: PlReportStatus[] = ['GROUP_ACCEPTED', 'SUPERSEDED'];
/** Custom values (« Modifier ») only change while the report is a draft or sent back. */
const EDITABLE_STATUSES: PlReportStatus[] = ['DRAFT', 'AMENDMENT_REQUESTED'];

/** Valeur(s) d'un filtre multi-sélection (tableau, valeur seule ou vide) → liste de chaînes. */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(x => String(x ?? '')).filter(Boolean);
  return v == null || v === '' ? [] : [String(v)];
}

/** Lifecycle order of a period — the Statut column sorts on it. */
const PERIOD_STATUS_ORDER: PlPeriodStatus[] = ['OPEN', 'CLOSED', 'SUBMITTED', 'APPROVED'];

/**
 * P&L Reporting (F.08) — period/report list.
 *
 * One row per `PlPeriod` for the selected pays, joined against its current `PlReport` (if
 * any — a period can be CLOSED with no report yet). Generating a report
 * (`POST /from-period/{periodId}`) only makes sense once a period is CLOSED and only for
 * someone holding `FACT_MANAGE_PL_REPORT`; clicking a row that already has a report opens
 * its detail screen (Task 3.2).
 */
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.REPORTING.${key}_TITLE`, textKey: `GUIDE.REPORTING.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'monitoring'),
  step('ACTIONS', 'more_horiz', 'reporting-actions'),
  step('KPIS', 'insights', 'reporting-kpis'),
  step('TOOLBAR', 'search', 'reporting-toolbar'),
  step('LIST', 'calendar_view_month', 'reporting-list'),
  step('LIFECYCLE', 'route', 'reporting-list'),
  step('END', 'help'),
];

@Component({
  selector: 'app-reporting-list',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent,
    DataTableComponent, DafCellDirective,
    SelectComponent, MetricCardComponent, SearchToolbarComponent,
    PlActionsMenuComponent, MonthCalendarComponent,
    PageGuideComponent, RowActionsMenuComponent, LoadingComponent, ButtonComponent, PlClosePeriodFormComponent,
    PlMonthPickerComponent, RadioGroupComponent, SplitValueCardComponent, ExportBudgetStatusComponent,
    ComboChartComponent, DonutChartComponent,
  ],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  templateUrl: './reporting-list.component.html',
})
export class ReportingListComponent implements OnInit {

  readonly guideSteps = GUIDE_STEPS;
  private readonly periodSvc = inject(PlPeriodService);
  private readonly reportSvc = inject(PlReportService);
  private readonly clientSvc  = inject(ClientService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly userStore = inject(UserStore);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly rates     = inject(CurrencyRateService);
  private readonly displaySvc = inject(CurrencyDisplayService);
  private readonly translate = inject(TranslateService);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly modal     = inject(ModalService);
  private readonly toast     = inject(ToastService);

  // ── Pays selector — same pattern as admin-list.component.ts ────────────────
  paysList = signal<PaysRefDto[]>([]);
  paysId   = signal<number>(0);

  /**
   * The 13 ARX entities with their real reporting currency (`pays_ref.devise` — "EUR" for
   * Tunisia, "USD" for Egypt, confirmed by the owner, NOT each country's own national
   * currency). `ClientService.getPays()`/`getPaysInUse()` (the 194-country reference list
   * `paysList` above is built from) never populates `devise` — only `GET /ref/pays/arx-
   * entities` does (see `PaysRefDto.devise`'s own doc comment) — so this is a second,
   * separate fetch, same one `admin-list.component.ts`'s Entity Currency tab already uses.
   */
  private readonly entities = signal<PaysRefDto[]>([]);

  /** Real per-pays reporting currency for whichever pays is selected — falls back to "EUR"
   *  (the group template's own default) only if the selected pays isn't an ARX entity yet,
   *  never to the previous hardcoded "TND". */
  readonly reportingCurrency = computed(() =>
    this.entities().find(e => e.id === this.paysId())?.devise ?? this.currencyContext.defaultCurrency() ?? 'EUR');

  readonly paysOptions = computed<PaysFlagOption[]>(() =>
    this.paysList().map(p => ({
      value: String(p.id),
      label: `${paysLabel(p, this.translate.currentLang())} (${p.isoCode})`,
      isoCode: p.isoCode,
    })));

  readonly paysSelectPlaceholder = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('REPORTING.PAYS.SEARCH');
  });

  onPaysSelected(values: string[]): void {
    const id = Number(values[0]);
    if (Number.isFinite(id) && id > 0) this.selectPays(id);
  }

  /** Le pays de l'utilisateur (`/ref/me`) — 0 tant qu'il n'est pas connu. */
  private readonly ownPaysId = signal(0);
  /** L'entité tirée des drapeaux (une seule) — remplace le sélecteur de pays de la page. */
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  private flagsReady = false;
  /** Changement de drapeaux : l'écran passe à la nouvelle entité. */
  private readonly followFlags = effect(() => {
    const id = this.flagEntity();
    untracked(() => {
      if (!this.flagsReady || id <= 0 || id === this.paysId()) return;
      this.selectPays(id);
    });
  });
  /** Le pays affiché (drapeau + nom) à la place de l'ancien sélecteur. */
  readonly currentPays = computed(() =>
    this.paysOptions().find(o => o.value === String(this.paysId())) ?? null);


  // ── Data ─────────────────────────────────────────────────────────────────
  periods = signal<PlPeriodDto[]>([]);
  reports = signal<PlReportDto[]>([]);

  firstLoad = signal(true);
  loading   = signal(false);
  error     = signal<string | null>(null);
  /** The list itself could not be loaded: the error banner offers « Réessayer ». */
  loadFailed = signal(false);

  /** Id of the period whose report is currently being generated — disables just that row's button. */
  generatingId = signal<number | null>(null);

  readonly canManage = computed(() => this.userStore.hasPermission('FACT_MANAGE_PL_REPORT'));
  /** V176: deleting a report that was ever accepted by the Groupe needs this too (like « Réouvrir »). */
  readonly canAcceptReport = computed(() => this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT'));

  private wasAccepted(periodId: number): boolean {
    return this.reports().some(r => r.plPeriodId === periodId && (r.groupAcceptedAt != null || r.status === 'GROUP_ACCEPTED'));
  }

  /** Create/close a period is a COST action, not a report action — enforced server-side on
   *  `PlPeriodController` with `FACT_MANAGE_COST`, same permission as the rest of the cost-close
   *  workflow (see `PlPeriodService`'s own doc comments). Deliberately separate from
   *  `canManage` above: closing the cost period and drafting the P&L report are different
   *  responsibilities that can belong to different people. */
  readonly canManagePeriod = computed(() => this.userStore.hasPermission('FACT_MANAGE_COST'));

  /** « Nouvelle période » lives in the sidebar's create button (daf-side-nav [action]) while
   *  this page is open — hidden without FACT_MANAGE_COST, gone when leaving the page. */
  private readonly _sideNavAction = useSideNavAction(
    computed<SideNavAction | null>(() => {
      this.translate.currentLang();
      return this.canManagePeriod()
        ? { label: this.translate.instant('REPORTING.NEW_PERIOD'), icon: 'add_chart' }
        : null;
    }),
    () => this.openCreatePeriod(),
  );

  // ── Lifecycle ────────────────────────────────────────────────────────────
  ngOnInit(): void {
    this.firstLoad.set(true);
    forkJoin({
      myPays:    this.clientSvc.getMyPays(),
      allPays:   this.clientSvc.getPays(),
      paysInUse: this.clientSvc.getPaysInUse(),
      entities:  this.affaireSvc.getArxEntities(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ myPays, allPays, paysInUse, entities }) => {
        this.entities.set(entities);
        const inUseIds = new Set(paysInUse.map(p => p.id));
        const pays = [
          ...allPays.filter(p => inUseIds.has(p.id)),
          ...allPays.filter(p => !inUseIds.has(p.id)),
        ];
        this.paysList.set(pays);
        this.ownPaysId.set(myPays ?? (pays.length > 0 ? pays[0].id : 0));
        const resolved = this.flagEntity();
        this.flagsReady = true;
        if (resolved > 0) {
          this.paysId.set(resolved);
          this.loadData();
        } else {
          this.firstLoad.set(false);
          this.error.set(this.translate.instant('REPORTING.ERROR_PAYS'));
        }
      },
      error: (err: unknown) => {
        this.firstLoad.set(false);
        this.loadFailed.set(true);
        this.error.set(plErrorMessage(err, this.translate, 'REPORTING.ERROR_PAYS'));
      },
    });
  }

  selectPays(id: number): void {
    if (id === this.paysId()) return;
    this.paysId.set(id);
    this.loadData();
  }

  loadData(): void {
    const paysId = this.paysId();
    if (!paysId) return;
    this.loading.set(true);
    this.error.set(null);
    this.loadFailed.set(false);
    forkJoin({
      periods: this.periodSvc.getPeriods(paysId),
      reports: this.reportSvc.getReports(paysId),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ periods, reports }) => {
        this.periods.set(periods);
        this.reports.set(reports);
        this.loading.set(false);
        this.firstLoad.set(false);
      },
      error: (err: unknown) => {
        this.loadFailed.set(true);
        this.error.set(plErrorMessage(err, this.translate, 'REPORTING.LOAD_ERROR'));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  // ── Table ────────────────────────────────────────────────────────────────
  /** The report that currently represents a period: the highest-version non-SUPERSEDED
   *  row for that `plPeriodId`, or (if every version was superseded, which should not
   *  happen in practice) the highest version overall. */
  private currentReportFor(periodId: number): PlReportDto | null {
    const matches = this.reports().filter(r => r.plPeriodId === periodId);
    if (!matches.length) return null;
    const active = matches.filter(r => r.status !== 'SUPERSEDED');
    const pool = active.length ? active : matches;
    return pool.reduce((a, b) => (b.version > a.version ? b : a));
  }

  /**
   * A period's month figures as its current report shows them (V174: custom values included,
   * frozen per version); the period's own figures while the report has none computed yet.
   */
  private figuresOf(p: PlPeriodDto): { netRevenue: number | null; ebitda: number | null;
                                       grossRevenue1: number | null; grossRevenue2: number | null;
                                       totalCosts: number | null; ebitdaPct: number | null; modified: boolean } {
    const r = this.currentReportFor(p.id);
    if (r && r.ebitda != null) {
      return { netRevenue: r.netRevenue ?? null, ebitda: r.ebitda,
               grossRevenue1: r.grossRevenue1 ?? p.grossRevenue1Local, grossRevenue2: r.grossRevenue2 ?? null,
               totalCosts: r.totalCosts ?? p.totalOperatingCost,
               ebitdaPct: r.ebitdaPct ?? null, modified: !!r.figuresModified };
    }
    return { netRevenue: p.netRevenueLocal, ebitda: p.ebitda,
             grossRevenue1: p.grossRevenue1Local, grossRevenue2: p.grossRevenue2Local,
             totalCosts: p.totalOperatingCost, ebitdaPct: p.ebitdaPct, modified: false };
  }

  /** « 28/12/2026 14:05 » for the « Dernière modification » column. */
  private formatDateTime(iso: string): string {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return new Date(iso).toLocaleString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  private periodLabel(p: PlPeriodDto): string {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const label = new Date(p.periodYear, p.periodMonth - 1, 1)
      .toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  // ── KPIs ─────────────────────────────────────────────────────────────────
  /** `YYYY-MM` of the current month — last month the header picker offers. */
  readonly currentYm = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();

  /** End month picked in the header (`YYYY-MM`); null = not picked yet. */
  readonly selectedYm = signal<string | null>(null);
  /** First month of the picked range (calendar « C », 2026-12-29: T1 … T4, last month alone). */
  readonly selectedFrom = signal(1);

  /** Before any pick: the latest closed month (the last one with figures), else today. */
  private readonly defaultYm = computed<string>(() => this.latestYm() ?? this.currentYm);

  /** The month the KPIs run to (year to date) and the header export uses. */
  readonly kpiYm    = computed(() => this.selectedYm() ?? this.defaultYm());
  readonly kpiYear  = computed(() => Number(this.kpiYm().slice(0, 4)));
  private readonly kpiMonth = computed(() => Number(this.kpiYm().slice(5, 7)));
  /** First month the KPIs, charts and export add up from (1 = year to date). */
  private readonly kpiFromMonth = computed(() => this.selectedYm() ? Math.min(this.selectedFrom(), this.kpiMonth()) : 1);

  /** The header picker's range. */
  readonly pickerRange = computed(() => ({ year: this.kpiYear(), from: this.kpiFromMonth(), to: this.kpiMonth() }));

  /** Latest month with figures — target of the picker's « Cumul à date ». */
  readonly latestYm = computed<string | null>(() => {
    const withFigures = this.periods().filter(p => this.hasFigures(p));
    if (!withFigures.length) return null;
    return this.periodAt(withFigures.reduce((a, b) => (this.periodAt(b) > this.periodAt(a) ? b : a)));
  });

  onRangeChange(r: { year: number; from: number; to: number }): void {
    this.chartMonth.set(null);
    this.selectedFrom.set(r.from);
    this.selectedYm.set(`${r.year}-${String(r.to).padStart(2, '0')}`);
  }

  /** The picked month's period, if it exists — what « Exporter Excel » exports. */
  readonly kpiPeriod = computed<PlPeriodDto | null>(() =>
    this.periods().find(p => this.periodAt(p) === this.kpiYm()) ?? null);

  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    this.translate.currentLang();
    return [{ label: this.translate.instant('REPORTING.CONSOLIDATED', { year: this.kpiYear() }),
              variant: 'success', dot: true }];
  });

  /** A month counts in the KPIs and charts once it is closed (2026-12-30). An open month's
   *  provisional figures only show in its table row and on its report page. */
  private hasFigures(p: PlPeriodDto): boolean {
    return p.status !== 'OPEN';
  }

  /** Months of `year` from January up to the picked month, with figures, in order. A month
   *  clicked in the bar chart (`chartMonth`) narrows it to that month alone. */
  private ytdPeriods(year: number): PlPeriodDto[] {
    const month = this.kpiMonth();
    const from = this.kpiFromMonth();
    const only = this.chartMonth() ? Number(this.chartMonth()!.slice(5, 7)) : null;
    return this.periods()
      .filter(p => p.periodYear === year && this.hasFigures(p)
        && (only != null ? p.periodMonth === only : p.periodMonth >= from && p.periodMonth <= month))
      .sort((a, b) => a.periodMonth - b.periodMonth);
  }

  private readonly ytd     = computed(() => this.ytdPeriods(this.kpiYear()));
  private readonly ytdPrev = computed(() => this.ytdPeriods(this.kpiYear() - 1));

  private sumOf(periods: PlPeriodDto[], pick: (p: PlPeriodDto) => number | null | undefined): number {
    return periods.reduce((acc, p) => acc + (pick(p) ?? 0), 0);
  }

  /** Mois d'une période (« YYYY-MM ») : taux moyen de ce mois, comme le calcul du P&L. */
  private periodAt(p: PlPeriodDto): string {
    return `${p.periodYear}-${String(p.periodMonth).padStart(2, '0')}`;
  }

  /** Cumul dans la devise d'affichage : chaque mois converti au taux moyen de son mois puis
   *  additionné, comme le P&L — et non le total converti d'un seul taux. */
  private ytdDisplay(selector: (p: PlPeriodDto) => number | null | undefined): string {
    const periods = this.ytd();
    if (!periods.length) return '—';
    const target = this.displaySvc.selectedCurrency();
    const sum = sumInCurrency(this.rates, target, periods.map(p => ({
      amount: Number(selector(p) ?? 0), currency: this.reportingCurrency(), at: this.periodAt(p),
    })));
    return this.currency.transform(sum.amount, target, undefined, sum.approximate);
  }

  // The 4 KPIs (rule 2026-12-29), per month then summed over the year to date:
  //   CA           = Gross Revenue 1 (row 15) + Gross Revenue 2 (row 24)
  //   EBITDA       = row 40, with EBITDA % = Σ EBITDA / Σ Gross Revenue 2 (row 42's base)
  //   Total coûts  = row 38 « Total Costs », as a positive cost
  //   Résultat net = CA − Total coûts
  // A cost category clicked in the donut (`chartCategory`) narrows « Total coûts » and the
  // « Coûts » bars to that category (system values: custom values are per P&L row, not per
  // category). CA, EBITDA and Résultat net do not split by cost category: they stay whole.
  private revenueOf(p: PlPeriodDto): number {
    const f = this.figuresOf(p);
    return (f.grossRevenue1 ?? 0) + (f.grossRevenue2 ?? 0);
  }
  /** Row 38, whole (never category-filtered). */
  private totalCostsOf(p: PlPeriodDto): number {
    return this.figuresOf(p).totalCosts ?? 0;
  }
  /** What « Total coûts » and the « Coûts » bars show: row 38, or the picked category. */
  private costsOf(p: PlPeriodDto): number {
    const code = this.chartCategory();
    return code ? this.categoryAmountOf(p, code) : this.totalCostsOf(p);
  }
  private netOf(p: PlPeriodDto): number {
    return this.revenueOf(p) - this.totalCostsOf(p);
  }

  readonly kpiRevenueDisplay   = computed(() => this.ytdDisplay(p => this.revenueOf(p)));
  readonly kpiEbitdaDisplay    = computed(() => this.ytdDisplay(p => this.figuresOf(p).ebitda));
  readonly kpiCostsDisplay     = computed(() => this.ytdDisplay(p => this.costsOf(p)));
  readonly kpiNetResultDisplay = computed(() => this.ytdDisplay(p => this.netOf(p)));

  private readonly kpiEbitda    = computed(() => this.sumOf(this.ytd(), p => this.figuresOf(p).ebitda));
  private readonly kpiNetResult = computed(() => this.sumOf(this.ytd(), p => this.netOf(p)));

  /** Same base as the backend's per-period `ebitdaPct`: EBITDA / Gross Revenue 2. */
  private readonly kpiEbitdaMargin = computed<number | null>(() => {
    const gr2 = this.sumOf(this.ytd(), p => this.gr2HtOf(p));
    return gr2 === 0 ? null : (this.kpiEbitda() / gr2) * 100;
  });

  /** GR2 HT, the base of EBITDA % (spec 2026-12-29, V180): EBITDA is always HT, GR2 is in the
   *  admin's HT/TTC bases, so the period's GR2 HT adjustment is added back. */
  private gr2HtOf(p: PlPeriodDto): number {
    return (this.figuresOf(p).grossRevenue2 ?? 0) + (p.grossRevenue2HtAdjustment ?? 0);
  }

  /** Right half of the EBITDA card: « 12,3 % ». */
  readonly kpiEbitdaPctDisplay = computed(() => {
    const m = this.kpiEbitdaMargin();
    return m == null ? '—' : `${this.pct(m)} %`;
  });

  /** CA vs the same months of the year before (in the reporting currency); null without N-1. */
  private readonly revenueVsPrev = computed<number | null>(() => {
    const prev = this.ytdPrev();
    if (!prev.length || !this.ytd().length) return null;
    const before = this.sumOf(prev, p => this.revenueOf(p));
    if (before === 0) return null;
    const now = this.sumOf(this.ytd(), p => this.revenueOf(p));
    return ((now - before) / Math.abs(before)) * 100;
  });

  private pct(v: number): string {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return v.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  /** « vs N-1 » under the CA — not shown while the CA card is a `daf-split-value-card` (no delta line). */
  readonly kpiRevenueDelta = computed<MetricDelta | null>(() => {
    this.translate.currentLang();
    const d = this.revenueVsPrev();
    if (d == null) {
      return { value: this.translate.instant('REPORTING.KPI.MONTHS_COUNTED', { n: this.ytd().length }) };
    }
    return {
      value: this.translate.instant('REPORTING.KPI.VS_PREV_YEAR', { delta: `${d > 0 ? '+' : ''}${this.pct(d)}` }),
      direction: d > 0 ? 'up' : d < 0 ? 'down' : 'neutral',
    };
  });

  /** Under « Résultat net »: the months added up. */
  readonly kpiSpanDelta = computed<MetricDelta>(() => {
    this.translate.currentLang();
    return { value: this.translate.instant('REPORTING.KPI.MONTHS_COUNTED', { n: this.ytd().length }) };
  });

  /** Under « Total coûts »: the picked donut category, else the months added up. */
  readonly kpiCostsDelta = computed<MetricDelta>(() => {
    this.translate.currentLang();
    const label = this.chartCategoryLabel();
    return label
      ? { value: this.translate.instant('REPORTING.CHARTS.FILTERED_ON', { label }) }
      : { value: this.translate.instant('REPORTING.KPI.MONTHS_COUNTED', { n: this.ytd().length }) };
  });

  private help(kpi: string): Pick<MetricCardOptions, 'help' | 'helpTitle'> {
    this.translate.currentLang();
    return {
      helpTitle: this.translate.instant(`REPORTING.KPI.${kpi}`),
      help:      this.translate.instant(`REPORTING.KPI.${kpi}_HELP`, { period: this.ytdLabel() }),
    };
  }

  /** « Janvier – Juin 2026 », the span the KPIs add up — or « Mars 2026 » when a bar is picked. */
  readonly ytdLabel = computed(() => {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const name = (m: number) => {
      const s = new Date(this.kpiYear(), m - 1, 1).toLocaleDateString(locale, { month: 'long' });
      return s.charAt(0).toUpperCase() + s.slice(1);
    };
    const picked = this.chartMonth();
    if (picked) return `${name(Number(picked.slice(5, 7)))} ${this.kpiYear()}`;
    const m = this.kpiMonth(), f = this.kpiFromMonth();
    return m === f ? `${name(m)} ${this.kpiYear()}` : `${name(f)} – ${name(m)} ${this.kpiYear()}`;
  });

  /** Lib 5.34.0: 12px titles on the 4 KPI cards (default 10px), same on the dual card. */
  private static readonly TILE = { iconColor: 'text-primary', iconBg: 'bg-primary/10', labelSize: 'md' } as const;

  /**
   * « Chiffre d'affaires » (lib `daf-split-value-card`): CA large on the left, the two amounts it
   * adds up — Gross Revenue 1 and Gross Revenue 2 — stacked on the right, same span.
   * The card has no delta line nor help (lib 5.36.0): `kpiRevenueDelta` (vs N-1) waits for them.
   */
  readonly kpiRevenueGrossItems = computed<[SplitValueCardItem, SplitValueCardItem]>(() => {
    this.translate.currentLang();
    return [
      { label: this.translate.instant('REPORTING.KPI.GR1'), value: this.ytdDisplay(p => this.figuresOf(p).grossRevenue1) },
      { label: this.translate.instant('REPORTING.KPI.GR2'), value: this.ytdDisplay(p => this.figuresOf(p).grossRevenue2) },
    ];
  });
  readonly kpiRevenueOptions = computed<SplitValueCardOptions>(() => ({
    icon: 'trending_up', iconColor: ReportingListComponent.TILE.iconColor, iconBg: ReportingListComponent.TILE.iconBg,
    // Same value colours as the metric cards beside it (the lib's default primary is text-secondary).
    primaryValueColor: this.kpiRevenueNegative() ? 'text-danger' : 'text-on-surface',
    secondaryValueColor: 'text-on-surface',
  }));
  private readonly kpiRevenueNegative = computed(() => this.sumOf(this.ytd(), p => this.revenueOf(p)) < 0);

  /** EBITDA as the value, red when negative; EBITDA % as the info line at the bottom. */
  readonly kpiEbitdaOptions = computed<MetricCardOptions>(() => ({
    icon: 'bar_chart', labelSize: 'md',
    ...(this.kpiEbitda() < 0
      ? { iconColor: 'text-danger', iconBg: 'bg-danger/10', valueColor: 'text-danger' }
      : { iconColor: 'text-primary', iconBg: 'bg-primary/10' }),
    // `deltaColor` is added to the bottom line's classes (lib 5.36.0 has no alignment option):
    // `text-right` puts « EBITDA % : x % » in the card's bottom-right corner.
    deltaColor: 'text-on-surface-variant text-right',
    ...this.help('EBITDA_TILE'),
  }));

  /** Bottom of the EBITDA card: « EBITDA % : 12,3 % » (« — » without Gross Revenue 2). */
  readonly kpiEbitdaPctDelta = computed<MetricDelta>(() => {
    this.translate.currentLang();
    return { value: `${this.translate.instant('REPORTING.KPI.EBITDA_PCT')} : ${this.kpiEbitdaPctDisplay()}` };
  });

  readonly kpiCostsOptions = computed<MetricCardOptions>(() => ({
    icon: 'payments', iconColor: 'text-tertiary', iconBg: 'bg-tertiary/10', labelSize: 'md',
    deltaColor: this.chartCategory() ? 'text-tertiary' : 'text-on-surface-variant',
    ...this.help('TOTAL_COSTS'),
  }));

  /** Last tile, highlighted like the template (primary value); red when negative. */
  readonly kpiNetResultOptions = computed<MetricCardOptions>(() => ({
    icon: 'verified', labelSize: 'md',
    ...(this.kpiNetResult() < 0
      ? { iconColor: 'text-danger', iconBg: 'bg-danger/10', valueColor: 'text-danger' }
      : { iconColor: 'text-on-primary', iconBg: 'bg-primary', valueColor: 'text-primary' }),
    deltaColor: 'text-on-surface-variant',
    ...this.help('NET_RESULT'),
  }));

  // ── Charts (template 2026-12-29) — both are filters for the page ───────────
  // « Évolution CA, Coûts & Marge EBITDA » (daf-combo-chart): a bar clicked = that month only
  // in the KPIs and the donut. « Répartition des charges » (daf-donut-chart): a slice clicked =
  // « Total coûts » and the « Coûts » bars on that cost category. Clicking again clears.
  private readonly catalogueSvc = inject(GroupCatalogueLineService);
  private readonly budgetSvc    = inject(BudgetReferenceService);

  /** `YYYY-MM` of the bar picked in the combo chart; null = whole year to date. */
  readonly chartMonth    = signal<string | null>(null);
  /** Catalogue code of the slice picked in the donut; null = every category. */
  readonly chartCategory = signal<string | null>(null);

  /** The 13 global catalogue lines (REVENUE + cost categories): labels and the budget's REVENUE id. */
  private readonly catalogueLines = signal<GroupCatalogueLineDto[]>([]);
  private readonly loadCatalogue = this.catalogueSvc.list()
    .pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe({ next: lines => this.catalogueLines.set(lines), error: () => this.catalogueLines.set([]) });

  /** Per-month amounts by catalogue code of `kpiYear` (null = loading). */
  readonly categoryAmounts = signal<PlPeriodCategoryAmountsDto[] | null>(null);
  readonly categoryError   = signal<string | null>(null);

  /** Reloaded with the country, the year, and every reload of the list (generate, delete…). */
  private readonly loadCategoryAmounts = effect(() => {
    const paysId = this.paysId();
    const year = this.kpiYear();
    this.periods();
    if (!paysId) return;
    untracked(() => {
      this.categoryError.set(null);
      this.periodSvc.getCategoryAmounts(paysId, year).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: rows => this.categoryAmounts.set(rows),
        error: (err: unknown) => {
          this.categoryAmounts.set([]);
          this.categoryError.set(plErrorMessage(err, this.translate, 'REPORTING.CHARTS.LOAD_ERROR'));
        },
      });
    });
  });

  /** A month picked earlier than the header's span (or in another year) no longer applies. */
  private readonly dropStaleChartMonth = effect(() => {
    const ym = this.kpiYm();
    const picked = untracked(this.chartMonth);
    const from = untracked(this.kpiFromMonth);
    if (picked && (picked.slice(0, 4) !== ym.slice(0, 4) || picked > ym || Number(picked.slice(5, 7)) < from)) this.chartMonth.set(null);
  });

  private readonly amountsByPeriod = computed(() => {
    const map = new Map<number, Record<string, number>>();
    for (const r of this.categoryAmounts() ?? []) map.set(r.periodId, r.amountsLocal ?? {});
    return map;
  });

  private categoryAmountOf(p: PlPeriodDto, code: string): number {
    return Number(this.amountsByPeriod().get(p.id)?.[code] ?? 0);
  }

  /** The pays' cost categories as the app manages them (Admin → Listes, COST_CATEGORY): the
   *  labels and order of the donut's slices. */
  private readonly listSvc = inject(FactListService);
  private readonly costCategoryList = signal<ListValueDto[]>([]);
  private readonly loadCostCategories = effect(() => {
    const paysId = this.paysId();
    if (!paysId) return;
    untracked(() => this.listSvc.getListValues('COST_CATEGORY', paysId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(values => this.costCategoryList.set(values)));
  });

  /** Computed cost lines that are no COST_CATEGORY: their own label. */
  private static readonly COMPUTED_COST_KEYS: Record<string, string> = {
    PAYROLL_SALARIES:       'REPORTING.CHARTS.CODE.PAYROLL_SALARIES',
    SUBCONTRACTORS_INTERCO: 'REPORTING.CHARTS.CODE.SUBCONTRACTORS_INTERCO',
  };

  /** Label of a cost code: the pays' COST_CATEGORY value, else the catalogue line, else a fixed
   *  label for a computed line, else the code itself. */
  private costLabel(code: string): string {
    const en = this.translate.currentLang() === 'en';
    const cat = this.costCategoryList().find(v => v.code === code);
    if (cat) return en ? (cat.labelEn || cat.labelFr) : (cat.labelFr || cat.labelEn || code);
    const line = this.catalogueLines().find(l => l.code === code);
    if (line) return en ? (line.labelEn || line.labelFr) : (line.labelFr || line.labelEn);
    const key = ReportingListComponent.COMPUTED_COST_KEYS[code];
    return key ? this.translate.instant(key) : code;
  }

  /**
   * The donut's slices: every cost code with an amount in one of the year's months (the server
   * already left revenue codes out), in the pays' COST_CATEGORY order, then catalogue order,
   * then by code. Fixed for the year, so a slice keeps its colour when a month is picked.
   */
  private readonly costCodes = computed<string[]>(() => {
    const present = new Set<string>();
    for (const r of this.categoryAmounts() ?? []) {
      for (const [code, v] of Object.entries(r.amountsLocal ?? {})) if (Number(v) !== 0) present.add(code);
    }
    const listOrder = new Map(this.costCategoryList().map(v => [v.code, v.displayOrder]));
    const lineOrder = new Map(this.catalogueLines().map(l => [l.code, l.sortOrder]));
    const rank = (c: string) => listOrder.has(c) ? listOrder.get(c)! : 10_000 + (lineOrder.get(c) ?? 10_000);
    return [...present].sort((a, b) => (rank(a) - rank(b)) || a.localeCompare(b));
  });

  readonly chartCategoryLabel = computed<string | null>(() => {
    this.translate.currentLang();
    const code = this.chartCategory();
    return code ? this.costLabel(code) : null;
  });

  /** An amount of the pays' currency, in the display currency at that month's average rate. */
  private toDisplay(amount: number, at: string): number {
    return this.rates.convert(amount, this.reportingCurrency(), this.displaySvc.selectedCurrency(), at);
  }

  /** Every amount of both charts: already converted, only formatted here. */
  readonly chartMoney = (value: number): string =>
    this.currency.transform(value, this.displaySvc.selectedCurrency());
  readonly chartAxis = (value: number): string =>
    new Intl.NumberFormat(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR',
      { notation: 'compact', maximumFractionDigits: 1 }).format(value);

  readonly chartLocale = computed(() => (this.translate.currentLang() === 'en' ? 'en' : 'fr'));

  /** January → the header's month, every month drawn (0 when it has no figures yet). */
  readonly chartPeriods = computed<ComboChartPeriod[]>(() => {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const year = this.kpiYear();
    const from = this.kpiFromMonth();
    return Array.from({ length: this.kpiMonth() - from + 1 }, (_, k) => {
      const i = from - 1 + k;
      const d = new Date(year, i, 1);
      const key = `${year}-${String(i + 1).padStart(2, '0')}`;
      const long = d.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
      return {
        key,
        label: d.toLocaleDateString(locale, { month: 'short' }).replace('.', '').toUpperCase(),
        longLabel: long.charAt(0).toUpperCase() + long.slice(1),
        current: key === this.currentYm,
      };
    });
  });

  /** One value per chart month, converted; 0 for a month without period or figures. */
  private monthly(pick: (p: PlPeriodDto) => number): number[] {
    const byKey = new Map(this.periods().filter(p => this.hasFigures(p)).map(p => [this.periodAt(p), p]));
    return this.chartPeriods().map(m => {
      const p = byKey.get(m.key);
      return p ? this.toDisplay(pick(p), m.key) : 0;
    });
  }

  readonly chartSeries = computed<ComboChartSeries[]>(() => {
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const category = this.chartCategoryLabel();
    const costsLabel = category ? t('REPORTING.CHARTS.COSTS_OF', { label: category }) : t('REPORTING.CHARTS.COSTS');
    return [
      {
        id: 'CA', label: t('REPORTING.CHARTS.REVENUE'), title: t('REPORTING.KPI.REVENUE'),
        // Colours of the app's other charts (affaire page): green = money in (« Encaissé »).
        help: t('REPORTING.CHARTS.REVENUE_HELP'), variant: 'success', combinedLabel: t('REPORTING.CHARTS.REVENUE'),
        parts: [{ id: 'ca', label: t('REPORTING.CHARTS.REVENUE'), variant: 'success', values: this.monthly(p => this.revenueOf(p)) }],
        // EBITDA % of each month = EBITDA / Gross Revenue 2 (row 42): both read from hidden series.
        ratio: {
          numerator: 'EBITDA', denominator: 'GR2', mode: 'period',
          // Orange dashed curve and legend; a month without figures shows 0 % instead of breaking the line.
          color: EBITDA_ORANGE, lineStyle: 'dashed', empty: 'zero',
          label: t('REPORTING.CHARTS.EBITDA_PCT'), kpiLabel: t('REPORTING.CHARTS.EBITDA_PCT'),
          numeratorTotalLabel: 'EBITDA', denominatorTotalLabel: 'Gross Revenue 2',
        },
      },
      {
        // Dark blue (lib 5.36.0 `color`): the palette's blues are too light next to the green.
        id: 'COSTS', label: costsLabel, title: costsLabel, variant: 'refused', color: COSTS_BLUE, combinedLabel: costsLabel,
        parts: [{ id: 'costs', label: costsLabel, variant: 'refused', color: COSTS_BLUE, values: this.monthly(p => this.costsOf(p)) }],
      },
      {
        id: 'EBITDA', label: 'EBITDA', title: 'EBITDA', variant: 'teal', combinedLabel: 'EBITDA', hidden: true,
        parts: [{ id: 'ebitda', label: 'EBITDA', variant: 'teal', values: this.monthly(p => this.figuresOf(p).ebitda ?? 0) }],
      },
      {
        id: 'GR2', label: 'GR2', title: 'Gross Revenue 2', variant: 'secondary', combinedLabel: 'GR2', hidden: true,
        // GR2 HT: the curve's base, like row 42 (EBITDA HT / GR2 HT).
        parts: [{ id: 'gr2', label: 'GR2', variant: 'secondary', values: this.monthly(p => this.gr2HtOf(p)) }],
      },
    ];
  });

  /** CA and Coûts always shown together (lib 5.36.0 `showSeriesSelector: false`: no buttons). */
  readonly chartSelection = ['CA', 'COSTS'];

  readonly chartCombined = computed<ComboChartCombined>(() => {
    this.translate.currentLang();
    return {
      title: () => this.translate.instant('REPORTING.CHARTS.EVOLUTION_TITLE'),
      help:  this.translate.instant('REPORTING.CHARTS.EVOLUTION_HELP'),
      totalOrder: ['CA', 'COSTS'],
    };
  });

  readonly chartSubtitle = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('REPORTING.CHARTS.EVOLUTION_SUBTITLE', {
      period: this.ytdLabel(), currency: this.displaySvc.selectedCurrency(),
    });
  });

  readonly comboLabels = computed<Partial<ComboChartLabels>>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      empty: t('REPORTING.CHARTS.EMPTY'), clearSelection: t('REPORTING.CHARTS.CLEAR_MONTH'),
      helpAria: t('REPORTING.CHARTS.HELP_ARIA'), helpTitle: t('REPORTING.CHARTS.HELP_TITLE'),
      multiSelectHint: t('REPORTING.CHARTS.MULTI_HINT'),
    };
  });

  /** Year to date (or the picked month) per cost code, converted. The list is the year's
   *  (`costCodes`), so a category at 0 in the picked month stays, greyed, at its place. */
  readonly donutSlices = computed<DonutChartSlice[]>(() => {
    this.translate.currentLang();
    const periods = this.ytd();
    return this.costCodes().map(code => ({
      id: code,
      label: this.costLabel(code),
      value: periods.reduce((acc, p) => acc + this.toDisplay(this.categoryAmountOf(p, code), this.periodAt(p)), 0),
    }));
  });

  readonly donutLabels = computed<Partial<DonutChartLabels>>(() => {
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    return {
      empty: t('REPORTING.CHARTS.DONUT_EMPTY'), clearSelection: t('REPORTING.CHARTS.CLEAR_CATEGORY'),
      helpAria: t('REPORTING.CHARTS.HELP_ARIA'), helpTitle: t('REPORTING.CHARTS.HELP_TITLE'),
      legend: t('REPORTING.CHARTS.DONUT_LEGEND'),
      ringAria: (title: string, total: string, selection: string | null) => selection
        ? t('REPORTING.CHARTS.DONUT_ARIA_SELECTED', { title, total, selection })
        : t('REPORTING.CHARTS.DONUT_ARIA', { title, total }),
    };
  });

  // ── Budget (table « Budget » / « Écart » columns) ────────────────────────
  /** Budget reference per `paysId-year` (null = no budget for that year). */
  private readonly budgets = signal<Record<string, BudgetReferenceDto | null>>({});

  /** Loads the budget of every year the list shows, once per country and year. */
  private readonly loadBudgets = effect(() => {
    const paysId = this.paysId();
    const years = [...new Set(this.periods().map(p => p.periodYear))];
    if (!paysId) return;
    untracked(() => {
      for (const year of years) {
        const key = `${paysId}-${year}`;
        if (key in this.budgets()) continue;
        this.budgets.update(b => ({ ...b, [key]: null }));
        this.budgetSvc.getByPaysAndYear(paysId, year).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
          next: ref => this.budgets.update(b => ({ ...b, [key]: ref })),
          error: () => { /* no budget: the columns show « — » */ },
        });
      }
    });
  });

  /** The month's budgeted revenue (catalogue line REVENUE), null when none was entered. */
  private budgetRevenueOf(p: PlPeriodDto): number | null {
    const ref = this.budgets()[`${this.paysId()}-${p.periodYear}`];
    const revenueId = this.catalogueLines().find(l => l.code === 'REVENUE')?.id;
    if (!ref || revenueId == null) return null;
    const line = ref.lines.find(l => l.catalogueLineId === revenueId && l.month === p.periodMonth);
    return line ? Number(line.amountLocal) : null;
  }

  // ── Header « Exporter Excel » ────────────────────────────────────────────
  private readonly exportWorkbookTpl = viewChild.required<TemplateRef<unknown>>('exportWorkbookTpl');
  /** Months of the export with their custom values, and the version picked for each one. */
  readonly exportChoices     = signal<ExportMonthDto[]>([]);
  readonly exportVersions    = signal<Record<number, WorkbookVersion>>({});
  readonly exportingWorkbook = signal(false);
  /** The export window is being prepared (budget and months read). */
  readonly exportOpening     = signal(false);
  /** Budget the export will carry; undefined = could not be read. */
  readonly exportBudget      = signal<BudgetReferenceDto | null | undefined>(undefined);

  readonly exportValueOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { value: 'system', label: t('REPORTING.EXPORT_MONTHS.SYSTEM') },
      { value: 'custom', label: t('REPORTING.EXPORT_MONTHS.CUSTOM') },
    ];
  });

  /** One line per month of the file: name, custom values, version picked. */
  readonly exportRows = computed(() => {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const versions = this.exportVersions();
    return this.exportChoices().map(c => {
      const name = new Date(this.kpiYear(), c.month - 1, 1).toLocaleDateString(locale, { month: 'long' });
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      return { ...c, label, version: versions[c.month] ?? 'system', config: { label, layout: 'horizontal' as const } };
    });
  });
  readonly exportHasCustom = computed(() => this.exportChoices().some(c => c.customCount > 0));

  setExportVersion(month: number, value: string): void {
    this.exportVersions.update(v => ({ ...v, [month]: value === 'custom' ? 'custom' : 'system' }));
  }

  /** « Tout système » / « Tout personnalisé »: a month without custom values stays in system. */
  setAllExportVersions(version: WorkbookVersion): void {
    this.exportVersions.set(Object.fromEntries(
      this.exportChoices().map(c => [c.month, c.customCount > 0 ? version : 'system'])));
  }

  /** The months the export carries: those of the picked period that have a report (one sheet each). */
  readonly exportMonths = computed<PlPeriodDto[]>(() =>
    this.periods().filter(p => p.periodYear === this.kpiYear() && p.periodMonth >= this.kpiFromMonth()
      && p.periodMonth <= this.kpiMonth() && this.currentReportFor(p.id) != null)
      .sort((a, b) => a.periodMonth - b.periodMonth));

  /** « Exporter Excel » (2026-12-29): ONE file, the Template of every month the charts show. */
  openExportWorkbook(): void {
    if (!this.exportMonths().length) return;
    this.exportOpening.set(true);
    forkJoin({
      budget: this.budgetSvc.getByPaysAndYear(this.paysId(), this.kpiYear()).pipe(catchError(() => of(undefined))),
      months: this.periodSvc.exportYearMonths(this.paysId(), this.kpiYear(), this.kpiFromMonth(), this.kpiMonth()),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ budget, months }) => {
        this.exportOpening.set(false);
        this.exportChoices.set(months);
        this.setAllExportVersions('custom');
        this.openExportWindow(budget);
      },
      error: (err: unknown) => {
        this.exportOpening.set(false);
        this.toast.error(plErrorMessage(err, this.translate, 'REPORTING.EXPORT_EXCEL_ERROR'));
      },
    });
  }

  private openExportWindow(budget: BudgetReferenceDto | null | undefined): void {
    this.exportBudget.set(budget);
    const missing = budget !== undefined && isBudgetMissing(budget);
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    this.modal.open({
      title: t('REPORTING.EXPORT_EXCEL_TITLE', { period: this.ytdLabelYear() }),
      icon:  'download',
      body:  this.exportWorkbookTpl(),
      size:  'md',
      buttons: [
        missing
          ? { label: t('REPORTING.EXPORT_BUDGET.OPEN'), variant: 'secondary', icon: 'request_quote',
              action: ref => { ref.close(); this.goToBudget(); } }
          : { label: t('REPORTING.NEW_PERIOD_CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: t(missing ? 'REPORTING.EXPORT_BUDGET.WITHOUT' : 'REPORTING.DETAIL.VERSIONS.EXPORT_DOWNLOAD'),
          variant: 'primary', icon: 'download',
          action: ref => { ref.close(); this.exportYear(); } },
      ],
    });
  }

  /** « Janvier – Juin 2026 » — the header's span, whatever month is picked in the chart. */
  private ytdLabelYear(): string {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const name = (m: number) => {
      const s = new Date(this.kpiYear(), m - 1, 1).toLocaleDateString(locale, { month: 'long' });
      return s.charAt(0).toUpperCase() + s.slice(1);
    };
    const m = this.kpiMonth(), f = this.kpiFromMonth();
    return m === f ? `${name(m)} ${this.kpiYear()}` : `${name(f)} – ${name(m)} ${this.kpiYear()}`;
  }

  private exportYear(): void {
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const year = this.kpiYear(), fromMonth = this.kpiFromMonth(), toMonth = this.kpiMonth(), n = this.exportMonths().length;
    this.exportingWorkbook.set(true);
    this.openProgress(t('REPORTING.PROGRESS.EXPORT_TITLE'), t('REPORTING.PROGRESS.EXPORTING', { n }),
      t('REPORTING.PROGRESS.EXPORTING_HINT'));
    const customMonths = this.exportRows().filter(r => r.version === 'custom').map(r => r.month);
    this.periodSvc.exportYear(this.paysId(), year, fromMonth, toMonth, customMonths).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: blob => {
        this.exportingWorkbook.set(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `P_L_${year}_${String(fromMonth).padStart(2, '0')}-${String(toMonth).padStart(2, '0')}.xlsx`;
        a.click();
        URL.revokeObjectURL(url);
        this.closeProgress();
        this.toast.success(t('REPORTING.PROGRESS.EXPORTED', { n }));
      },
      error: async (err: unknown) => {
        this.exportingWorkbook.set(false);
        // Blob request: the error body arrives as a Blob — read it for the real message.
        const body = (err as { error?: unknown } | null)?.error;
        let parsed: unknown = undefined;
        if (body instanceof Blob) {
          try { parsed = JSON.parse(await body.text()); } catch { parsed = undefined; }
        }
        this.failProgress(plErrorMessage({ status: (err as { status?: number } | null)?.status, error: parsed },
          this.translate, 'REPORTING.EXPORT_EXCEL_ERROR', { notFoundKey: 'REPORTING.ERRORS.PERIOD_GONE' }));
      },
    });
  }

  // ── Waiting window (2026-12-29): every long action says what is happening ──
  // « Créer le rapport » from the table and « Exporter Excel » open it; it shows a daf-loading
  // while the call runs, then closes on success (with a toast / the navigation) or shows the error.
  private readonly progressTpl = viewChild.required<TemplateRef<unknown>>('progressTpl');
  readonly progress = signal<{ message: string; hint: string; error: string | null } | null>(null);
  private progressRef: ModalRef | null = null;

  private openProgress(title: string, message: string, hint: string): void {
    this.progress.set({ message, hint, error: null });
    this.progressRef = this.modal.open({
      title, icon: 'hourglass_top', body: this.progressTpl(), size: 'sm',
      buttons: [{ label: this.translate.instant('REPORTING.PROGRESS.CLOSE'), variant: 'secondary',
                  action: ref => { ref.close(); this.progressRef = null; } }],
    });
  }

  private closeProgress(): void {
    this.progressRef?.close();
    this.progressRef = null;
    this.progress.set(null);
  }

  private failProgress(message: string): void {
    if (!this.progressRef) { this.toast.error(message); return; }
    this.progress.update(p => p ? { ...p, error: message } : { message: '', hint: '', error: message });
  }

  // ── Search & filters (client-side: the whole pays' periods are already loaded) ──
  searchText         = signal('');
  filterYear         = signal('');
  filterPeriodStatus = signal<string[]>([]);
  filterReportStatus = signal<string[]>([]);
  /** Archived reports hidden by default (V174). */
  filterArchive      = signal(ARCHIVE_ACTIVE);

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const years = [...new Set([...this.periods().map(p => p.periodYear), this.currentYear])]
      .sort((a, b) => b - a);
    const all = { value: '', label: t('REPORTING.FILTER.ALL') };
    return [
      { name: 'year', label: t('REPORTING.FILTER.YEAR'), type: 'select',
        options: [all, ...years.map(y => ({ value: String(y), label: String(y) }))] },
      { name: 'periodStatus', label: t('REPORTING.FILTER.PERIOD_STATUS'), type: 'multiselect',
        options: (Object.keys(PERIOD_STATUS_VARIANT) as PlPeriodStatus[])
          .map(s => ({ value: s, label: t(`REPORTING.PERIOD_STATUS.${s}`) })) },
      { name: 'reportStatus', label: t('REPORTING.FILTER.REPORT_STATUS'), type: 'multiselect',
        options: [{ value: NO_REPORT_FILTER, label: t('REPORTING.NO_REPORT') },
          ...(Object.keys(REPORT_STATUS_VARIANT) as PlReportStatus[])
            .filter(s => s !== 'SUPERSEDED')
            .map(s => ({ value: s, label: t(`REPORTING.REPORT_STATUS.${s}`) }))] },
      { name: 'archive', label: t('REPORTING.FILTER.ARCHIVE'), type: 'select',
        options: [
          { value: ARCHIVE_ACTIVE, label: t('REPORTING.FILTER.ARCHIVE_ACTIVE') },
          { value: ARCHIVE_ONLY,   label: t('REPORTING.FILTER.ARCHIVE_ONLY') },
          { value: ARCHIVE_ALL,    label: t('REPORTING.FILTER.ARCHIVE_ALL') },
        ] },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('REPORTING.FILTER.PANEL_TITLE'),
      applyLabel:   t('REPORTING.FILTER.APPLY'),
      cancelLabel:  t('REPORTING.NEW_PERIOD_CANCEL'),
      resetLabel:   t('REPORTING.FILTER.RESET'),
      triggerLabel: t('REPORTING.FILTER.FILTERS'),
      // Un `select` attend un `string[]` dans le seed, sinon il se relit vide.
      initialValues: {
        year:         this.filterYear()         ? [this.filterYear()]         : [],
        periodStatus: this.filterPeriodStatus(),
        reportStatus: this.filterReportStatus(),
        archive:      this.filterArchive()      ? [this.filterArchive()]      : [],
      },
    };
  });

  applyFilters(result: FilterResult): void {
    this.filterYear.set((result['year'] as string | null) ?? '');
    this.filterPeriodStatus.set(many(result['periodStatus']));
    this.filterReportStatus.set(many(result['reportStatus']));
    this.filterArchive.set((result['archive'] as string | null) ?? ARCHIVE_ACTIVE);
  }

  resetFilters(): void {
    this.filterYear.set('');
    this.filterPeriodStatus.set([]);
    this.filterReportStatus.set([]);
    this.filterArchive.set(ARCHIVE_ACTIVE);
  }

  private readonly filteredPeriods = computed(() => {
    const year   = Number(this.filterYear());
    const status = this.filterPeriodStatus();
    const report = this.filterReportStatus();
    const archive = this.filterArchive();
    const q      = this.searchText().trim().toLowerCase();
    this.translate.currentLang();
    return this.periods().filter(p => {
      if (year > 0 && p.periodYear !== year) return false;
      // Closed months, plus the open ones that have a report (2026-12-30: otherwise that report could
      // be neither opened nor deleted). Open months never count in the KPIs and charts (hasFigures).
      if (p.status === 'OPEN' && !this.currentReportFor(p.id)) return false;
      if (status.length && !status.includes(p.status)) return false;
      if (archive !== ARCHIVE_ALL) {
        const archived = !!this.currentReportFor(p.id)?.archivedAt;
        if (archive === ARCHIVE_ONLY ? !archived : archived) return false;
      }
      if (report.length) {
        const current = this.currentReportFor(p.id);
        const hit = report.some(r => r === NO_REPORT_FILTER ? current == null : current?.status === r);
        if (!hit) return false;
      }
      return !q || this.periodLabel(p).toLowerCase().includes(q);
    });
  });

  // Filters and search start empty on every visit (2026-12-29): nothing is remembered.

  /** The toolbar's column tools follow the table. */
  protected readonly plTable = viewChild(DataTableComponent);

  // ── Table ────────────────────────────────────────────────────────────────
  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    // Template 2026-12-29 columns, one row per month (not the template's line × column matrix):
    // Réel (CA) · Budget · Écart € · Écart % · % du CA, plus EBITDA %, Total coûts and Résultat
    // net, and the two status badges (month, report).
    const num = (key: string) => (row: TableRow) => row[key] as number;
    return [
      { key: 'period',       label: t('REPORTING.TABLE.PERIOD'), type: 'text',   sortable: true, sortAccessor: num('_periodSort') },
      { key: 'revenue',      label: t('REPORTING.TABLE.REVENUE'), type: 'text',  sortable: true, align: 'right', sortAccessor: num('_revenueSort') },
      { key: 'budget',       label: t('REPORTING.TABLE.BUDGET'),  type: 'text',  sortable: true, align: 'right', sortAccessor: num('_budgetSort') },
      { key: 'gap',          label: t('REPORTING.TABLE.GAP'),     type: 'custom', sortable: true, align: 'right', sortAccessor: num('_gapSort') },
      { key: 'gapPct',       label: t('REPORTING.TABLE.GAP_PCT'), type: 'custom', sortable: true, align: 'right', sortAccessor: num('_gapPctSort') },
      { key: 'ebitdaPct',    label: t('REPORTING.TABLE.EBITDA_PCT'), type: 'custom', sortable: true, align: 'right', sortAccessor: num('_ebitdaPctSort') },
      { key: 'costs',        label: t('REPORTING.TABLE.TOTAL_COSTS'), type: 'text', sortable: true, align: 'right', sortAccessor: num('_costsSort') },
      { key: 'netResult',    label: t('REPORTING.TABLE.NET_RESULT'), type: 'custom', sortable: true, align: 'right', sortAccessor: num('_netSort') },
      { key: 'netPct',       label: t('REPORTING.TABLE.PCT_OF_REVENUE'), type: 'text', sortable: true, align: 'right', sortAccessor: num('_netPctSort') },
      { key: 'version',      label: t('REPORTING.TABLE.VERSION'), type: 'text', sortable: true, align: 'center', sortAccessor: num('_versionSort') },
      { key: 'lastEdit',     label: t('REPORTING.TABLE.LAST_EDIT'), type: 'custom', sortable: true,
        sortAccessor: (row: TableRow) => row['_lastEditSort'] as string },
      // Status columns last (2026-12-29).
      { key: 'periodStatus', label: t('REPORTING.TABLE.STATUS'), type: 'badge',  sortable: true, sortAccessor: num('_statusSort') },
      { key: 'report',       label: t('REPORTING.TABLE.REPORT'), type: 'badge',  sortable: true,
        sortAccessor: (row: TableRow) => row['_reportSort'] as string },
      rowMenuColumn(),
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);

    return [...this.filteredPeriods()]
      .sort((a, b) => (b.periodYear - a.periodYear) || (b.periodMonth - a.periodMonth))
      .map(period => {
        const report = this.currentReportFor(period.id);
        // An OPEN period has no snapshot yet: a dash, unless its report already holds provisional
        // figures (rule 2026-12-28: the report is generated before the close).
        const open = period.status === 'OPEN' && report?.ebitda == null;
        const fig = this.figuresOf(period);
        const archived = !!report?.archivedAt;
        // Template columns (2026-12-29), in the pays' currency at the month's rate.
        const money = (v: number | null) => v == null ? '—' : this.currency.transform(v, this.reportingCurrency(), this.periodAt(period));
        const signed = (v: number | null) => v == null ? '—' : `${v > 0 ? '+' : ''}${money(v)}`;
        const pct = (v: number | null, sign = false) => v == null ? '—'
          : `${sign && v > 0 ? '+' : ''}${v.toLocaleString(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR',
              { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
        const revenue = open ? null : this.revenueOf(period);
        const budget  = this.budgetRevenueOf(period);
        const gap     = revenue != null && budget != null ? revenue - budget : null;
        const gapPct  = gap != null && budget ? (gap / Math.abs(budget)) * 100 : null;
        const costs   = open ? null : this.totalCostsOf(period);
        const net     = open ? null : this.netOf(period);
        const netPct  = net != null && revenue ? (net / Math.abs(revenue)) * 100 : null;
        const reportBadge: BadgeCell | null = report
          ? {
              label:   t(`REPORTING.REPORT_STATUS.${report.status}`),
              options: { variant: REPORT_STATUS_VARIANT[report.status] ?? 'neutral', dot: true, size: 'sm' },
            }
          : null;
        return {
          id:          period.id,
          period:       this.periodLabel(period),
          periodStatus: {
            label:   t(`REPORTING.PERIOD_STATUS.${period.status}`),
            options: { variant: PERIOD_STATUS_VARIANT[period.status] ?? 'neutral', dot: true, size: 'sm' },
          } satisfies BadgeCell,
          report: archived && reportBadge
            ? ({ label: `${reportBadge.label} · ${t('REPORTING.ARCHIVED')}`, options: { ...reportBadge.options, variant: 'neutral' } } satisfies BadgeCell)
            : reportBadge ?? ({
                label:   t('REPORTING.NO_REPORT'),
                options: { variant: 'neutral', size: 'sm' },
              } satisfies BadgeCell),
          netRevenue: open ? '—' : this.currency.transform(fig.netRevenue, this.reportingCurrency(), this.periodAt(period)),
          ebitda:     open ? '—' : this.currency.transform(fig.ebitda, this.reportingCurrency(), this.periodAt(period)),
          ebitdaPct:  open || fig.ebitdaPct == null ? '—' : `${fig.ebitdaPct.toFixed(1)}%`,
          _figuresModified: !open && fig.modified,
          // Last version of the report (the one the row represents) and who touched it last.
          version:       report ? `v${report.version}` : '—',
          _versionSort:  report?.version ?? 0,
          _lastEditBy:   report?.lastEditedBy ?? null,
          _lastEditAt:   report?.lastEditedAt ? this.formatDateTime(report.lastEditedAt) : null,
          _lastEditSort: report?.lastEditedAt ?? '',
          revenue:   money(revenue),
          budget:    money(budget),
          gap:       signed(gap),
          gapPct:    pct(gapPct, true),
          costs:     money(costs),
          netResult: money(net),
          netPct:    pct(netPct),
          _gapTone:  gap == null || gap === 0 ? 0 : gap > 0 ? 1 : -1,
          _netNegative: (net ?? 0) < 0,
          _revenueSort: revenue ?? -Infinity,
          _budgetSort:  budget ?? -Infinity,
          _gapSort:     gap ?? -Infinity,
          _gapPctSort:  gapPct ?? -Infinity,
          _costsSort:   costs ?? -Infinity,
          _netSort:     net ?? -Infinity,
          _netPctSort:  netPct ?? -Infinity,

          // Sort keys (the displayed values are formatted strings) and the EBITDA % cell's colour.
          _periodSort:     period.periodYear * 100 + period.periodMonth,
          _statusSort:     PERIOD_STATUS_ORDER.indexOf(period.status),
          _reportSort:     report?.status ?? '',
          _netRevenueSort: open ? -Infinity : fig.netRevenue ?? 0,
          _ebitdaSort:     open ? -Infinity : fig.ebitda ?? 0,
          _ebitdaPctSort:  open || fig.ebitdaPct == null ? -Infinity : fig.ebitdaPct,
          _ebitdaNegative: !open && (fig.ebitdaPct ?? 0) < 0,

          // Read by the card view's subtitle.
          _reportBadge: reportBadge,
          _reportId:     report?.id ?? null,
          // Rule 2026-12-28: the month is closed from the report page, so a month without report
          // (an older one, OPEN or CLOSED) only offers to create it.
          _canGenerate:  !report && this.canManage(),
          // V174: « Modifier » opens the Template tab (custom values need FACT_MANAGE_COST);
          // archive / restore a finished report (FACT_MANAGE_PL_REPORT).
          _canEdit:      !!report && report.status !== 'SUPERSEDED' && this.canManagePeriod(),
          _canArchive:   !!report && !archived && ARCHIVABLE_STATUSES.includes(report.status) && this.canManage(),
          _canUnarchive: !!report && archived && this.canManage(),
          // V176: the whole report of the month, every version (soft delete); the month can then
          // be generated again. Ever accepted by the Groupe: also needs FACT_ACCEPT_PL_REPORT.
          _canDelete:    !!report && this.canManage() && (this.canAcceptReport() || !this.wasAccepted(period.id)),
          _report:       report,
          _period:       period,
        };
      });
  });

  /** Same table setup as the report detail's tables and the affaire page's TS tab:
   *  `tableTools` brings resizable columns and rows, the column picker, the reset button
   *  (next to "Filtres" in the toolbar) and a stable `rowId` (the period id). */
  readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    const filtered = this.periods().length > 0 && this.filteredPeriods().length === 0;
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: 8,
      emptyMessage: this.translate.instant(filtered ? 'REPORTING.DETAIL.TOOLBAR.NO_MATCH' : 'REPORTING.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  /** « Créer le rapport » and the report's Modifier / Archiver / Restaurer / Supprimer, in the
   *  row's ⋮ menu (column `_actions`, projected `<fact-row-actions>`). `hidden` keeps each to
   *  the rows where it applies — `_canGenerate`: a month without report + FACT_MANAGE_PL_REPORT;
   *  a row with none shows no menu. The close is on the report page (rule 2026-12-28). */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [{
      id:       'generate',
      icon:     'note_add',
      tooltip:  this.translate.instant('REPORTING.CREATE_REPORT'),
      hidden:   row => !row['_canGenerate'],
      disabled: () => this.generatingId() != null,
      onClick:  row => this.onGenerate(row['_period'] as PlPeriodDto),
    }, {
      id:       'edit',
      icon:     'edit',
      tooltip:  this.translate.instant('REPORTING.EDIT_REPORT'),
      hidden:   row => !row['_canEdit'],
      onClick:  row => this.onReportAction('edit', row),
    }, {
      id:       'archive',
      icon:     'inventory_2',
      tooltip:  this.translate.instant('REPORTING.ARCHIVE'),
      hidden:   row => !row['_canArchive'],
      disabled: () => this.archivingId() != null,
      onClick:  row => this.onReportAction('archive', row),
    }, {
      id:       'unarchive',
      icon:     'unarchive',
      tooltip:  this.translate.instant('REPORTING.UNARCHIVE'),
      hidden:   row => !row['_canUnarchive'],
      disabled: () => this.archivingId() != null,
      onClick:  row => this.onReportAction('unarchive', row),
    }, {
      id:       'delete',
      icon:     'delete',
      variant:  'danger',
      tooltip:  this.translate.instant('REPORTING.DELETE_REPORT'),
      hidden:   row => !row['_canDelete'],
      disabled: () => this.archivingId() != null,
      onClick:  row => this.onReportAction('delete', row),
    }];
  });

  onRowClick(row: TableRow): void {
    const reportId = row['_reportId'] as number | null;
    if (reportId != null) this.router.navigate([reportId], { relativeTo: this.route });
  }

  // ── Modifier / Archiver / Restaurer (V174) — table row actions and card actions ──

  /** Report being archived or restored — disables those buttons meanwhile. */
  archivingId = signal<number | null>(null);

  onReportAction(id: string, row: TableRow): void {
    const report = row['_report'] as PlReportDto | null;
    if (!report) return;
    if (id === 'edit') this.editReport(report);
    else if (id === 'archive') this.confirmArchive(report, true);
    else if (id === 'unarchive') this.confirmArchive(report, false);
    else if (id === 'delete') this.confirmDelete(report);
  }

  /** V176: soft delete of the whole report of the month, every version; the month goes back to
   *  « Aucun rapport » and « Générer » is offered again. */
  private confirmDelete(report: PlReportDto): void {
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const month = this.periods().find(p => p.id === report.plPeriodId);
    const label = month ? this.periodLabel(month) : '';
    const count = this.reports().filter(r => r.plPeriodId === report.plPeriodId).length;
    this.modal.open({
      title: t('REPORTING.DELETE_CONFIRM.TITLE'),
      body:  t(count > 1 ? 'REPORTING.DELETE_CONFIRM.TEXT_VERSIONS' : 'REPORTING.DELETE_CONFIRM.TEXT',
               { period: label, count }),
      size:  'sm',
      buttons: [
        { label: t('REPORTING.NEW_PERIOD_CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: t('REPORTING.DELETE'), variant: 'primary', icon: 'delete', action: ref => {
            ref.close();
            this.archivingId.set(report.id);
            this.reportSvc.deleteReport(report.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
              next: () => {
                this.archivingId.set(null);
                // The month goes with its reports (V178): off the list now, and free again in
                // « Nouvelle période ».
                this.reports.update(list => list.filter(r => r.plPeriodId !== report.plPeriodId));
                this.periods.update(list => list.filter(p => p.id !== report.plPeriodId));
                this.toast.success(t('REPORTING.DELETED_TOAST', { period: label }));
              },
              error: (err: unknown) => {
                this.archivingId.set(null);
                this.error.set(plErrorMessage(err, this.translate, 'REPORTING.DELETE_ERROR',
                  { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' }));
              },
            });
          } },
      ],
    });
  }

  /** Straight to the Template tab when its values may change; otherwise say why and offer the
   *  report, where « Nouvelle version » (or « Réouvrir » once accepted) is. */
  private editReport(report: PlReportDto): void {
    if (EDITABLE_STATUSES.includes(report.status)) {
      this.router.navigate([report.id], { relativeTo: this.route, queryParams: { tab: 'template' } });
      return;
    }
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    this.modal.open({
      title: t('REPORTING.EDIT_LOCKED.TITLE'),
      body:  t(report.status === 'GROUP_ACCEPTED' ? 'REPORTING.EDIT_LOCKED.TEXT_ACCEPTED' : 'REPORTING.EDIT_LOCKED.TEXT',
               { status: t(`REPORTING.REPORT_STATUS.${report.status}`) }),
      size:  'sm',
      buttons: [
        { label: t('REPORTING.NEW_PERIOD_CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: t('REPORTING.VIEW_REPORT'), variant: 'primary', action: ref => {
            ref.close();
            this.router.navigate([report.id], { relativeTo: this.route });
          } },
      ],
    });
  }

  private confirmArchive(report: PlReportDto, archive: boolean): void {
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const month = this.periods().find(p => p.id === report.plPeriodId);
    const label = month ? this.periodLabel(month) : '';
    this.modal.open({
      title: t(archive ? 'REPORTING.ARCHIVE_CONFIRM.TITLE' : 'REPORTING.UNARCHIVE_CONFIRM.TITLE'),
      body:  t(archive ? 'REPORTING.ARCHIVE_CONFIRM.TEXT' : 'REPORTING.UNARCHIVE_CONFIRM.TEXT', { period: label, n: report.version }),
      size:  'sm',
      buttons: [
        { label: t('REPORTING.NEW_PERIOD_CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: t(archive ? 'REPORTING.ARCHIVE' : 'REPORTING.UNARCHIVE'), variant: 'primary', action: ref => {
            ref.close();
            this.archivingId.set(report.id);
            const call = archive ? this.reportSvc.archive(report.id) : this.reportSvc.unarchive(report.id);
            call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
              next: updated => {
                this.archivingId.set(null);
                this.reports.update(list => list.map(r => (r.id === updated.id ? { ...r, ...updated } : r)));
                this.toast.success(t(archive ? 'REPORTING.ARCHIVED_TOAST' : 'REPORTING.UNARCHIVED_TOAST', { period: label }));
              },
              error: (err: unknown) => {
                this.archivingId.set(null);
                this.error.set(plErrorMessage(err, this.translate, 'REPORTING.ARCHIVE_ERROR',
                  { notFoundKey: 'REPORTING.ERRORS.REPORT_GONE' }));
              },
            });
          } },
      ],
    });
  }

  // ── Header "Actions" menu ─────────────────────────────────────────────────
  /** Unlike 'calendar'/'budget' (readable at the broad `FACT_VIEW_PL_REPORT` route guard,
   *  edit gated inside each component), every single `pl-catalogue` endpoint requires
   *  `FACT_ADMIN_PL_CATALOGUE` — showing this item to someone without it would only lead to
   *  a screen where every call 403s, so it's gated here instead. */
  readonly canAdminCatalogue = computed(() => this.userStore.hasPermission('FACT_ADMIN_PL_CATALOGUE'));

  readonly actionItems = computed<PlActionsMenuItem[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    // « Nouvelle période » moved to the sidebar's create button (see _sideNavAction).
    return [
      { id: 'calendar', icon: 'calendar_month', label: t('REPORTING.CALENDAR.TITLE') },
      { id: 'budget',   icon: 'request_quote',  label: t('REPORTING.BUDGET.TITLE') },
      ...(this.canAdminCatalogue()
        ? [{ id: 'pl-catalogue', icon: 'rule', label: t('REPORTING.PL_CATALOGUE.TITLE') }]
        : []),
    ];
  });

  onActionItem(id: string): void {
    if (id === 'calendar') this.goToCalendar();
    else if (id === 'budget') this.goToBudget();
    else if (id === 'pl-catalogue') this.goToPlCatalogue();
  }

  goToBudget(): void {
    this.router.navigate(['budget'], { relativeTo: this.route });
  }

  goToCalendar(): void {
    this.router.navigate(['calendar'], { relativeTo: this.route });
  }

  goToPlCatalogue(): void {
    this.router.navigate(['pl-catalogue'], { relativeTo: this.route });
  }

  /** Projected button in the 'report' cell — stops the click from also firing `rowClick`.
   *  No event from the card view: `daf-entity-card` already stops its action clicks. */
  onGenerate(period: PlPeriodDto, event?: MouseEvent): void {
    event?.stopPropagation();
    if (this.generatingId() != null) return;
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    this.generatingId.set(period.id);
    this.openProgress(t('REPORTING.PROGRESS.GENERATE_TITLE', { period: this.periodLabel(period) }),
      t('REPORTING.NEW_PERIOD_CREATING'), t('REPORTING.NEW_PERIOD_CREATING_HINT'));
    this.reportSvc.generateFromPeriod(period.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: report => {
        this.reports.update(list => [...list, report]);
        this.generatingId.set(null);
        this.closeProgress();
        this.toast.success(t('REPORTING.PROGRESS.GENERATED', { period: this.periodLabel(period) }));
        this.router.navigate([report.id], { relativeTo: this.route });
      },
      error: (err: unknown) => {
        this.generatingId.set(null);
        this.failProgress(plErrorMessage(err, this.translate, 'REPORTING.GENERATE_ERROR',
          { notFoundKey: 'REPORTING.ERRORS.PERIOD_GONE' }));
      },
    });
  }

  // ── Create period ────────────────────────────────────────────────────────

  private readonly newPeriodTpl = viewChild.required<TemplateRef<unknown>>('newPeriodTpl');
  private newPeriodRef: ModalRef | null = null;

  private readonly currentYear  = new Date().getFullYear();
  private readonly currentMonth = new Date().getMonth() + 1;

  newPeriodYear  = signal<number>(this.currentYear);
  newPeriodMonth = signal<number>(this.currentMonth);
  /** Pre-filled with the page's country, changeable — the period need not be for it. */
  newPeriodPaysId = signal<number>(0);

  /** `daf-select` and not the page's `app-pays-flag-select`: that one drops its list in
   *  place, where the modal's scrolling body would clip it; `daf-select` portals its panel
   *  to <body>. The flags come along through `imageUrl`. */
  readonly newPeriodPaysOptions = computed<SelectOption[]>(() =>
    this.paysList().map(p => ({
      value:    String(p.id),
      label:    `${paysLabel(p, this.translate.currentLang())} (${p.isoCode})`,
      imageUrl: flagDataUri(p.isoCode) || undefined,
    })));

  onNewPeriodPaysSelected(values: string[]): void {
    const id = Number(values[0]);
    if (!Number.isFinite(id) || id <= 0 || id === this.newPeriodPaysId()) return;
    this.newPeriodPaysId.set(id);
    this.createPeriodError.set(null);
    this.loadNewPeriodTaken(id);
  }
  creatingPeriod = signal(false);
  /** The manual P&L inputs typed when creating the report (2026-12-29): the close window's fields,
   *  same behaviour (written on the month), shown here so the first figures include them. */
  readonly newPeriodInputs = new ClosePeriodModel();
  createPeriodError = signal<string | null>(null);

  // Month calendar: same window as the old year select (current year −1 … +1).
  readonly newPeriodMin = `${this.currentYear - 1}-01`;
  readonly newPeriodMax = `${this.currentYear + 1}-12`;

  readonly newPeriodLocale = computed(() => (this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR'));

  /** `AAAA-MM` of the picked month — null while none is picked (`newPeriodMonth` = 0). */
  readonly newPeriodYm = computed<string | null>(() => this.newPeriodMonth() > 0
    ? `${this.newPeriodYear()}-${String(this.newPeriodMonth()).padStart(2, '0')}` : null);

  /** Periods of the pays picked in the modal when it is not the page's one (fetched on change). */
  private readonly newPeriodOtherPeriods = signal<PlPeriodDto[]>([]);
  private readonly newPeriodOtherReports = signal<PlReportDto[]>([]);
  readonly newPeriodTakenLoading = signal(false);
  private newPeriodFetchSeq = 0;

  /** Periods that already exist for the modal's pays: the page's list, or the fetched one. */
  private readonly newPeriodExisting = computed(() =>
    this.newPeriodPaysId() === this.paysId() ? this.periods() : this.newPeriodOtherPeriods());

  /** Ids of the modal pays' periods that have a report (any version). */
  private readonly newPeriodReported = computed(() => new Set(
    (this.newPeriodPaysId() === this.paysId() ? this.reports() : this.newPeriodOtherReports())
      .map(r => r.plPeriodId)));

  /**
   * Months that cannot be created — greyed in the calendar, dot in the table badge's colour.
   * An OPEN month without any report stays pickable: the table hides it, and the server
   * generates its report on the existing period (createFromMonth).
   */
  readonly newPeriodTaken = computed<Record<string, MonthCalendarTaken>>(() => {
    this.translate.currentLang();
    const exists = this.translate.instant('REPORTING.NEW_PERIOD_EXISTS');
    const map: Record<string, MonthCalendarTaken> = {};
    const reported = this.newPeriodReported();
    for (const p of this.newPeriodExisting()) {
      if (p.status === 'OPEN' && !reported.has(p.id)) continue;
      map[this.periodAt(p)] = {
        title: `${exists} (${this.translate.instant(`REPORTING.PERIOD_STATUS.${p.status}`)})`,
        dot:   PERIOD_STATUS_DOT[p.status] ?? 'bg-outline',
      };
    }
    return map;
  });

  /** « Décembre 2026 · Tunisie (TN) » — what « Créer » is about to create. */
  readonly newPeriodSummary = computed(() => {
    const v = this.newPeriodYm();
    if (!v) return null;
    const month = new Intl.DateTimeFormat(this.newPeriodLocale(), { month: 'long', year: 'numeric' })
      .format(new Date(this.newPeriodYear(), this.newPeriodMonth() - 1, 1));
    const pays = this.newPeriodPaysOptions().find(o => o.value === String(this.newPeriodPaysId()))?.label;
    return `${month.charAt(0).toUpperCase()}${month.slice(1)}${pays ? ` · ${pays}` : ''}`;
  });

  onNewPeriodMonthPicked(values: string[]): void {
    const [y, m] = (values[0] ?? '').split('-').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return;
    this.newPeriodYear.set(y);
    this.newPeriodMonth.set(m);
    this.createPeriodError.set(null);
  }

  /** Current month when it is still free, otherwise nothing (the user picks). */
  private preselectNewPeriodMonth(): void {
    const now = `${this.currentYear}-${String(this.currentMonth).padStart(2, '0')}`;
    const free = !this.newPeriodTaken()[now];
    this.newPeriodYear.set(this.currentYear);
    this.newPeriodMonth.set(free ? this.currentMonth : 0);
  }

  /** The picked month became taken (pays changed): drop it rather than send a duplicate. */
  private dropTakenNewPeriodMonth(): void {
    const v = this.newPeriodYm();
    if (v && this.newPeriodTaken()[v]) this.newPeriodMonth.set(0);
  }

  private loadNewPeriodTaken(paysId: number): void {
    const seq = ++this.newPeriodFetchSeq;
    if (paysId === this.paysId()) {
      this.newPeriodTakenLoading.set(false);
      this.dropTakenNewPeriodMonth();
      return;
    }
    this.newPeriodOtherPeriods.set([]);
    this.newPeriodOtherReports.set([]);
    this.newPeriodTakenLoading.set(true);
    forkJoin({
      periods: this.periodSvc.getPeriods(paysId),
      reports: this.reportSvc.getReports(paysId),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ periods, reports }) => {
        if (seq !== this.newPeriodFetchSeq) return;
        this.newPeriodOtherReports.set(reports);
        this.newPeriodOtherPeriods.set(periods);
        this.newPeriodTakenLoading.set(false);
        this.dropTakenNewPeriodMonth();
      },
      // Unknown periods: the server still refuses a duplicate (RG_PERIOD_DUPLICATE).
      error: () => { if (seq === this.newPeriodFetchSeq) this.newPeriodTakenLoading.set(false); },
    });
  }

  openCreatePeriod(): void {
    this.createPeriodError.set(null);
    this.newPeriodFetchSeq++;
    this.newPeriodTakenLoading.set(false);
    this.newPeriodPaysId.set(this.paysId());
    this.newPeriodInputs.clear();
    this.preselectNewPeriodMonth();
    const t = (k: string) => this.translate.instant(k);
    this.newPeriodRef = this.modal.open({
      minWidth:    '420px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t('REPORTING.NEW_PERIOD_TITLE'),
      icon:  'add_chart',
      body:  this.newPeriodTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: t('REPORTING.NEW_PERIOD_CANCEL'), variant: 'secondary', action: () => this.closeCreatePeriod() },
        { label: t('REPORTING.NEW_PERIOD_CREATE_REPORT'), variant: 'primary', icon: 'note_add', action: () => this.submitCreatePeriod() },
      ],
    });
  }

  closeCreatePeriod(): void {
    this.newPeriodRef?.close();
    this.newPeriodRef = null;
  }

  submitCreatePeriod(): void {
    if (this.creatingPeriod()) return;
    // Lib modal buttons cannot be disabled once open: the guard lives here.
    if (!this.newPeriodYm() || this.newPeriodTakenLoading()) {
      this.createPeriodError.set(this.translate.instant('REPORTING.NEW_PERIOD_PICK_MONTH'));
      return;
    }
    this.creatingPeriod.set(true);
    this.createPeriodError.set(null);
    // Rule 2026-12-28: choosing the month creates it AND generates its report, which opens
    // right away; the month is closed later, from the report page.
    this.reportSvc.createFromMonth({
      paysId:      this.newPeriodPaysId() || this.paysId(),
      periodYear:  this.newPeriodYear(),
      periodMonth: this.newPeriodMonth(),
      inputs:      this.newPeriodInputs.request(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: report => {
        this.creatingPeriod.set(false);
        this.closeCreatePeriod();
        this.toast.success(this.translate.instant('REPORTING.NEW_PERIOD_CREATED'));
        this.router.navigate([report.id], { relativeTo: this.route });
      },
      error: (err: unknown) => {
        this.creatingPeriod.set(false);
        this.createPeriodError.set(plErrorMessage(err, this.translate, 'REPORTING.NEW_PERIOD_ERROR'));
      },
    });
  }

  // (« Clôturer la période » moved to the report page, rule 2026-12-28: PlClosePeriodFormComponent.)

}
