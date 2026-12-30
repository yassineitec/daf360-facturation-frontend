import { newestFirst } from '../../../shared/table-tools';
import { DestroyRef } from '@angular/core';
import { catchError, forkJoin, map, mergeMap, of, switchMap, toArray } from 'rxjs';
import { CountryPickerService } from '../../../core/country-picker.service';
import { rememberPageState } from '../../../core/page-state';
import {
  Component, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  selectSelectedCountryId,
  FilterField, FilterResult, FormFieldComponent, MetricCardComponent, MetricCardOptions,
  MetricDelta, ModalRef, ModalService, PageHeaderBadge,
  SearchToolbarComponent, SearchToolbarFilterConfig, SectionCardComponent,
  ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';

import {
  MissionApprovalService, MissionDto, MissionExpenseLineDto, MissionScope,
} from './mission-approval.service';
import { ExportService } from '../../../core/export.service';
import { ToastService } from '../../../core/toast.service';
import { UserStore } from '../../../core/user.store';
import { readBlobError } from '../../../shared/blob-download';
import { injectHeaderRhPays, inRhPays } from '../../../core/header-rh-pays';
import {
  MissionApprovalItem, expenseCategoryLabel, formatMoney, localeOf, missionAmountLabel,
  missionDate, missionDestination,
} from './mission-approval-item';
import {
  MissionApprovalCardsSectionComponent, MissionDecisionKind,
} from './sections/mission-approval-cards-section.component';
import {
  MissionApprovalTableSectionComponent,
} from './sections/mission-approval-table-section.component';

type ViewMode = 'grid' | 'list';
/** The two decisions the endpoint supports. `detail` opens the file instead. */
type Decision = 'approve' | 'reject';

/** One label/value line in the read-only detail modal. */
interface DetailRow {
  label: string;
  value: string;
}

/**
 * `/finance/cost/missions` — the final decision on the cost of an ordre de mission.
 *
 * Last step of a process that starts in RH: a manager plans, RH prices and validates,
 * finance decides. A row only reaches here at `PENDING_FINANCE`, so it always carries an
 * expense sheet — RH cannot validate without one (`MISSION_EXPENSES_MISSING`).
 *
 * Built from the same parts as `/finance/cost/approval` (KPI row, `daf-search-toolbar`,
 * card/table sections, a `ModalService` decision modal) so the two finance approval queues
 * read as one screen with two feeds rather than two unrelated pages.
 */
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.COST_MISSIONS.${key}_TITLE`, textKey: `GUIDE.COST_MISSIONS.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'flight_takeoff'),
  step('KPIS', 'monitoring', 'missions-kpis'),
  step('TOOLBAR', 'search', 'missions-toolbar'),
  step('LIST', 'grid_view', 'missions-list'),
  step('DECIDE', 'gavel', 'missions-list'),
  step('END', 'help'),
];

