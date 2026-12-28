import { Component, DestroyRef, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { rememberPageState } from '../../core/page-state';
import { injectFlagEntity } from '../../core/flag-entity';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { DecimalPipe } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, BadgeOptions, DafCellDirective, DataTableComponent,
  FilterField, FilterResult, FormFieldComponent, MetricCardComponent, MetricCardOptions, MetricDelta,
  ModalRef, ModalService, PageComponent, PageHeaderComponent, SearchToolbarComponent,
  SearchToolbarFilterConfig, SelectComponent, SelectOption,
  TableAction, TableColumn, TableConfig, TableRow, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { PlPeriodCardsSectionComponent } from './pl-period-cards-section.component';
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
import { ToastService } from '../../core/toast.service';
import { CurrencyContextService } from '../../core/currency-context.service';
import { CurrencyRateService } from '../../core/currency-rate.service';
import { CurrencyDisplayService } from '../../core/currency-display.service';
import { sumInCurrency } from '../../shared/display-sum';
import { PlPeriodService } from './pl-period.service';
import { PlReportService } from './pl-report.service';
import { PlCloseBlockingLine, PlPeriodDto, PlPeriodStatus, PlReportDto, PlReportStatus } from './pl-reporting.model';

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

/** Report statuses still waiting on someone in the F.08 workflow — the "à traiter" KPI. */
const PENDING_REPORT_STATUSES: PlReportStatus[] = ['SUBMITTED', 'CD_ENDORSED', 'AMENDMENT_REQUESTED'];

/** Filter value for "period without any report" in the report-status filter. */
const NO_REPORT_FILTER = 'NONE';

/** Archive filter: hidden by default, only the archived ones, or everything (V174). */
const ARCHIVE_ACTIVE = '';
const ARCHIVE_ONLY = 'ARCHIVED';
const ARCHIVE_ALL = 'ALL';

/** A report can be archived once finished: accepted (Groupe) or replaced. */
const ARCHIVABLE_STATUSES: PlReportStatus[] = ['GROUP_ACCEPTED', 'SUPERSEDED'];
/** Custom values (« Modifier ») only change while the report is a draft or sent back. */
const EDITABLE_STATUSES: PlReportStatus[] = ['DRAFT', 'AMENDMENT_REQUESTED'];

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
    TranslatePipe, DecimalPipe, PageComponent, PageHeaderComponent,
    DataTableComponent, DafCellDirective,
    FormFieldComponent, SelectComponent, MetricCardComponent, SearchToolbarComponent,
    PlPeriodCardsSectionComponent, PlActionsMenuComponent, MonthCalendarComponent,
    PageGuideComponent, RowActionsMenuComponent,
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
  /** Cost lines that refused the last close (422 `blockingLines`), shown as links under the error. */
  closeBlockingLines = signal<PlCloseBlockingLine[]>([]);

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
      error: () => {
        this.firstLoad.set(false);
        this.error.set(this.translate.instant('REPORTING.ERROR_PAYS'));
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
    this.closeBlockingLines.set([]);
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
      error: () => {
        this.error.set(this.translate.instant('REPORTING.LOAD_ERROR'));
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
                                       grossRevenue2: number | null; ebitdaPct: number | null; modified: boolean } {
    const r = this.currentReportFor(p.id);
    if (r && r.ebitda != null) {
      return { netRevenue: r.netRevenue ?? null, ebitda: r.ebitda, grossRevenue2: r.grossRevenue2 ?? null,
               ebitdaPct: r.ebitdaPct ?? null, modified: !!r.figuresModified };
    }
    return { netRevenue: p.netRevenueLocal, ebitda: p.ebitda, grossRevenue2: p.grossRevenue2Local,
             ebitdaPct: p.ebitdaPct, modified: false };
  }

  private periodLabel(p: PlPeriodDto): string {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const label = new Date(p.periodYear, p.periodMonth - 1, 1)
      .toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  // ── KPIs ─────────────────────────────────────────────────────────────────
  /**
   * The year the KPI row sums over: the one picked in the filter panel, otherwise the
   * latest year that has at least one period (the current year when there is none yet).
   * Only the year filter feeds the KPIs — status/search filters narrow the table, not the
   * totals, so the tiles stay a stable picture of the year.
   */
  readonly kpiYear = computed<number>(() => {
    const picked = Number(this.filterYear());
    if (picked > 0) return picked;
    const years = this.periods().map(p => p.periodYear);
    return years.length ? Math.max(...years) : this.currentYear;
  });

  /** Periods of `kpiYear` that are no longer OPEN — amounts are only snapshotted on close. */
  private readonly closedPeriodsOfYear = computed(() =>
    this.periods()
      .filter(p => p.periodYear === this.kpiYear() && p.status !== 'OPEN')
      .sort((a, b) => a.periodMonth - b.periodMonth));

  private readonly sum = (pick: (p: PlPeriodDto) => number | null | undefined) =>
    this.closedPeriodsOfYear().reduce((acc, p) => acc + (pick(p) ?? 0), 0);

  readonly kpiNetRevenue = computed(() => this.sum(p => this.figuresOf(p).netRevenue));
  readonly kpiEbitda     = computed(() => this.sum(p => this.figuresOf(p).ebitda));

  /** Same base as the backend's per-period `ebitdaPct`: EBITDA / Gross Revenue 2. */
  readonly kpiMargin = computed<number | null>(() => {
    const gr2 = this.sum(p => this.figuresOf(p).grossRevenue2);
    return gr2 === 0 ? null : (this.kpiEbitda() / gr2) * 100;
  });

  /** Current reports still in the workflow, across every period of the selected pays. */
  private readonly pendingReports = computed(() =>
    this.periods()
      .map(p => this.currentReportFor(p.id))
      .filter((r): r is PlReportDto => r != null && PENDING_REPORT_STATUSES.includes(r.status)));

  readonly pendingReportsCount = computed(() => this.pendingReports().length);

  /** Mois d'une période (« YYYY-MM ») : taux moyen de ce mois, comme le calcul du P&L. */
  private periodAt(p: PlPeriodDto): string {
    return `${p.periodYear}-${String(p.periodMonth).padStart(2, '0')}`;
  }

  /** Cumul de l'année dans la devise d'affichage : chaque période convertie au taux moyen de son
   *  mois puis additionnée, comme le P&L — et non le total converti d'un seul taux. */
  private yearTotalDisplay(selector: (p: PlPeriodDto) => number | null | undefined): string {
    const periods = this.closedPeriodsOfYear();
    if (!periods.length) return '—';
    const target = this.displaySvc.selectedCurrency();
    const sum = sumInCurrency(this.rates, target, periods.map(p => ({
      amount: Number(selector(p) ?? 0), currency: this.reportingCurrency(), at: this.periodAt(p),
    })));
    return this.currency.transform(sum.amount, target, undefined, sum.approximate);
  }

  readonly kpiNetRevenueDisplay = computed(() => this.yearTotalDisplay(p => this.figuresOf(p).netRevenue));
  readonly kpiEbitdaDisplay = computed(() => this.yearTotalDisplay(p => this.figuresOf(p).ebitda));
  readonly kpiMarginDisplay = computed(() => {
    const m = this.kpiMargin();
    return m == null ? '—' : `${m.toFixed(1)}%`;
  });

  readonly kpiNetRevenueLabel = computed(() => this.kpiLabel('NET_REVENUE'));
  readonly kpiEbitdaLabel     = computed(() => this.kpiLabel('EBITDA'));
  readonly kpiMarginLabel     = computed(() => this.kpiLabel('MARGIN'));
  readonly kpiPendingLabel    = computed(() => this.kpiLabel('PENDING'));

  private kpiLabel(kpi: string): string {
    this.translate.currentLang();
    return this.translate.instant(`REPORTING.KPI.${kpi}`, { year: this.kpiYear() });
  }

  readonly kpiNetRevenueOptions = computed<MetricCardOptions>(() => ({
    icon: 'trending_up', iconColor: 'text-primary', iconBg: 'bg-primary/10',
    deltaColor: 'text-on-surface-variant',
    ...this.help('NET_REVENUE'),
  }));

  readonly kpiEbitdaOptions = computed<MetricCardOptions>(() => ({
    icon: 'account_balance_wallet',
    ...(this.kpiEbitda() < 0
      ? { iconColor: 'text-danger', iconBg: 'bg-danger/10', valueColor: 'text-danger' }
      : { iconColor: 'text-teal', iconBg: 'bg-teal/10' }),
    ...this.help('EBITDA'),
  }));

  readonly kpiMarginOptions = computed<MetricCardOptions>(() => {
    const delta = this.marginVariation();
    return {
      icon: 'percent', iconColor: 'text-secondary', iconBg: 'bg-secondary/10',
      ...((this.kpiMargin() ?? 0) < 0 ? { valueColor: 'text-danger' } : {}),
      deltaColor: delta == null || delta === 0 ? 'text-on-surface-variant'
        : delta > 0 ? 'text-success' : 'text-danger',
      ...this.help('MARGIN'),
    };
  });

  readonly kpiPendingOptions = computed<MetricCardOptions>(() => ({
    icon: 'pending_actions',
    ...(this.pendingReports().length > 0
      ? { iconColor: 'text-warning', iconBg: 'bg-warning/10', valueColor: 'text-warning' }
      : { iconColor: 'text-secondary', iconBg: 'bg-secondary/10' }),
    deltaColor: 'text-on-surface-variant',
    ...this.help('PENDING'),
  }));

  private help(kpi: string): Pick<MetricCardOptions, 'help' | 'helpTitle'> {
    this.translate.currentLang();
    return {
      helpTitle: this.translate.instant(`REPORTING.KPI.${kpi}`, { year: this.kpiYear() }),
      help:      this.translate.instant(`REPORTING.KPI.${kpi}_HELP`),
    };
  }

  readonly kpiNetRevenueDelta = computed<MetricDelta | null>(() => {
    this.translate.currentLang();
    const n = this.closedPeriodsOfYear().length;
    return { value: this.translate.instant('REPORTING.KPI.CLOSED_COUNT', { n }) };
  });

  /** EBITDA % of the last closed month minus the one before it, in points. */
  private readonly marginVariation = computed<number | null>(() => {
    const closed = this.closedPeriodsOfYear().map(p => this.figuresOf(p).ebitdaPct)
      .filter((v): v is number => v != null);
    if (closed.length < 2) return null;
    return closed[closed.length - 1] - closed[closed.length - 2];
  });

  readonly kpiMarginDelta = computed<MetricDelta | null>(() => {
    const d = this.marginVariation();
    if (d == null) return null;
    this.translate.currentLang();
    const sign = d > 0 ? '+' : '';
    return {
      value: this.translate.instant('REPORTING.KPI.MARGIN_DELTA', { delta: `${sign}${d.toFixed(1)}` }),
      direction: d > 0 ? 'up' : d < 0 ? 'down' : 'neutral',
    };
  });

  readonly kpiPendingDelta = computed<MetricDelta | null>(() => {
    this.translate.currentLang();
    const count = (s: PlReportStatus) => this.pendingReports().filter(r => r.status === s).length;
    const parts = [
      { n: count('SUBMITTED'),           key: 'REPORTING.KPI.TO_ENDORSE' },
      { n: count('CD_ENDORSED'),         key: 'REPORTING.KPI.TO_ACCEPT' },
      { n: count('AMENDMENT_REQUESTED'), key: 'REPORTING.KPI.TO_AMEND' },
    ].filter(p => p.n > 0).map(p => this.translate.instant(p.key, { n: p.n }));
    return { value: parts.length ? parts.join(' · ') : this.translate.instant('REPORTING.KPI.NOTHING_PENDING') };
  });

  // ── Search & filters (client-side: the whole pays' periods are already loaded) ──
  searchText         = signal('');
  filterYear         = signal('');
  filterPeriodStatus = signal('');
  filterReportStatus = signal('');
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
      { name: 'periodStatus', label: t('REPORTING.FILTER.PERIOD_STATUS'), type: 'select',
        options: [all, ...(Object.keys(PERIOD_STATUS_VARIANT) as PlPeriodStatus[])
          .map(s => ({ value: s, label: t(`REPORTING.PERIOD_STATUS.${s}`) }))] },
      { name: 'reportStatus', label: t('REPORTING.FILTER.REPORT_STATUS'), type: 'select',
        options: [all, { value: NO_REPORT_FILTER, label: t('REPORTING.NO_REPORT') },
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
        periodStatus: this.filterPeriodStatus() ? [this.filterPeriodStatus()] : [],
        reportStatus: this.filterReportStatus() ? [this.filterReportStatus()] : [],
        archive:      this.filterArchive()      ? [this.filterArchive()]      : [],
      },
    };
  });

  applyFilters(result: FilterResult): void {
    this.filterYear.set((result['year'] as string | null) ?? '');
    this.filterPeriodStatus.set((result['periodStatus'] as string | null) ?? '');
    this.filterReportStatus.set((result['reportStatus'] as string | null) ?? '');
    this.filterArchive.set((result['archive'] as string | null) ?? ARCHIVE_ACTIVE);
  }

  resetFilters(): void {
    this.filterYear.set('');
    this.filterPeriodStatus.set('');
    this.filterReportStatus.set('');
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
      if (status && p.status !== status) return false;
      if (archive !== ARCHIVE_ALL) {
        const archived = !!this.currentReportFor(p.id)?.archivedAt;
        if (archive === ARCHIVE_ONLY ? !archived : archived) return false;
      }
      if (report) {
        const current = this.currentReportFor(p.id);
        if (report === NO_REPORT_FILTER ? current != null : current?.status !== report) return false;
      }
      return !q || this.periodLabel(p).toLowerCase().includes(q);
    });
  });

  // ── View mode (cards / table) — same toggle as the recouvrement dashboard ──
  viewMode = signal<'grid' | 'list'>('grid');

  /** Recherche, filtres et vue gardés en changeant de page Finance. */
  private readonly memory = rememberPageState('reporting.list', {
    searchText: this.searchText, filterYear: this.filterYear,
    filterPeriodStatus: this.filterPeriodStatus, filterReportStatus: this.filterReportStatus,
    filterArchive: this.filterArchive, viewMode: this.viewMode,
  });

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('REPORTING.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('REPORTING.VIEW_LIST') },
    ];
  });

  /** Only rendered in list mode — the toolbar's column tools follow it (null in grid mode). */
  protected readonly plTable = viewChild(DataTableComponent);

  // ── Table ────────────────────────────────────────────────────────────────
  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'period',       label: t('REPORTING.TABLE.PERIOD'), type: 'text',   sortable: true,
        sortAccessor: (row: TableRow) => row['_periodSort'] as number },
      { key: 'periodStatus', label: t('REPORTING.TABLE.STATUS'), type: 'badge', sortable: true,
        sortAccessor: (row: TableRow) => row['_statusSort'] as number },
      { key: 'report',       label: t('REPORTING.TABLE.REPORT'), type: 'badge', sortable: true,
        sortAccessor: (row: TableRow) => row['_reportSort'] as string },
      { key: 'netRevenue',   label: t('REPORTING.TABLE.NET_REVENUE'), type: 'text', sortable: true, align: 'right',
        sortAccessor: (row: TableRow) => row['_netRevenueSort'] as number },
      { key: 'ebitda',       label: t('REPORTING.TABLE.EBITDA'), type: 'text',   sortable: true, align: 'right',
        sortAccessor: (row: TableRow) => row['_ebitdaSort'] as number },
      { key: 'ebitdaPct',    label: t('REPORTING.TABLE.EBITDA_PCT'), type: 'custom', sortable: true, align: 'right',
        sortAccessor: (row: TableRow) => row['_ebitdaPctSort'] as number },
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
        // An OPEN period has no snapshot yet: its amounts are not figures, show a dash.
        const open = period.status === 'OPEN';
        const fig = this.figuresOf(period);
        const archived = !!report?.archivedAt;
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
          _canGenerate:  period.status === 'CLOSED' && !report && this.canManage(),
          _canClose:     period.status === 'OPEN' && this.canManagePeriod(),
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

  /** "Clôturer", "Générer le rapport" and the report's Modifier / Archiver / Restaurer /
   *  Supprimer, in the row's ⋮ menu (column `_actions`, projected
   *  `<fact-row-actions>`; they used to be full buttons inside the status / report cells).
   *  `hidden` keeps each to the rows where it applies — `_canClose`: OPEN period +
   *  FACT_MANAGE_COST; `_canGenerate`: CLOSED period without report + FACT_MANAGE_PL_REPORT;
   *  a row with none shows no menu. */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [{
      id:       'close',
      icon:     'lock',
      tooltip:  this.translate.instant('REPORTING.CLOSE_PERIOD'),
      hidden:   row => !row['_canClose'],
      disabled: row => this.closingId() === row['id'],
      onClick:  row => this.openClosePeriod(row['_period'] as PlPeriodDto),
    }, {
      id:       'generate',
      icon:     'auto_awesome',
      tooltip:  this.translate.instant('REPORTING.GENERATE'),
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
                this.reports.update(list => list.filter(r => r.plPeriodId !== report.plPeriodId));
                this.toast.success(t('REPORTING.DELETED_TOAST', { period: label }));
              },
              error: (err: { error?: { detail?: string; message?: string } }) => {
                this.archivingId.set(null);
                this.error.set(err?.error?.detail ?? err?.error?.message ?? t('REPORTING.DELETE_ERROR'));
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
              error: (err: { error?: { detail?: string; message?: string } }) => {
                this.archivingId.set(null);
                this.error.set(err?.error?.detail ?? err?.error?.message ?? t('REPORTING.ARCHIVE_ERROR'));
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
    const canCreate = this.canManagePeriod();
    return [
      ...(canCreate ? [{ id: 'new-period', icon: 'add_chart', label: t('REPORTING.NEW_PERIOD') }] : []),
      { id: 'calendar', icon: 'calendar_month', label: t('REPORTING.CALENDAR.TITLE'), separatorBefore: canCreate },
      { id: 'budget',   icon: 'request_quote',  label: t('REPORTING.BUDGET.TITLE') },
      ...(this.canAdminCatalogue()
        ? [{ id: 'pl-catalogue', icon: 'rule', label: t('REPORTING.PL_CATALOGUE.TITLE') }]
        : []),
    ];
  });

  onActionItem(id: string): void {
    if (id === 'new-period') this.openCreatePeriod();
    else if (id === 'calendar') this.goToCalendar();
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
    this.generatingId.set(period.id);
    this.reportSvc.generateFromPeriod(period.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: report => {
        this.reports.update(list => [...list, report]);
        this.generatingId.set(null);
      },
      error: () => {
        this.generatingId.set(null);
        this.error.set(this.translate.instant('REPORTING.GENERATE_ERROR'));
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
  readonly newPeriodTakenLoading = signal(false);
  private newPeriodFetchSeq = 0;

  /** Periods that already exist for the modal's pays: the page's list, or the fetched one. */
  private readonly newPeriodExisting = computed(() =>
    this.newPeriodPaysId() === this.paysId() ? this.periods() : this.newPeriodOtherPeriods());

  /** Months already holding a period — greyed in the calendar, dot in the table badge's colour. */
  readonly newPeriodTaken = computed<Record<string, MonthCalendarTaken>>(() => {
    this.translate.currentLang();
    const exists = this.translate.instant('REPORTING.NEW_PERIOD_EXISTS');
    const map: Record<string, MonthCalendarTaken> = {};
    for (const p of this.newPeriodExisting()) {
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
    this.newPeriodTakenLoading.set(true);
    this.periodSvc.getPeriods(paysId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        if (seq !== this.newPeriodFetchSeq) return;
        this.newPeriodOtherPeriods.set(list);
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
        { label: t('REPORTING.NEW_PERIOD_CREATE'), variant: 'primary', icon: 'add', action: () => this.submitCreatePeriod() },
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
    this.periodSvc.createPeriod({
      paysId:      this.newPeriodPaysId() || this.paysId(),
      periodYear:  this.newPeriodYear(),
      periodMonth: this.newPeriodMonth(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: period => {
        this.creatingPeriod.set(false);
        this.closeCreatePeriod();
        // Created for another country: switch the page to it so the new period shows
        // (selectPays reloads that country's periods and reports).
        if (period.paysId !== this.paysId()) this.selectPays(period.paysId);
        else this.periods.update(list => [...list, period]);
      },
      error: (err: unknown) => {
        this.creatingPeriod.set(false);
        const e = err as { error?: { detail?: string; message?: string } };
        this.createPeriodError.set(e?.error?.detail ?? e?.error?.message
          ?? this.translate.instant('REPORTING.NEW_PERIOD_ERROR'));
      },
    });
  }

  // ── Close period ─────────────────────────────────────────────────────────

  private readonly closePeriodTpl = viewChild.required<TemplateRef<unknown>>('closePeriodTpl');
  private closePeriodRef: ModalRef | null = null;
  private periodBeingClosed: PlPeriodDto | null = null;

  closingId = signal<number | null>(null);
  closeIntersedeInbound     = signal<number | null>(null);
  closeIntersedeOutbound    = signal<number | null>(null);
  closeSalaryRecharges      = signal<number | null>(null);
  closeOtherCostRecharges   = signal<number | null>(null);
  /** Every manual P&L input is entered here, at close (rule 2026-12-22): rows 4 (fallback),
   *  5, 22, 44 and 45 travel in the same close request as the waterfall fields. */
  closeAverageFte           = signal<number | null>(null);
  closeOrderIntake          = signal<number | null>(null);
  closeNormalization        = signal<number | null>(null);
  closeExtraordinaryCosts   = signal<number | null>(null);
  closeExtraordinaryRevenue = signal<number | null>(null);
  closeWipClaimAtRisk       = signal<number | null>(null);
  closePayablesIco          = signal<number | null>(null);
  closePayablesVat          = signal<number | null>(null);
  closePayablesClaimAtRisk  = signal<number | null>(null);
  closeInvoicesToReceive    = signal<number | null>(null);

  /** Projected button in the 'periodStatus' cell — stops the click from also firing `rowClick`.
   *  No event from the card view (see `onGenerate`). */
  openClosePeriod(period: PlPeriodDto, event?: MouseEvent): void {
    event?.stopPropagation();
    this.periodBeingClosed = period;
    // Reopened after a refused close of this same period: keep what was typed.
    if (this.closeDraftPeriodId === period.id) {
      this.openClosePeriodModal();
      return;
    }
    this.closeDraftPeriodId = null;
    this.closeIntersedeInbound.set(null);
    this.closeIntersedeOutbound.set(null);
    this.closeSalaryRecharges.set(null);
    this.closeOtherCostRecharges.set(null);
    this.closeAverageFte.set(period.averageFte ?? null);
    this.closeOrderIntake.set(period.orderIntake ?? null);
    this.closeNormalization.set(period.normalization ?? null);
    this.closeExtraordinaryCosts.set(period.extraordinaryCosts ?? null);
    this.closeExtraordinaryRevenue.set(period.extraordinaryRevenue ?? null);
    this.closeWipClaimAtRisk.set(period.wipClaimAtRisk ?? null);
    this.closePayablesIco.set(period.payablesIco ?? null);
    this.closePayablesVat.set(period.payablesVat ?? null);
    this.closePayablesClaimAtRisk.set(period.payablesClaimAtRisk ?? null);
    this.closeInvoicesToReceive.set(period.invoicesToReceive ?? null);
    this.openClosePeriodModal();
  }

  /** Period whose close was refused: its typed inputs are kept for the next try. */
  private closeDraftPeriodId: number | null = null;

  private openClosePeriodModal(): void {
    const t = (k: string) => this.translate.instant(k);
    this.closePeriodRef = this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t('REPORTING.CLOSE_PERIOD_TITLE'),
      icon:  'lock',
      body:  this.closePeriodTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: t('REPORTING.NEW_PERIOD_CANCEL'), variant: 'secondary', action: () => this.closeClosePeriodModal() },
        { label: t('REPORTING.CLOSE_PERIOD'), variant: 'primary', icon: 'lock', action: () => this.submitClosePeriod() },
      ],
    });
  }

  closeClosePeriodModal(): void {
    this.closePeriodRef?.close();
    this.closePeriodRef = null;
    this.periodBeingClosed = null;
  }

  submitClosePeriod(): void {
    const period = this.periodBeingClosed;
    if (!period || this.closingId() != null) return;
    this.closingId.set(period.id);
    this.error.set(null);
    this.closeBlockingLines.set([]);
    this.periodSvc.closePeriod(period.id, {
      intersedeInbound:     this.closeIntersedeInbound(),
      intersedeOutbound:    this.closeIntersedeOutbound(),
      salaryRecharges:      this.closeSalaryRecharges(),
      otherCostRecharges:   this.closeOtherCostRecharges(),
      averageFte:           this.closeAverageFte(),
      orderIntake:          this.closeOrderIntake(),
      normalization:        this.closeNormalization(),
      extraordinaryCosts:   this.closeExtraordinaryCosts(),
      extraordinaryRevenue: this.closeExtraordinaryRevenue(),
      wipClaimAtRisk:       this.closeWipClaimAtRisk(),
      payablesIco:          this.closePayablesIco(),
      payablesVat:          this.closePayablesVat(),
      payablesClaimAtRisk:  this.closePayablesClaimAtRisk(),
      invoicesToReceive:    this.closeInvoicesToReceive(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: closed => {
        this.periods.update(list => list.map(p => (p.id === closed.id ? closed : p)));
        this.closingId.set(null);
        this.closeDraftPeriodId = null;
        this.closeClosePeriodModal();
      },
      error: (err: unknown) => {
        this.closingId.set(null);
        const e = err as { error?: { detail?: string; message?: string; blockingLines?: PlCloseBlockingLine[] } };
        const blocking = e?.error?.blockingLines ?? [];
        this.closeBlockingLines.set(blocking);
        this.error.set(blocking.length
          ? this.translate.instant('REPORTING.CLOSE_BLOCKED', { count: blocking.length })
          : e?.error?.detail ?? e?.error?.message ?? this.translate.instant('REPORTING.CLOSE_PERIOD_ERROR'));
        // Every refusal closes the modal so the page banner (which sits under it) is read;
        // the typed inputs are kept for when the user reopens this period's close.
        this.closeDraftPeriodId = period.id;
        this.closeClosePeriodModal();
      },
    });
  }

  /** Opens the cost invoice of a line that blocked the close (cost module's read-only detail
   *  page, `cost/:invoiceId`). Built from the current URL's prefix so it works both standalone
   *  (`/reporting`) and inside the shell (`/finance/reporting`). */
  openBlockingInvoice(line: PlCloseBlockingLine): void {
    if (line.costInvoiceId == null) return;
    const url = this.router.url.split('?')[0];
    const base = url.includes('/reporting') ? url.slice(0, url.indexOf('/reporting')) : '';
    this.router.navigateByUrl(`${base}/cost/${line.costInvoiceId}`);
  }

}