@Component({
  selector: 'app-mission-approval-queue',
  standalone: true,
  imports: [
    ExcelExportButtonComponent, TranslatePipe, MetricCardComponent,
    SearchToolbarComponent, FormFieldComponent, SectionCardComponent,
    MissionApprovalCardsSectionComponent, MissionApprovalTableSectionComponent,
    PageGuideComponent,
  ],
  host: { class: 'block' },
  templateUrl: './mission-approval-queue.component.html',
})
export class MissionApprovalQueueComponent implements OnInit {
  /** Sélecteur de pays : seulement les pays qui ont des missions en attente (liste complète rendue en quittant la page). */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    picker.restrictWhileAlive(this, inject(MissionApprovalService).pending(null).pipe(
      map(list => ({ rhIds: list.map(m => m.paysId) }))), inject(DestroyRef));
  })();

  readonly guideSteps = GUIDE_STEPS;

  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(MissionApprovalTableSectionComponent);
  /** Bouton de l'onglet — rendu dans l'en-tête de approval-hub.component.ts. */
  readonly pageActions = viewChild<TemplateRef<unknown>>('pageActions');

  private readonly svc = inject(MissionApprovalService);
  private readonly modal = inject(ModalService);
  private readonly translate = inject(TranslateService);

  private readonly exportSvc = inject(ExportService);
  private readonly toast = inject(ToastService);
  private readonly userStore = inject(UserStore);

  /** The current user submitted these expenses: the backend refuses (four eyes), so say it up front. */
  private isOwnSubmission(item: MissionApprovalItem): boolean {
    const me = this.userStore.user()?.userId;
    const by = item.mission.expenseSubmittedBy;
    return me != null && by != null && me === by;
  }

  readonly ownSubmission = computed(() => {
    const me = this.userStore.user()?.userId;
    const by = (this.detail() ?? this.selected()?.mission)?.expenseSubmittedBy;
    return me != null && by != null && me === by;
  });

  /** Export Excel en cours : état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  /**
   * Export généré par le backend facturation (MissionExportController) : les missions
   * AFFICHÉES (recherche + filtres), dans l'ordre de l'écran. La file ne porte pas les lignes
   * de frais : on charge le détail de chacune (GET /{id}) en parallèle, puis on envoie le tout
   * tel que reçu de rh-service (la facturation ne peut pas le relire).
   */
  exportExcel(): void {
    const items = this.visibleItems();
    if (!items.length || this.exporting()) return;
    const day = (iso: string | null | undefined) => iso ? iso.slice(0, 10) : null;
    let skipped = 0;
    // 4 detail calls at a time; `concurrent` order is not the screen order, so re-sort by index.
    const request = of(...items.map((item, index) => ({ item, index }))).pipe(
      mergeMap(({ item, index }) => this.svc.detail(item.id).pipe(
        map(m => ({ index, m: m as MissionDto | null })),
        catchError(() => of({ index, m: null as MissionDto | null })),
      ), 4),
      toArray(),
      switchMap(results => {
        const ordered = results.sort((x, y) => x.index - y.index).map(r => r.m);
        skipped = ordered.filter(m => !m).length;
        const details = ordered.filter((m): m is MissionDto => !!m);
        if (!details.length) throw new Error('no mission detail');
        if (skipped) {
          this.toast.warning(this.translate.instant('FACTURATION.MISSIONS.EXPORT_SKIPPED', { count: skipped }));
        }
        return this.exportSvc.missions(details.map(m => ({
          id: m.id,
          employeeName: m.employeeName,
          employeePaysName: m.employeePaysName,
          scope: m.scope,
          destinationLabel: missionDestination(m),
          title: m.title,
          startDate: day(m.startDate),
          endDate: day(m.endDate),
          durationDays: m.durationDays,
          expenseTotal: m.expenseTotal,
          expenseCurrency: m.expenseCurrency,
          expenseSubmittedByName: m.expenseSubmittedByName,
          expenseSubmittedAt: m.expenseSubmittedAt,
          expenseStatus: m.expenseStatus,
          lines: (m.expenseLines ?? []).map(l => ({
            category: l.category,
            description: l.description,
            expenseDate: day(l.expenseDate),
            amount: l.amount,
            comment: l.comment,
            hasAttachment: l.hasAttachment,
          })),
        })));
      }),
    );
    this.exportSvc.download(request, `Ordres_de_mission_${toIsoDay(new Date())}.xlsx`, this.exporting);
  }

  private readonly decisionTpl = viewChild.required<TemplateRef<unknown>>('decisionTpl');
  private readonly detailTpl = viewChild.required<TemplateRef<unknown>>('detailTpl');
  private decisionRef: ModalRef | null = null;

  // ── Data ─────────────────────────────────────────────────────────────────
  readonly missions = signal<MissionDto[]>([]);
  readonly firstLoad = signal(true);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  // ── View state ───────────────────────────────────────────────────────────
  readonly viewMode = signal<ViewMode>('grid');
  readonly searchTerm = signal('');
  /** Every select of the panel is a multi-select: [] = no filter. */
  readonly scopeFilter = signal<MissionScope[]>([]);
  /** Employee user ids as strings ([] = everyone). */
  readonly employeeFilter = signal<string[]>([]);
  /** Destination country labels ([] = any) — only foreign destinations carry one. */
  readonly countryFilter = signal<string[]>([]);
  /** Picked period (one day or [from, to]) — keeps missions overlapping it. */
  readonly periodFilter = signal<Date[] | null>(null);

  /** Recherche, filtres et vue gardés en changeant de page Finance. */
  private readonly memory = rememberPageState('cost.missions-approval', {
    viewMode: this.viewMode, searchTerm: this.searchTerm, scopeFilter: this.scopeFilter,
    employeeFilter: this.employeeFilter,
    countryFilter: this.countryFilter, periodFilter: this.periodFilter,
  });

  // ── Decision modal ───────────────────────────────────────────────────────
  readonly selected = signal<MissionApprovalItem | null>(null);
  readonly decision = signal<Decision>('approve');
  readonly comment = signal('');
  readonly modalError = signal<string | null>(null);

  // ── Detail modal (loaded with GET /{id}: carries the expense lines) ──────
  readonly detail = signal<MissionDto | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal<string | null>(null);

  /** Static options — no signal reads, so they never rebuild per change detection. */
  readonly kpiPending: MetricCardOptions =
    { icon: 'pending_actions', iconColor: 'text-primary', iconBg: 'bg-primary/10' };
  readonly kpiNational: MetricCardOptions =
    { icon: 'flag', iconColor: 'text-teal', iconBg: 'bg-teal/10' };
  readonly kpiInternational: MetricCardOptions =
    { icon: 'public', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' };

  /**
   * Dates and amounts follow the UI language. The formatters default to fr-FR, so without
   * this an English UI printed "14 sept. 2026" under an English label.
   */
  private readonly locale = computed(() => localeOf(this.translate.currentLang()));

  // ── Pays : le drapeau de la navbar (store partagé avec le shell) ───────────
  /**
   * pays_id du drapeau ; null = « Tous les pays ». L'API RH des missions borne déjà à la
   * portée de l'appelant mais ne prend pas de pays : on garde les missions de ce pays.
   */
  /** Ids RH de tous les drapeaux cochés (`179,64`) ; undefined = « Tous les pays ». */
  private readonly headerPaysId = injectHeaderRhPays();
  private loadedPaysId: string | undefined | null = null;
  private readonly followHeaderCountry = effect(() => {
    const paysId = this.headerPaysId();
    untracked(() => {
      if (paysId === this.loadedPaysId) return;
      this.loadedPaysId = paysId;
      this.load();
    });
  });

  ngOnInit(): void {
    // A state saved before the multi-selects held a bare string: normalise it.
    this.scopeFilter.set(many(this.scopeFilter()) as MissionScope[]);
    this.employeeFilter.set(many(this.employeeFilter()));
    this.countryFilter.set(many(this.countryFilter()));
    this.loadedPaysId = this.headerPaysId();
    this.load();
  }

  load(): void {
    // Toujours : sous approval-hub, seule la toute première ouverture de la page a le
    // squelette pleine page — un changement d'onglet compte sur celui de la liste.
    this.loading.set(true);
    this.error.set(null);
    const paysId = this.headerPaysId();
    // Le serveur borne aux drapeaux et au périmètre du rôle ; le filtre local reste une sûreté.
    this.svc.pending(paysId).subscribe({
      next: list => {
        if (paysId !== this.headerPaysId()) return;   // réponse de l'ancien pays
        this.missions.set(newestFirst(list.filter(m => inRhPays(paysId, m.paysId)), m => m.createdAt, m => m.id));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
      error: err => {
        this.error.set(this.errorMessage(err));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  // ── Mapping ──────────────────────────────────────────────────────────────
  /**
   * The queue mapped onto the one shape both views render. Built here rather than in the
   * sections so the filters, the cards and the table cannot disagree about what a row is.
   */
  readonly items = computed<MissionApprovalItem[]>(() => {
    this.translate.currentLang();
    const t = (key: string, params?: object) => this.translate.instant(key, params);
    const loc = this.locale();

    return this.missions().map(m => {
      const amountLabel = missionAmountLabel(m, loc);
      const periodLabel = `${missionDate(m.startDate, loc)} → ${missionDate(m.endDate, loc)}`;
      return {
        id: m.id,
        employee: m.employeeName ?? '—',
        title: m.title,
        paysName: m.employeePaysName ?? '—',
        destination: missionDestination(m),
        scope: m.scope,
        periodLabel,
        submittedBy: m.expenseSubmittedByName ?? '—',
        amountLabel,
        amount: m.expenseTotal ?? 0,
        currency: m.expenseCurrency ?? '',
        metrics: [
          { label: t('FACTURATION.MISSIONS.COL_PAYS'), value: m.employeePaysName ?? '—' },
          { label: t('FACTURATION.MISSIONS.SCOPE'), value: t(`FACTURATION.MISSIONS.SCOPE_${m.scope}`) },
          { label: t('FACTURATION.MISSIONS.COL_PERIOD'), value: periodLabel },
          { label: t('FACTURATION.MISSIONS.COL_TOTAL'), value: amountLabel },
          { label: t('FACTURATION.MISSIONS.COL_SUBMITTED_BY'), value: m.expenseSubmittedByName ?? '—' },
        ],
        mission: m,
      };
    });
  });

  readonly visibleItems = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const scope = this.scopeFilter();
    const employee = this.employeeFilter();
    const country = this.countryFilter();
    const period = this.periodFilter();
    const from = period?.length ? toIsoDay(period[0]) : null;
    const to = period?.length ? toIsoDay(period[period.length - 1]) : null;
    return this.items().filter(i => {
      const m = i.mission;
      const matchesTerm = !term
        || i.employee.toLowerCase().includes(term)
        || i.title.toLowerCase().includes(term)
        || i.destination.toLowerCase().includes(term);
      // Overlap on ISO days: the mission runs [startDate, endDate].
      const matchesPeriod = !from || !to
        || (m.startDate.slice(0, 10) <= to && (m.endDate ?? m.startDate).slice(0, 10) >= from);
      return matchesTerm
        && (scope.length === 0 || scope.includes(i.scope))
        && (employee.length === 0 || employee.includes(String(m.employeeUserId)))
        && (country.length === 0 || (!!m.countryLabel && country.includes(m.countryLabel)))
        && matchesPeriod;
    });
  });

  /** The employees present in the queue — the filter only offers choices that match. */
  private readonly employeeOptions = computed(() => distinctOptions(this.missions(), m =>
    ({ value: String(m.employeeUserId), label: m.employeeName || `#${m.employeeUserId}` })));

  /** The destination countries present in the queue (foreign destinations carry one). */
  private readonly countryOptions = computed(() => distinctOptions(this.missions(), m =>
    m.countryLabel ? { value: m.countryLabel, label: m.countryLabel } : null));

  readonly emptyMessage = computed(() => {
    this.translate.currentLang();
    const filtered = !!this.searchTerm().trim() || this.scopeFilter().length > 0
      || this.employeeFilter().length > 0 || this.countryFilter().length > 0 || !!this.periodFilter();
    return this.translate.instant(filtered
      ? 'FACTURATION.MISSIONS.EMPTY_FILTERED'
      : 'FACTURATION.MISSIONS.EMPTY');
  });

  // ── KPIs ─────────────────────────────────────────────────────────────────
  readonly stats = computed(() => {
    const all = this.items();
    return {
      pending: all.length,
      national: all.filter(i => i.scope === 'NATIONAL').length,
      international: all.filter(i => i.scope === 'INTERNATIONAL').length,
    };
  });

  readonly headerBadges = computed<PageHeaderBadge[]>(() =>
    this.items().length
      ? [{ label: String(this.items().length), variant: 'warning', pill: true }]
      : []);

  // ── Toolbar ──────────────────────────────────────────────────────────────
  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      {
        name: 'scope',
        label: t('FACTURATION.MISSIONS.SCOPE'),
        type: 'multiselect',
        placeholder: t('FACTURATION.MISSIONS.FILTER_ALL'),
        options: [
          { value: 'NATIONAL', label: t('FACTURATION.MISSIONS.SCOPE_NATIONAL') },
          { value: 'INTERNATIONAL', label: t('FACTURATION.MISSIONS.SCOPE_INTERNATIONAL') },
        ],
      },
      {
        name: 'employee',
        label: t('FACTURATION.MISSIONS.COL_EMPLOYEE'),
        type: 'multiselect',
        searchable: true,
        placeholder: t('FACTURATION.MISSIONS.FILTER_ALL'),
        options: this.employeeOptions(),
      },
      {
        name: 'country',
        label: t('FACTURATION.MISSIONS.FILTER_COUNTRY'),
        type: 'multiselect',
        searchable: true,
        placeholder: t('FACTURATION.MISSIONS.FILTER_ALL'),
        options: this.countryOptions(),
      },
      {
        name: 'period',
        label: t('FACTURATION.MISSIONS.COL_PERIOD'),
        type: 'daterange',
      },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      title: t('FACTURATION.MISSIONS.FILTERS_TITLE'),
      applyLabel: t('FACTURATION.MISSIONS.FILTERS_APPLY'),
      cancelLabel: t('FACTURATION.MISSIONS.FILTERS_CANCEL'),
      resetLabel: t('FACTURATION.MISSIONS.FILTERS_RESET'),
      triggerLabel: t('FACTURATION.MISSIONS.FILTERS_TRIGGER'),
      align: 'right',
      // A multi-select takes the panel's internal shape — a string[] (§10b).
      initialValues: {
        scope: [...this.scopeFilter()],
        employee: [...this.employeeFilter()],
        country: [...this.countryFilter()],
        period: this.periodFilter(),
      },
    };
  });

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'grid', icon: 'grid_view', tooltip: t('FACTURATION.MISSIONS.VIEW_GRID') },
      { id: 'list', icon: 'view_list', tooltip: t('FACTURATION.MISSIONS.VIEW_LIST') },
    ];
  });

  onSearch(value: string): void {
    if (value === this.searchTerm()) return;   // the toolbar re-emits on blur
    this.searchTerm.set(value ?? '');
  }

  applyFilters(result: FilterResult): void {
    this.scopeFilter.set(many(result['scope'])
      .filter((s): s is MissionScope => s === 'NATIONAL' || s === 'INTERNATIONAL'));
    this.employeeFilter.set(many(result['employee']));
    this.countryFilter.set(many(result['country']));
    const period = result['period'];
    this.periodFilter.set(Array.isArray(period) && period.length ? period as Date[] : null);
  }

  setView(mode: string): void {
    this.viewMode.set(mode as ViewMode);
  }

  // ── Decisions ────────────────────────────────────────────────────────────
  onDecide(event: { item: MissionApprovalItem; decision: MissionDecisionKind }): void {
    if (event.decision === 'detail') this.openDetail(event.item);
    else this.openDecision(event.item, event.decision);
  }

  private openDetail(item: MissionApprovalItem): void {
    this.selected.set(item);
    this.detail.set(null);
    this.detailError.set(null);
    this.detailLoading.set(true);
    this.svc.detail(item.id).subscribe({
      next: m => { this.detail.set(m); this.detailLoading.set(false); },
      error: err => { this.detailError.set(this.errorMessage(err)); this.detailLoading.set(false); },
    });
    const t = (k: string) => this.translate.instant(k);
    const own = this.isOwnSubmission(item);
    this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: item.title,
      subtitle: `${item.employee} · ${item.destination}`,
      icon: 'flight_takeoff',
      body: this.detailTpl(),
      size: 'lg',
      buttons: [
        { label: t('FACTURATION.MISSIONS.CLOSE'), variant: 'secondary', action: r => r.close() },
        { label: t('FACTURATION.MISSIONS.REJECT'), variant: 'secondary', disabled: own,
          action: r => { r.close(); this.openDecision(item, 'reject'); } },
        { label: t('FACTURATION.MISSIONS.APPROVE'), variant: 'primary', disabled: own,
          action: r => { r.close(); this.openDecision(item, 'approve'); } },
      ],
    });
  }

  /**
   * Opens the proof through HttpClient (auth interceptor) as a blob URL. The tab is opened
   * synchronously on the click (an async window.open after the request is popup-blocked) and
   * pointed at the blob once it arrives; it is closed if the download fails.
   */
  openAttachment(line: MissionExpenseLineDto): void {
    const item = this.selected();
    if (!item) return;
    this.detailError.set(null);
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    this.svc.attachment(item.id, line.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        if (tab) tab.location.href = url;
        else window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: err => {
        tab?.close();
        readBlobError(err, this.translate.instant('FACTURATION.MISSIONS.ERROR'))
          .then(msg => this.detailError.set(msg));
      },
    });
  }

  private openDecision(item: MissionApprovalItem, decision: Decision): void {
    this.selected.set(item);
    this.decision.set(decision);
    this.comment.set('');
    this.modalError.set(null);
    const t = (k: string) => this.translate.instant(k);
    this.decisionRef = this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t('FACTURATION.MISSIONS.MODAL_TITLE'),
      icon: 'price_check',
      body: this.decisionTpl(),
      size: 'md',
      // The decision is deliberate: a stray backdrop click must not lose the reason typed.
      closeOnBackdrop: false,
      buttons: [
        { label: t('FACTURATION.MISSIONS.MODAL_CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('FACTURATION.MISSIONS.MODAL_CONFIRM'), variant: 'primary',
          disabled: this.isOwnSubmission(item), action: () => this.submit() },
      ],
    });
  }

  readonly decisionOptions = computed(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'approve', icon: 'check_circle', label: t('FACTURATION.MISSIONS.APPROVE') },
      { id: 'reject', icon: 'block', label: t('FACTURATION.MISSIONS.REJECT') },
    ];
  });

  readonly commentPlaceholder = computed(() => {
    this.translate.currentLang();
    return this.translate.instant(this.decision() === 'reject'
      ? 'FACTURATION.MISSIONS.REASON_PLACEHOLDER'
      : 'FACTURATION.MISSIONS.NOTES_PLACEHOLDER');
  });

  /**
   * The reason is checked here as well as server-side: the modal's confirm button is a
   * lib `ModalButton` with no reactive `disabled`, so the guard has to live in the submit.
   */
  private submit(): void {
    const item = this.selected();
    if (!item) return;
    const comment = this.comment().trim();
    if (this.decision() === 'reject' && !comment) {
      this.modalError.set(this.translate.instant('FACTURATION.MISSIONS.REASON_REQUIRED'));
      return;
    }
    this.modalError.set(null);

    const call = this.decision() === 'approve'
      ? this.svc.approve(item.id, comment || null)
      : this.svc.reject(item.id, comment);

    call.subscribe({
      next: () => {
        this.decisionRef?.close();
        // Off the queue either way — approved or refused, the mission no longer awaits
        // anything from finance. Filtered in place so the list keeps its scroll position.
        this.missions.update(list => list.filter(m => m.id !== item.id));
      },
      error: err => this.modalError.set(this.errorMessage(err)),
    });
  }

  // ── Detail rows ──────────────────────────────────────────────────────────
  readonly planRows = computed<DetailRow[]>(() => {
    const item = this.selected();
    if (!item) return [];
    const m = item.mission;
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    return dropEmpty([
      { label: t('FACTURATION.MISSIONS.EMPLOYEE'), value: m.employeeName },
      { label: t('FACTURATION.MISSIONS.ROLE'), value: m.employeeRoleName },
      { label: t('FACTURATION.MISSIONS.PERIOD'), value: item.periodLabel },
      { label: t('FACTURATION.MISSIONS.DURATION'), value: t('FACTURATION.MISSIONS.DAYS', { days: m.durationDays }) },
      { label: t('FACTURATION.MISSIONS.SCOPE'), value: t(`FACTURATION.MISSIONS.SCOPE_${m.scope}`) },
      { label: t('FACTURATION.MISSIONS.DESTINATION'), value: item.destination },
      { label: t('FACTURATION.MISSIONS.COL_PAYS'), value: m.employeePaysName },
      { label: t('FACTURATION.MISSIONS.PLANNED_BY'), value: m.createdByName },
      { label: t('FACTURATION.MISSIONS.COL_SUBMITTED_BY'), value: m.expenseSubmittedByName },
    ]);
  });

  /** Expense lines of the loaded detail, with the category label and amount pre-formatted. */
  readonly expenseLineRows = computed(() => {
    this.translate.currentLang();
    const m = this.detail();
    const loc = this.locale();
    return (m?.expenseLines ?? []).map(l => ({
      line: l,
      category: expenseCategoryLabel(l, this.translate.currentLang(), k => this.translate.instant(k)),
      date: l.expenseDate ? missionDate(l.expenseDate, loc) : '—',
      amount: formatMoney(l.amount, m?.expenseCurrency, loc),
    }));
  });

  readonly detailTotal = computed(() => {
    const m = this.detail() ?? this.selected()?.mission;
    return m ? missionAmountLabel(m, this.locale()) : '—';
  });

  private errorMessage(err: unknown): string {
    // rh-service answers with a ProblemDetail: the human text is `detail` (four-eyes 403 included).
    const body = (err as { error?: { detail?: string; message?: string } } | null)?.error;
    return body?.detail ?? body?.message ?? this.translate.instant('FACTURATION.MISSIONS.ERROR');
  }
}

/** An absent value is a line that should not exist, not a line printing a dash. */
function dropEmpty(rows: { label: string; value: string | null | undefined }[]): DetailRow[] {
  return rows
    .filter(r => r.value !== null && r.value !== undefined && r.value !== '' && r.value !== '—')
    .map(r => ({ label: r.label, value: r.value as string }));
}

/** One option per distinct value found in the queue, sorted by label. */
function distinctOptions(
  missions: MissionDto[],
  pick: (m: MissionDto) => { value: string; label: string } | null,
): { value: string; label: string }[] {
  const byValue = new Map<string, string>();
  for (const m of missions) {
    const opt = pick(m);
    if (opt && !byValue.has(opt.value)) byValue.set(opt.value, opt.label);
  }
  return [...byValue].map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** A multi-select value (or an older single value, '' / null = none) → the codes kept. */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string | number => x != null && x !== '').map(String);
  return v != null && v !== '' ? [String(v)] : [];
}

/** Local calendar day as `YYYY-MM-DD` — never toISOString(), which shifts to UTC. */
function toIsoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
