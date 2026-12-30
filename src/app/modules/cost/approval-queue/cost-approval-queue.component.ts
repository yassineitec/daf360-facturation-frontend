import { newestFirst } from '../../../shared/table-tools';
import { DestroyRef } from '@angular/core';
import { catchError, map, of } from 'rxjs';
import { CountryPickerService } from '../../../core/country-picker.service';
import { Component, OnInit, TemplateRef, ViewChild, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, FilterField, FilterResult, FormFieldComponent, MetricCardComponent,
  MetricCardOptions, MetricDelta, ModalRef, ModalService,
  SearchToolbarComponent, SearchToolbarFilterConfig, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { Observable, forkJoin } from 'rxjs';
import { SalaryAdvanceApprovalService, SalaryAdvanceDto } from '../salary-advances/salary-advance-approval.service';
import { SalaryAdvanceDecisionModalComponent } from '../salary-advances/salary-advance-decision-modal.component';
import { SalaryChangeApprovalService, SalaryChangeDto } from '../salary-changes/salary-change-approval.service';
import { currencyFractionDigits } from '../../../shared/currency-decimals.util';
import { CostService } from '../cost.service';
import { ClientService } from '../../clients/client.service';
import { UserStore } from '../../../core/user.store';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { HiringCostApprovalDto, HiringCostApprovalService, HiringSimulationResult } from '../hiring-cost-approval.service';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { costPeriod, formatEurAt } from '../tabs/cost-invoice-display';
import { CostInvoiceDto } from '../cost.model';
import { approvalLevelKey, formatDate } from '../cost-display';
import {
  invoiceCategories, invoiceCategorySummary, invoiceHasCategory, invoiceHasSubCategory,
  invoiceMatchesText, invoiceSubCategories,
} from '../tabs/cost-invoice-display';
import { ApprovalItem, ApprovalKind, itemUrgency } from './approval-item';
import { ApprovalCardsSectionComponent, ApprovalDecision } from './approval-cards-section.component';
import { ApprovalTableSectionComponent } from './approval-table-section.component';
import { CostApprovalQueueStateService } from './cost-approval-queue-state.service';
import { ExportService } from '../../../core/export.service';
import { HeaderPaysService } from '../../../core/header-pays.service';

type ViewMode = 'grid' | 'list';
/** The three decisions a cost invoice supports — the service has an endpoint for each. */
type CostDecision = 'approve' | 'return' | 'reject';

import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.COST_APPROVAL.${key}_TITLE`, textKey: `GUIDE.COST_APPROVAL.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'fact_check'),
  step('KPIS', 'monitoring', 'cost-approval-kpis'),
  step('TOOLBAR', 'search', 'cost-approval-toolbar'),
  step('LIST', 'grid_view', 'cost-approval-list'),
  step('COSTS', 'request_quote', 'cost-approval-list'),
  step('HIRING', 'person_add', 'cost-approval-list'),
  step('ADVANCES', 'account_balance_wallet', 'cost-approval-list'),
  step('NEW', 'add', 'cost-approval-new'),
  step('END', 'help'),
];

@Component({
  selector: 'app-cost-approval-queue',
  standalone: true,
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, ButtonComponent, MetricCardComponent,
    SearchToolbarComponent, FormFieldComponent,
    ApprovalCardsSectionComponent, ApprovalTableSectionComponent,
    PageGuideComponent, SalaryAdvanceDecisionModalComponent,
  ],
  // Conversion du P&L : une facture au taux moyen du mois de sa période comptable, une demande
  // d'embauche (coût prévisionnel) au taux du mois en cours (voir MonthlyCurrencyRateService).
  providers: [DisplayCurrencyPipe, { provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  host: { class: 'block' },
  templateUrl: './cost-approval-queue.component.html',
})
export class CostApprovalQueueComponent implements OnInit {
  /**
   * Sélecteur de pays : seulement les pays qui ont un élément EN ATTENTE dans la file
   * (factures fournisseurs, coûts de recrutement, avances, changements de salaire) ; liste
   * complète rendue en quittant la page. Une source refusée (droit manquant) compte pour vide.
   */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    const orEmpty = <T>(src: Observable<T[]>) => src.pipe(catchError(() => of([] as T[])));
    const advanceSvc = inject(SalaryAdvanceApprovalService);
    picker.restrictWhileAlive(this, forkJoin({
      costs:     orEmpty(inject(CostService).getPendingApprovals(null)),
      hiring:    orEmpty(inject(HiringCostApprovalService).getPendingByPays(null)),
      director:  orEmpty(advanceSvc.pendingDirector()),
      decision:  orEmpty(advanceSvc.pending()),
      salary:    orEmpty(inject(SalaryChangeApprovalService).pending()),
    }).pipe(map(r => ({
      financeIds: r.costs.map(c => c.paysId),
      rhIds: [...r.hiring, ...r.director, ...r.decision, ...r.salary].map(x => x.paysId),
    }))), inject(DestroyRef));
  })();

  readonly guideSteps = GUIDE_STEPS;

  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(ApprovalTableSectionComponent);
  /** Boutons de l'onglet — rendus dans l'en-tête de approval-hub.component.ts. */
  readonly pageActions = viewChild<TemplateRef<unknown>>('pageActions');

  private readonly svc       = inject(CostService);
  private readonly clientSvc = inject(ClientService);
  private readonly hiringSvc = inject(HiringCostApprovalService);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly modal     = inject(ModalService);
  private readonly translate = inject(TranslateService);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly rates     = inject(CurrencyRateService);
  private readonly displaySvc = inject(CurrencyDisplayService);
  private readonly userStore = inject(UserStore);
  private readonly advanceSvc = inject(SalaryAdvanceApprovalService);
  private readonly salarySvc  = inject(SalaryChangeApprovalService);

  @ViewChild('approvalTpl')       private approvalTpl!:       TemplateRef<unknown>;
  @ViewChild('hiringApprovalTpl') private hiringApprovalTpl!: TemplateRef<unknown>;
  @ViewChild('salaryDecisionTpl') private salaryDecisionTpl!: TemplateRef<unknown>;
  private approvalRef:       ModalRef | null = null;
  private hiringApprovalRef: ModalRef | null = null;
  private salaryRef:         ModalRef | null = null;

  // ── Pays : le drapeau de la navbar (store partagé avec le shell) ───────────
  //
  // DEUX ESPACES D'IDENTIFIANTS. Le drapeau porte un id RH. Les factures de coûts sont des
  // données FINANCE (`pays_ref`) : elles prennent l'id traduit par code ISO
  // (HeaderPaysService). Les embauches (API RH) et les avances / changements de salaire
  // (payroll, mêmes ids que le RH) gardent l'id RH brut.
  /** Choix EFFECTIF du sélecteur (réduit aux pays de la page, voir CountryPickerService). */
  private readonly headerCountryIds = inject(CountryPickerService).activeCountries;
  /**
   * Ids RH de tous les drapeaux cochés, triés (`179,64`) ; null = « Tous les pays ». Pour
   * l'API RH (embauches) et le filtre des files payroll.
   */
  readonly headerPaysIds = computed<string | null>(() => {
    const ids = [...new Set(this.headerCountryIds().map(Number)
      .filter(id => Number.isInteger(id) && id > 0))].sort((a, b) => a - b);
    return ids.length ? ids.join(',') : null;
  });
  /** Ids FINANCE des mêmes drapeaux (`178,63`) ; undefined = « Tous les pays » ou pas résolu. */
  private readonly headerFinancePaysList = inject(HeaderPaysService).paysList;
  /** La file « coûts » (API finance) : tous les drapeaux ; null = tout le périmètre du rôle. */
  readonly paysId = computed<string | null>(() => this.headerFinancePaysList() ?? null);
  /** La file « embauches » (API RH) : tous les drapeaux (ids RH) ; null = tout le périmètre. */
  private readonly hiringPaysId = computed<string | null>(() => this.headerPaysIds());
  private loadedKey: string | undefined = undefined;
  private readonly paysKey = computed(() => `${this.paysId() ?? ''}|${this.headerPaysIds() ?? ''}`);

  /** Changement de drapeaux : les quatre files sont rechargées. Premier passage après ngOnInit. */
  private readonly followHeaderCountry = effect(() => {
    const key = this.paysKey();
    untracked(() => {
      if (this.loadedKey === undefined || key === this.loadedKey) return;
      this.loadedKey = key;
      this.loadQueue();
      this.loadHiringQueue();
      this.loadAdvances();
      this.loadSalaryChanges();
    });
  });

  /**
   * Avances et changements de salaire viennent de payroll-service, qui borne déjà à la
   * portée de l'appelant mais ne prend pas de pays : on n'en garde que ceux des drapeaux.
   */
  private inHeaderPays<T extends { paysId: number | null }>(list: T[]): T[] {
    const ids = this.headerPaysIds();
    if (!ids) return list;
    const set = new Set(ids.split(','));
    return list.filter(x => x.paysId != null && set.has(String(x.paysId)));
  }

  /** Cost INVOICES awaiting a decision (V93 — the invoice is the unit of approval). */
  costs         = signal<CostInvoiceDto[]>([]);
  hiringPending = signal<HiringCostApprovalDto[]>([]);
  isLoading     = signal(true);
  hiringLoading = signal(false);
  hiringError   = signal<string | null>(null);
  firstLoad     = signal(true);

  searchTerm     = signal('');
  /** Kinds kept ([] = all). Every select of this panel is a multi-select: [] = no filter. */
  filterKind     = signal<ApprovalKind[]>([]);
  filterPriority = signal<string[]>([]);
  /** Approval levels (`L1`–`L4`) — cost invoices only, hiring requests carry none. */
  filterLevel     = signal<string[]>([]);
  /** COST_CATEGORY ids (as strings) — cost invoices only; matches when ANY line has one. */
  filterCategory  = signal<string[]>([]);
  /** Date shown on the card (invoice date for a cost, submission date for a hiring request). */
  filterDateRange = signal<Date[] | null>(null);
  /** COST_SUB_CATEGORY ids (as strings) — cost invoices only; matches when ANY line has one. */
  filterSubCategory = signal<string[]>([]);
  /** Original currency codes (invoice `currency`, hiring snapshot `localCurrency`), [] = all. */
  filterCurrency  = signal<string[]>([]);
  /** Minimum of the amount shown on the card, typed as text ('1 500,50' accepted, '' = no bound). */
  filterAmountMin = signal('');
  /** Maximum of the amount shown on the card, typed as text ('' = no bound). */
  filterAmountMax = signal('');
  viewMode       = signal<ViewMode>('grid');

  private readonly queueState = inject(CostApprovalQueueStateService);

  /**
   * Chaque changement de recherche, de filtre ou de vue est mémorisé, pour que le retour
   * depuis la fiche d'une facture retrouve la file telle qu'on l'a quittée. Le premier
   * passage a lieu après `ngOnInit`, donc après la restauration : il réécrit l'état
   * restauré, sans l'écraser par des valeurs vides.
   */
  private readonly persistState = effect(() => {
    this.queueState.save({
      searchTerm:  this.searchTerm(),
      kind:        this.filterKind(),
      priority:    this.filterPriority(),
      level:       this.filterLevel(),
      category:    this.filterCategory(),
      dateRange:   this.filterDateRange(),
      subCategory: this.filterSubCategory(),
      currency:    this.filterCurrency(),
      amountMin:   this.filterAmountMin(),
      amountMax:   this.filterAmountMax(),
      viewMode:    this.viewMode(),
    });
  });

  /**
   * Avant le premier rendu : `daf-filter` ne lit `initialValues` qu'une fois, le panneau
   * doit donc naître avec les valeurs restaurées.
   */
  private restoreState(): void {
    const s = this.queueState.restore();
    if (!s) return;
    this.searchTerm.set(s.searchTerm);
    this.filterKind.set(many(s.kind) as ApprovalKind[]);
    this.filterPriority.set(many(s.priority));
    this.filterLevel.set(many(s.level));
    this.filterCategory.set(many(s.category));
    this.filterDateRange.set(s.dateRange);
    this.filterSubCategory.set(many(s.subCategory));
    this.filterCurrency.set(many(s.currency));
    this.filterAmountMin.set(s.amountMin);
    this.filterAmountMax.set(s.amountMax);
    this.viewMode.set(s.viewMode);
  }

  readonly canApproveCost = computed(() => this.userStore.hasPermission('FACT_APPROVE_COST_L1'));

  // ── Salary advances (payroll V25 / V39) ────────────────────────────────────
  /**
   * Two steps land here, each behind its own permission: the validation above the country
   * threshold (PENDING_DIRECTOR) and the DAF's decision with the final terms (PENDING_FINANCE).
   * The decision modal is shared with the « Avances sur salaire » page. Payout, deductions and
   * rules are payroll's (/payroll/salary-advances).
   */
  advances         = signal<SalaryAdvanceDto[]>([]);
  advancesLoading  = signal(false);
  /** The advance being decided — mounts app-salary-advance-decision-modal. */
  decidingAdvance  = signal<{ advance: SalaryAdvanceDto; decision: 'approve' | 'reject' } | null>(null);

  /** FACT_APPROVE_SALARY_ADVANCE — the DAF step, enforced by payroll-service. */
  readonly canDecideAdvance = computed(() => this.userStore.hasPermission('FACT_APPROVE_SALARY_ADVANCE'));
  /** FACT_VALIDATE_SALARY_ADVANCE_ABOVE_THRESHOLD — the step before the DAF above the threshold. */
  readonly canValidateAdvance = computed(() =>
    this.userStore.hasPermission('FACT_VALIDATE_SALARY_ADVANCE_ABOVE_THRESHOLD'));

  // ── Salary revisions (payroll V38) ─────────────────────────────────────────
  /**
   * A change of an employee's salary, submitted by RH or payroll. Approving APPLIES it in
   * payroll; rejecting leaves the salary as it is. Decided by the Country Director, with the
   * code that already decides candidate costs (APPROVE_HIRING_COST).
   */
  salaryChanges     = signal<SalaryChangeDto[]>([]);
  selectedSalary    = signal<SalaryChangeDto | null>(null);
  salaryDecision    = signal<'approve' | 'reject'>('approve');
  salaryComment     = signal('');
  salaryModalError  = signal<string | null>(null);
  readonly canDecideSalary = computed(() => this.userStore.hasPermission('APPROVE_HIRING_COST'));

  // ── Cost decision modal ────────────────────────────────────────────────────
  selectedCost       = signal<CostInvoiceDto | null>(null);
  modalDecision      = signal<CostDecision>('approve');
  approvalCommentSig = signal('');
  modalError         = signal<string | null>(null);

  // ── Hiring decision modal ──────────────────────────────────────────────────
  selectedHiring      = signal<HiringCostApprovalDto | null>(null);
  hiringDecision      = signal<'approve' | 'reject'>('approve');
  hiringCommentSig    = signal('');
  hiringContrePropSig = signal<number | null>(null);
  hiringModalError    = signal<string | null>(null);
  /** Costing of the counter-proposal — what the DAF commits to, shown before confirming. */
  hiringCounterSim        = signal<HiringSimulationResult | null>(null);
  hiringCounterSimLoading = signal(false);
  hiringCounterSimError   = signal<string | null>(null);
  /** Raw engine answer, sent with the decision: the next round is stored with its costing. */
  private hiringCounterSimRaw: string | null = null;
  private hiringCounterSimTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * The two queues merged onto one shape (see `approval-item.ts`) so the card grid, the
   * table and the filters all read the same thing instead of the template carrying two
   * near-identical card blocks.
   */
  readonly items = computed<ApprovalItem[]>(() => {
    const lang = this.translate.currentLang();
    const t  = (key: string) => this.translate.instant(key);
    const tp = (key: string, params?: Record<string, unknown>) => this.translate.instant(key, params);

    // One item per cost INVOICE (V93): supplier + supplier invoice number as the title,
    // TTC (+ EUR) as the amount, the lines and their categories as metrics.
    const costItems: ApprovalItem[] = this.costs().map(c => {
      const levelKey = approvalLevelKey(c.approvalLevelRequired);
      return {
        key:       `cost-${c.id}`,
        kind:      'cost',
        id:        c.id,
        reference: c.reference ?? `FC-${c.id}`,
        title:     this.costTitle(c),
        level:     c.approvalLevelRequired,
        urgency:   itemUrgency('cost', c.approvalLevelRequired),
        dateLabel: formatDate(c.invoiceDate),
        amountLabel: this.costAmountLabel(c),
        sortDate:   c.invoiceDate,
        sortAmount: this.costAmount(c),
        metrics: [
          { label: t('COST.DETAIL.INFO.APPROVAL_LEVEL'),   value: levelKey ? t(levelKey) : '—' },
          { label: t('COST.LINES.COL_INVOICE_DATE'),       value: formatDate(c.invoiceDate) },
          { label: t('COST.LINES.COL_TTC'),                value: this.currency.transform(c.grossAmountLocal, c.currency ?? this.currencyContext.defaultCurrency() ?? 'EUR', costPeriod(c)) },
          { label: t('COST.LINES.COL_EUR'),                value: formatEurAt(this.rates, c.grossAmountLocal, c.currency ?? this.currencyContext.defaultCurrency(), costPeriod(c)) },
          { label: t('COST.LINES.COL_LINES'),              value: String(c.lines?.length ?? 0) },
          { label: t('COST.LINES.COL_CATEGORY'),           value: invoiceCategorySummary(c, lang, tp) },
        ],
        cost: c,
      };
    });

    const hiringItems: ApprovalItem[] = this.hiringPending().map(h => {
      const snap = this.hiringSvc.parseSnapshot(h.simulationSnapshot);
      const cur  = snap.localCurrency ?? this.currencyContext.defaultCurrency() ?? 'EUR';
      const annual = snap.loadedCost != null ? snap.loadedCost * 12 : null;
      return {
        key:       `hiring-${h.id}`,
        kind:      'hiring',
        id:        h.id,
        reference: `${h.contractTypeCode} · ${h.fiscalYear}`,
        title:     `${h.candidateFirstName ?? ''} ${h.candidateLastName ?? ''}`.trim() || '—',
        level:     null,
        urgency:   itemUrgency('hiring', null),
        dateLabel: formatDate(h.submittedAt),
        amountLabel: this.currency.transform(annual, cur),
        sortDate:   h.submittedAt,
        sortAmount: annual,
        metrics: [
          { label: t('COST.APPROVAL_QUEUE.POSITION'),      value: h.appliedPosition ?? '—' },
          { label: t('COST.APPROVAL_QUEUE.ENTITY'),        value: h.candidateLocation ?? '—' },
          { label: t('COST.APPROVAL_QUEUE.MONTHLY_COST'),  value: this.currency.transform(snap.loadedCost ?? null, cur) },
          { label: t('COST.APPROVAL_QUEUE.ANNUAL_COST'),   value: this.currency.transform(annual, cur) },
        ],
        hiring: h,
      };
    });

    const advanceItems: ApprovalItem[] = this.advances().map(a => {
      const amount = this.advanceAmount(a.requestedAmount ?? a.amount, a.currency);
      return {
        key:       `advance-${a.id}`,
        kind:      'advance',
        id:        a.id,
        reference: `AVS-${a.id}`,
        title:     a.employeeName ?? '—',
        level:     null,
        urgency:   itemUrgency('advance', null),
        dateLabel: formatDate(a.createdAt),
        amountLabel: amount,
        sortDate:   a.createdAt,
        sortAmount: a.requestedAmount ?? a.amount,
        metrics: [
          { label: t('FACTURATION.ADVANCES.COL_STEP'),
            value: t('FACTURATION.ADVANCES.STATUS.' + a.status) },
          { label: t('FACTURATION.ADVANCES.COL_AMOUNT'), value: amount },
          { label: t('FACTURATION.ADVANCES.COL_MONTHS'),
            value: tp('FACTURATION.ADVANCES.N_MONTHS', { count: a.requestedInstallments ?? a.installments }) },
          { label: t('FACTURATION.ADVANCES.COL_AVAILABILITY'), value: formatDate(a.requestedAvailabilityDate) },
        ],
        advance: a,
      };
    });

    const salaryItems: ApprovalItem[] = this.salaryChanges().map(s => {
      const cur = s.workingCurrency;
      return {
        key:       `salary-${s.id}`,
        kind:      'salary',
        id:        s.id,
        reference: `REV-${s.id}`,
        title:     s.employeeName ?? '—',
        level:     null,
        urgency:   itemUrgency('salary', null),
        dateLabel: formatDate(s.submittedAt),
        amountLabel: this.advanceAmount(s.newGrossSalary, cur),
        sortDate:   s.submittedAt,
        sortAmount: s.newGrossSalary,
        metrics: [
          { label: t('COST.APPROVAL_QUEUE.SALARY_GROSS'),
            value: `${this.advanceAmount(s.currentGrossSalary, cur)} → ${this.advanceAmount(s.newGrossSalary, cur)}` },
          { label: t('COST.APPROVAL_QUEUE.SALARY_COST'),
            value: `${this.advanceAmount(s.monthlyCostBefore, cur)} → ${this.advanceAmount(s.monthlyCostAfter, cur)}` },
          { label: t('COST.APPROVAL_QUEUE.SALARY_ANNUAL_IMPACT'),
            value: (this.salaryAnnualImpact(s) > 0 ? '+' : '') + this.advanceAmount(this.salaryAnnualImpact(s), cur) },
          { label: t('COST.APPROVAL_QUEUE.SALARY_EFFECTIVE_SHORT'), value: this.salaryDate(s.effectiveDate) },
        ],
        salary: s,
      };
    });

    // Toutes files confondues, la demande la plus récente en tête (date de la pièce).
    return newestFirst([...costItems, ...hiringItems, ...advanceItems, ...salaryItems],
      i => i.sortDate, i => i.id);
  });

  /** Search + the filters, all client-side: each queue arrives whole in one call. */
  readonly visibleItems = computed<ApprovalItem[]>(() => {
    const q     = this.searchTerm().toLowerCase().trim();
    const kind  = this.filterKind();
    const prio  = this.filterPriority();
    const level = this.filterLevel();
    const cat   = this.filterCategory();
    const range = this.filterDateRange();
    const from  = range?.length ? toIsoDay(range[0]) : null;
    const to    = range?.length ? toIsoDay(range[range.length - 1]) : null;
    const sub   = this.filterSubCategory();
    const cur   = this.filterCurrency();
    const min   = parseAmount(this.filterAmountMin());
    const max   = parseAmount(this.filterAmountMax());
    return this.items().filter(item => {
      if (kind.length && !kind.includes(item.kind))      return false;
      if (prio.length && !prio.includes(item.urgency))   return false;
      if (level.length && !(item.level && level.includes(item.level))) return false;
      // An invoice matches a category / sub-category when ANY of its lines carries one of them.
      if (cat.length && !(item.cost && cat.some(c => invoiceHasCategory(item.cost!, +c)))) return false;
      if (sub.length && !(item.cost && sub.some(s => invoiceHasSubCategory(item.cost!, +s)))) return false;
      if (cur.length) {
        const c = this.itemCurrency(item);
        if (!c || !cur.includes(c)) return false;
      }
      if (min != null || max != null) {
        const amount = this.itemAmount(item);
        if (amount == null) return false;
        if (min != null && amount < min) return false;
        if (max != null && amount > max) return false;
      }
      if (from && to) {
        const day = (item.kind === 'cost' ? item.cost?.invoiceDate
          : item.kind === 'advance' ? item.advance?.createdAt
          : item.kind === 'salary' ? item.salary?.submittedAt
          : item.hiring?.submittedAt)?.slice(0, 10);
        if (!day || day < from || day > to) return false;
      }
      if (!q) return true;
      return [item.title, item.reference, item.amountLabel]
        .some(v => (v ?? '').toLowerCase().includes(q))
        // A cost invoice is also found by its supplier invoice number and line descriptions.
        || (!!item.cost && invoiceMatchesText(item.cost, q));
    });
  });

  /** Levels present on the loaded cost invoices — every option matches something. */
  private readonly costLevels = computed(() =>
    [...new Set(this.costs().map(c => c.approvalLevelRequired).filter((l): l is string => !!l))].sort());

  /** Categories present on the lines of the loaded cost invoices, sorted by label. */
  private readonly costCategories = computed(() => {
    const lang = this.translate.currentLang();
    const seen = new Map<number, string>();
    for (const c of this.costs()) {
      for (const cat of invoiceCategories(c, lang)) if (!seen.has(cat.id)) seen.set(cat.id, cat.label);
    }
    return [...seen].map(([value, label]) => ({ value: String(value), label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  /** Sub-categories present on the lines of the loaded cost invoices, sorted by label. */
  private readonly costSubCategories = computed(() => {
    const lang = this.translate.currentLang();
    const seen = new Map<number, string>();
    for (const c of this.costs()) {
      for (const sub of invoiceSubCategories(c, lang)) if (!seen.has(sub.id)) seen.set(sub.id, sub.label);
    }
    return [...seen].map(([value, label]) => ({ value: String(value), label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  /** Currencies present on the loaded items (both queues), sorted. */
  private readonly itemCurrencies = computed(() =>
    [...new Set(this.items().map(i => this.itemCurrency(i)).filter((c): c is string => !!c))].sort());

  /** Original currency of an item — same fallback as its amount label. */
  private itemCurrency(item: ApprovalItem): string | null {
    if (item.kind === 'cost')    return item.cost?.currency ?? null;
    if (item.kind === 'advance') return item.advance?.currency ?? null;
    if (item.kind === 'salary')  return item.salary?.workingCurrency ?? null;
    if (!item.hiring) return null;
    return this.hiringSvc.parseSnapshot(item.hiring.simulationSnapshot).localCurrency ?? this.currencyContext.defaultCurrency() ?? 'EUR';
  }

  /** The number behind the amount filter: invoice TTC in EUR (else local TTC) for a cost, the requested amount for an advance, annual loaded cost for a hiring request. */
  private itemAmount(item: ApprovalItem): number | null {
    if (item.kind === 'cost')    return item.cost ? this.costAmount(item.cost) : null;
    if (item.kind === 'advance') return item.advance?.requestedAmount ?? item.advance?.amount ?? null;
    if (item.kind === 'salary')  return item.salary?.newGrossSalary ?? null;
    if (!item.hiring) return null;
    const loaded = this.hiringSvc.parseSnapshot(item.hiring.simulationSnapshot).loadedCost;
    return loaded != null ? loaded * 12 : null;
  }

  // ── Export Excel ────────────────────────────────────────────────────────────

  private readonly exportSvc = inject(ExportService);
  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  /**
   * Export généré par le backend (CostApprovalExportController) : les éléments AFFICHÉS
   * (recherche + filtres), dans l'ordre de l'écran. Les factures partent par id et sont
   * relues en base ; les embauches (rh-service) et les avances (payroll-service), que la
   * facturation ne peut pas relire, partent telles qu'affichées.
   */
  exportExcel(): void {
    const items = this.visibleItems();
    if (!items.length) return;
    const t = (key: string) => this.translate.instant(key);
    const payload = items.map(item => item.kind === 'cost'
      ? { kind: 'cost', id: item.id, reference: null, title: null, date: null,
          amount: null, currency: null, status: null, details: null }
      : {
          kind:      item.kind,
          id:        item.id,
          reference: item.reference,
          title:     item.title,
          date:      item.sortDate ? item.sortDate.slice(0, 10) : null,
          amount:    item.sortAmount,
          currency:  this.itemCurrency(item),
          status:    item.kind === 'advance' ? t(`FACTURATION.ADVANCES.STATUS.${item.advance!.status}`) : null,
          details:   item.metrics.map(m => `${m.label} : ${m.value}`).join(' · '),
        });
    this.exportSvc.download(this.exportSvc.costApprovals(this.paysId(), payload),
      `Approbations_${toIsoDay(new Date())}.xlsx`, this.exporting);
  }

  readonly pendingCount = computed(() => this.items().length);
  readonly urgentCount  = computed(() => this.items().filter(i => i.urgency === 'urgent').length);

  /** Complete literal Tailwind classes on lib tokens (UI-PLAYBOOK §3/§4). */
  readonly kpiPending : MetricCardOptions = { icon: 'pending_actions', iconColor: 'text-primary', iconBg: 'bg-primary/10' };
  readonly kpiUrgent  : MetricCardOptions = {
    icon: 'priority_high', iconColor: 'text-danger', iconBg: 'bg-danger/10', valueColor: 'text-danger',
  };

  /** Says how the total splits between the two queues, which the single number hides. */
  readonly pendingDelta = computed<MetricDelta>(() => {
    this.translate.currentLang();
    const costs    = this.items().filter(i => i.kind === 'cost').length;
    const hiring   = this.items().filter(i => i.kind === 'hiring').length;
    const advances = this.items().filter(i => i.kind === 'advance').length;
    const salary   = this.items().filter(i => i.kind === 'salary').length;
    const base = this.translate.instant(
      advances ? 'COST.APPROVAL_QUEUE.SPLIT_WITH_ADVANCES' : 'COST.APPROVAL_QUEUE.SPLIT',
      { costs, hiring, advances });
    return {
      value: salary ? base + ' · ' + this.translate.instant('COST.APPROVAL_QUEUE.SPLIT_SALARY', { salary }) : base,
      direction: 'neutral',
    };
  });

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('COST.LINES.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('COST.LINES.VIEW_LIST') },
    ];
  });

  /**
   * A real filter panel. The old "Filtres" button had no `(onClick)` at all — it opened
   * nothing. Type matters here because the grid mixes two unrelated queues.
   */
  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      {
        name: 'kind',
        label: t('COST.APPROVAL_QUEUE.KIND'),
        type: 'multiselect',
        placeholder: t('COST.APPROVAL_QUEUE.FILTER_ALL'),
        // Le filtre « Embauches » disparaît pour qui ne peut pas les décider — sinon il
        // filtre sur une file que l'API ne lui rend pas.
        // A kind appears only for who may decide it — otherwise it filters on a queue the
        // API does not return to them.
        options: [
          { value: 'cost', label: t('COST.APPROVAL_QUEUE.KIND_COST') },
          ...(this.canDecideHiring()
            ? [{ value: 'hiring', label: t('COST.APPROVAL_QUEUE.KIND_HIRING') }] : []),
          ...(this.canDecideAdvance()
            ? [{ value: 'advance', label: t('COST.APPROVAL_QUEUE.KIND_ADVANCE') }] : []),
          ...(this.canDecideSalary()
            ? [{ value: 'salary', label: t('COST.APPROVAL_QUEUE.KIND_SALARY') }] : []),
        ],
      },
      {
        name: 'priority',
        label: t('COST.APPROVAL_QUEUE.PRIORITY'),
        type: 'multiselect',
        placeholder: t('COST.APPROVAL_QUEUE.FILTER_ALL'),
        options: [
          { value: 'urgent', label: t('COST.URGENCY.URGENT') },
          { value: 'normal', label: t('COST.URGENCY.NORMAL') },
          { value: 'low',    label: t('COST.URGENCY.LOW')    },
        ],
      },
      {
        name: 'level',
        label: t('COST.DETAIL.INFO.APPROVAL_LEVEL'),
        type: 'multiselect',
        placeholder: t('COST.APPROVAL_QUEUE.FILTER_ALL'),
        options: this.costLevels().map(l => ({ value: l, label: t(approvalLevelKey(l)!) })),
      },
      {
        name: 'category',
        label: t('COST.LINES.CATEGORY_FILTER_LABEL'),
        type: 'multiselect',
        placeholder: t('COST.LINES.CATEGORY_FILTER_PLACEHOLDER'),
        searchable: true,
        options: this.costCategories(),
      },
      {
        name: 'dateRange',
        label: t('COST.LINES.DATE_RANGE_FILTER_LABEL'),
        type: 'daterange',
      },
      {
        name: 'subCategory',
        label: t('COST.FORM.SUB_CATEGORY_LABEL'),
        type: 'multiselect',
        placeholder: t('COST.APPROVAL_QUEUE.FILTER_ALL'),
        searchable: true,
        options: this.costSubCategories(),
      },
      {
        name: 'currency',
        label: t('COST.FORM.CURRENCY_LABEL'),
        type: 'multiselect',
        placeholder: t('COST.APPROVAL_QUEUE.FILTER_ALL'),
        options: this.itemCurrencies().map(c => ({ value: c, label: c })),
      },
      {
        name: 'amountMin',
        label: t('COST.APPROVAL_QUEUE.FILTER_AMOUNT_MIN'),
        type: 'text',
        placeholder: t('COST.APPROVAL_QUEUE.FILTER_AMOUNT_PH'),
      },
      {
        name: 'amountMax',
        label: t('COST.APPROVAL_QUEUE.FILTER_AMOUNT_MAX'),
        type: 'text',
        placeholder: t('COST.APPROVAL_QUEUE.FILTER_AMOUNT_PH'),
      },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('COST.APPROVAL_QUEUE.FILTERS'),
      applyLabel:   t('COST.LINES.FILTER_APPLY'),
      cancelLabel:  t('COST.LINES.FILTER_CANCEL'),
      resetLabel:   t('COST.LINES.FILTER_RESET'),
      triggerLabel: t('COST.APPROVAL_QUEUE.FILTERS'),
      // Seeded once, in the panel's internal shape — a select is a string[] (§10b).
      initialValues: {
        kind:      [...this.filterKind()],
        priority:  [...this.filterPriority()],
        level:     [...this.filterLevel()],
        category:  [...this.filterCategory()],
        dateRange: this.filterDateRange(),
        subCategory: [...this.filterSubCategory()],
        currency:    [...this.filterCurrency()],
        amountMin:   this.filterAmountMin(),
        amountMax:   this.filterAmountMax(),
      },
    };
  });

  readonly decisionOptions = computed(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { id: 'approve' as CostDecision, icon: 'check_circle', label: t('COST.APPROVAL_QUEUE.APPROVE')    },
      { id: 'return'  as CostDecision, icon: 'undo',         label: t('COST.APPROVAL_QUEUE.COMPLEMENT') },
      { id: 'reject'  as CostDecision, icon: 'cancel',       label: t('COST.APPROVAL_QUEUE.REJECT')     },
    ];
  });

  readonly hiringDecisionOptions = computed(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { id: 'approve', icon: 'check_circle', label: t('COST.APPROVAL_QUEUE.APPROVE') },
      { id: 'reject',  icon: 'cancel',       label: t('COST.APPROVAL_QUEUE.REJECT')  },
    ];
  });

  readonly commentPlaceholder = computed(() => {
    this.translate.currentLang();
    return this.translate.instant(this.modalDecision() === 'approve'
      ? 'COST.APPROVAL_QUEUE.COMMENT_OPT_PLACEHOLDER'
      : 'COST.APPROVAL_QUEUE.COMMENT_REJECT_PLACEHOLDER');
  });

  readonly hiringCommentPlaceholder = computed(() => {
    this.translate.currentLang();
    return this.translate.instant(this.hiringDecision() === 'reject'
      ? 'COST.APPROVAL_QUEUE.COMMENT_REJECT_PLACEHOLDER'
      : 'COST.APPROVAL_QUEUE.COMMENT_OPT_PLACEHOLDER');
  });

  ngOnInit(): void {
    this.restoreState();
    // Sans drapeau, les deux API bornent déjà au périmètre du rôle : plus besoin d'attendre
    // le pays de l'utilisateur (`/ref/me`) pour charger.
    this.loadedKey = this.paysKey();
    this.loadQueue();
    this.loadHiringQueue();
    this.loadAdvances();
    this.loadSalaryChanges();
  }

  /**
   * payroll-service filters by the caller's own entity scope and takes no pays: the header's
   * country is applied here, on each row's `paysId`.
   */
  loadSalaryChanges(): void {
    if (!this.canDecideSalary()) return;
    this.salarySvc.pending().subscribe({
      next: pending => this.salaryChanges.set(this.inHeaderPays(pending)),
      error: err => this.hiringError.set(err?.error?.detail ?? err?.error?.message
        ?? this.translate.instant('COST.APPROVAL_QUEUE.GENERIC_ERROR')),
    });
  }

  /**
   * Both advance steps the caller may act on, each called only with its permission.
   * Not scoped by `paysId` here: payroll-service filters by the caller's own entity scope.
   */
  loadAdvances(): void {
    const calls: Observable<SalaryAdvanceDto[]>[] = [];
    if (this.canValidateAdvance()) calls.push(this.advanceSvc.pendingDirector());
    if (this.canDecideAdvance())   calls.push(this.advanceSvc.pending());
    if (!calls.length) return;
    this.advancesLoading.set(true);
    forkJoin(calls).subscribe({
      next: lists => {
        this.advances.set(this.inHeaderPays(lists.flat()));
        this.advancesLoading.set(false);
      },
      error: err => {
        this.hiringError.set(err?.error?.detail ?? err?.error?.message
          ?? this.translate.instant('COST.APPROVAL_QUEUE.GENERIC_ERROR'));
        this.advancesLoading.set(false);
      },
    });
  }

  loadQueue(): void {
    const paysId = this.paysId();
    this.isLoading.set(true);
    this.svc.getPendingApprovals(paysId).subscribe({
      next:  items => {
        if (paysId !== this.paysId()) return;   // réponse de l'ancien pays
        this.costs.set(items); this.isLoading.set(false); this.firstLoad.set(false);
      },
      error: ()    => { this.isLoading.set(false); this.firstLoad.set(false); },
    });
  }

  /**
   * Le décideur des embauches, côté RH — `APPROVE_HIRING_COST`, la permission que
   * rh-service exige sur /api/hr/cost-approvals.
   *
   * Sans ce test, un approbateur de lignes de coût voyait l'onglet « Embauches », son
   * compteur et son filtre, pour un appel qui lui renvoyait 403 : une file qui paraît vide
   * alors qu'elle est seulement interdite.
   */
  readonly canDecideHiring = computed(() => this.userStore.hasPermission('APPROVE_HIRING_COST'));

  loadHiringQueue(): void {
    if (!this.canDecideHiring()) return;
    this.hiringLoading.set(true);
    this.hiringError.set(null);
    const paysId = this.hiringPaysId();
    this.hiringSvc.getPendingByPays(paysId).subscribe({
      next:  items => {
        if (paysId !== this.hiringPaysId()) return;   // réponse de l'ancien pays
        this.hiringPending.set(items); this.hiringLoading.set(false);
      },
      error: err => {
        this.hiringError.set(err?.error?.detail ?? err?.error?.message
          ?? this.translate.instant('COST.APPROVAL_QUEUE.GENERIC_ERROR'));
        this.hiringLoading.set(false);
      },
    });
  }

  applyFilters(result: FilterResult): void {
    this.filterKind.set(many(result['kind']) as ApprovalKind[]);
    this.filterPriority.set(many(result['priority']));
    this.filterLevel.set(many(result['level']));
    this.filterCategory.set(many(result['category']));
    const range = result['dateRange'] as Date[] | null;
    this.filterDateRange.set(range?.length ? range : null);
    this.filterSubCategory.set(many(result['subCategory']));
    this.filterCurrency.set(many(result['currency']));
    this.filterAmountMin.set(typeof result['amountMin'] === 'string' ? result['amountMin'] : '');
    this.filterAmountMax.set(typeof result['amountMax'] === 'string' ? result['amountMax'] : '');
  }

  navigateToNew(): void {
    // `..` is /finance/cost, which is the list — a "Nouvelle demande" button has to land
    // on the create form.
    this.router.navigate(['../new'], { relativeTo: this.route });
  }

  // ── Decisions ──────────────────────────────────────────────────────────────
  onDecide(event: { item: ApprovalItem; decision: ApprovalDecision }): void {
    const { item, decision } = event;

    // Additive: navigates to the new read-only detail page instead of opening the
    // decision modal. The existing approve/return/reject flow below is untouched --
    // this mirrors the existing 'candidate' branch for hiring items, which likewise
    // window.open()s instead of opening a modal.
    // `cost/:id` is the INVOICE detail page since V93 (item.id = invoice id).
    if (decision === 'view' && item.kind === 'cost') {
      // `from=approval` : le fil d'Ariane de la fiche ramène alors ici, et non à la
      // liste des lignes de coût — c'est ce retour qui retrouve la file filtrée.
      this.router.navigate(['..', item.id], { relativeTo: this.route, queryParams: { from: 'approval' } });
      return;
    }

    if (item.kind === 'advance') {
      this.decidingAdvance.set({ advance: item.advance!, decision: decision === 'reject' ? 'reject' : 'approve' });
      return;
    }

    if (item.kind === 'salary') {
      this.openSalaryDecisionModal(item.salary!, decision === 'reject' ? 'reject' : 'approve');
      return;
    }

    if (item.kind === 'hiring') {
      if (decision === 'candidate') {
        // The candidate's cost detail lives in payroll (simulations, rounds, breakdown) —
        // that is what finance needs to decide, not the RH recruitment record.
        this.router.navigateByUrl(`/payroll/candidate-simulation/${item.hiring!.candidateId}`);
        return;
      }
      // Simulation de coût du candidat, côté Payroll — ouverte dans la même fenêtre
      // (routeur du shell partagé entre les apps).
      if (decision === 'simulation') {
        this.router.navigateByUrl(`/payroll/candidate-simulation/${item.hiring!.candidateId}`);
        return;
      }
      // Le lien « Voir la simulation » de daf-entity-card émet AUSSI un actionClick
      // { id: 'view' } juste après viewClick : sans ce garde-fou, il ouvrirait la pop-up
      // « Approuver » par-dessus la navigation.
      if (decision === 'view') return;
      this.openHiringDecisionModal(item.hiring!, decision === 'reject' ? 'reject' : 'approve');
      return;
    }
    this.openDecisionModal(item.cost!, decision as CostDecision);
  }

  openDecisionModal(cost: CostInvoiceDto, decision: CostDecision): void {
    this.selectedCost.set(cost);
    this.modalDecision.set(decision);
    this.approvalCommentSig.set('');
    this.modalError.set(null);
    const t = (key: string) => this.translate.instant(key);
    this.approvalRef = this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t('COST.APPROVAL_QUEUE.MODAL_TITLE'),
      body:  this.approvalTpl,
      size:  'md',
      closeOnBackdrop: false,
      buttons: [
        { label: t('COST.APPROVAL_QUEUE.MODAL_CANCEL'),  variant: 'secondary', action: r => r.close() },
        { label: t('COST.APPROVAL_QUEUE.MODAL_CONFIRM'), variant: 'primary',   action: () => this.submitApproval() },
      ],
    });
  }

  submitApproval(): void {
    const cost     = this.selectedCost();
    const decision = this.modalDecision();
    if (!cost) return;

    const comment = this.approvalCommentSig().trim();
    if (decision !== 'approve' && !comment) {
      this.modalError.set(this.translate.instant('COST.APPROVAL_QUEUE.REJECT_COMMENT_REQUIRED'));
      return;
    }

    const level = cost.approvalLevelRequired ?? 'L2';
    this.modalError.set(null);

    // The whole invoice is decided at once (V93). "Complément" calls the RETURN endpoint.
    const call$ =
      decision === 'approve' ? this.svc.approveCostInvoice(cost.id, level, comment || undefined)
      : decision === 'return' ? this.svc.returnCostInvoice(cost.id, level, comment)
      :                         this.svc.rejectCostInvoice(cost.id, level, comment);

    call$.subscribe({
      next: () => { this.approvalRef?.close(); this.loadQueue(); },
      error: err => this.modalError.set(
        err.error?.message ?? this.translate.instant('COST.APPROVAL_QUEUE.GENERIC_ERROR')),
    });
  }

  openHiringDecisionModal(item: HiringCostApprovalDto, decision: 'approve' | 'reject'): void {
    this.selectedHiring.set(item);
    this.hiringDecision.set(decision);
    this.hiringCommentSig.set('');
    this.hiringContrePropSig.set(null);
    this.hiringModalError.set(null);
    this.resetCounterSim();
    const t = (key: string) => this.translate.instant(key);
    this.hiringApprovalRef = this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t('COST.APPROVAL_QUEUE.HIRING_MODAL_TITLE'),
      body:  this.hiringApprovalTpl,
      size:  'md',
      closeOnBackdrop: false,
      buttons: [
        { label: t('COST.APPROVAL_QUEUE.MODAL_CANCEL'),  variant: 'secondary', action: r => r.close() },
        { label: t('COST.APPROVAL_QUEUE.MODAL_CONFIRM'), variant: 'primary',   action: () => this.submitHiringApproval() },
      ],
    });
  }

  submitHiringApproval(): void {
    const item     = this.selectedHiring();
    const decision = this.hiringDecision();
    if (!item) return;

    const comment = this.hiringCommentSig().trim();
    if (decision === 'reject' && !comment) {
      this.hiringModalError.set(this.translate.instant('COST.APPROVAL_QUEUE.REJECT_COMMENT_REQUIRED'));
      return;
    }

    const contreProp = this.hiringContrePropSig();
    // A counter-proposal on an offer round goes straight to the candidate: never uncosted.
    if (decision === 'reject' && contreProp != null && item.jobOfferId != null && !this.hiringCounterSimRaw) {
      this.hiringModalError.set(this.translate.instant(this.hiringCounterSimLoading()
        ? 'COST.APPROVAL_QUEUE.COUNTER_SIM_WAIT'
        : 'COST.APPROVAL_QUEUE.COUNTER_SIM_REQUIRED'));
      return;
    }

    this.hiringModalError.set(null);
    const call$ = decision === 'approve'
      ? this.hiringSvc.approve(item.id, comment || undefined)
      : this.hiringSvc.reject(item.id, comment, contreProp ?? undefined,
          contreProp != null ? this.hiringCounterSimRaw ?? undefined : undefined);

    call$.subscribe({
      next: () => {
        this.hiringApprovalRef?.close();
        this.hiringPending.update(list => list.filter(i => i.id !== item.id));
      },
      error: err => this.hiringModalError.set(
        err?.error?.detail ?? err?.error?.message
        ?? this.translate.instant('COST.APPROVAL_QUEUE.GENERIC_ERROR')),
    });
  }

  /**
   * The DAF types its counter-proposal: the previous costing no longer matches the figure, so
   * it is dropped at once, and the new one runs after a short pause in typing.
   */
  onHiringCounterChange(raw: unknown): void {
    const value = raw === '' || raw == null ? null : +raw;
    this.hiringContrePropSig.set(value != null && Number.isFinite(value) && value > 0 ? value : null);
    this.resetCounterSim();
    const net = this.hiringContrePropSig();
    if (net == null) return;
    this.hiringCounterSimTimer = setTimeout(() => this.runCounterSim(net), 500);
  }

  private runCounterSim(net: number): void {
    const item = this.selectedHiring();
    if (!item) return;
    this.hiringCounterSimLoading.set(true);
    this.hiringCounterSimError.set(null);
    this.hiringSvc.simulateFromNet(item.paysId, net, item.contractTypeCode || 'CDI').subscribe({
      next: res => {
        // Typed again while the engine was answering: this result is for an old figure.
        if (this.hiringContrePropSig() !== net) return;
        this.hiringCounterSim.set(res);
        this.hiringCounterSimRaw = JSON.stringify(res);
        this.hiringCounterSimLoading.set(false);
      },
      error: err => {
        if (this.hiringContrePropSig() !== net) return;
        this.hiringCounterSimLoading.set(false);
        this.hiringCounterSimError.set(err?.error?.detail ?? err?.error?.message
          ?? this.translate.instant('COST.APPROVAL_QUEUE.COUNTER_SIM_ERROR'));
      },
    });
  }

  private resetCounterSim(): void {
    if (this.hiringCounterSimTimer) clearTimeout(this.hiringCounterSimTimer);
    this.hiringCounterSimTimer = null;
    this.hiringCounterSim.set(null);
    this.hiringCounterSimRaw = null;
    this.hiringCounterSimLoading.set(false);
    this.hiringCounterSimError.set(null);
  }

  /** The request's own loaded cost, to compare the counter-proposal with. */
  hiringRequestedLoadedCost(item: HiringCostApprovalDto): number | null {
    return this.hiringSvc.parseSnapshot(item.simulationSnapshot).loadedCost ?? null;
  }

  /** An amount in the engine's currency for the counter-proposal costing. */
  simAmount(value: number | null | undefined, currency: string | null | undefined): string {
    return this.currency.transform(value ?? null,
      currency ?? this.currencyContext.defaultCurrency() ?? 'EUR');
  }

  // ── Salary advances ────────────────────────────────────────────────────────
  /**
   * Decided in the shared modal. A director's validation moves the advance on to the DAF:
   * reloading puts it back in this queue for whoever holds the DAF code.
   */
  onAdvanceDecided(saved: SalaryAdvanceDto): void {
    this.decidingAdvance.set(null);
    this.advances.update(list => list.filter(a => a.id !== saved.id));
    if (saved.status === 'PENDING_FINANCE') this.loadAdvances();
  }

  // ── Salary revisions ───────────────────────────────────────────────────────
  openSalaryDecisionModal(change: SalaryChangeDto, decision: 'approve' | 'reject'): void {
    this.selectedSalary.set(change);
    this.salaryDecision.set(decision);
    this.salaryComment.set('');
    this.salaryModalError.set(null);
    const t = (key: string) => this.translate.instant(key);
    this.salaryRef = this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t('COST.APPROVAL_QUEUE.SALARY_MODAL_TITLE'),
      body:  this.salaryDecisionTpl,
      size:  'lg',
      closeOnBackdrop: false,
      buttons: [
        { label: t('COST.APPROVAL_QUEUE.MODAL_CANCEL'),  variant: 'secondary', action: r => r.close() },
        { label: t('COST.APPROVAL_QUEUE.MODAL_CONFIRM'), variant: 'primary',   action: () => this.submitSalaryDecision() },
      ],
    });
  }

  /** Guarded here as well as server-side: a ModalButton has no reactive `disabled`. */
  submitSalaryDecision(): void {
    const change = this.selectedSalary();
    if (!change) return;
    const comment = this.salaryComment().trim();
    if (this.salaryDecision() === 'reject' && !comment) {
      this.salaryModalError.set(this.translate.instant('COST.APPROVAL_QUEUE.REJECT_COMMENT_REQUIRED'));
      return;
    }
    this.salaryModalError.set(null);
    const call$ = this.salaryDecision() === 'approve'
      ? this.salarySvc.approve(change.id, comment || null)
      : this.salarySvc.reject(change.id, comment);
    call$.subscribe({
      next: saved => {
        this.salaryRef?.close();
        this.salaryChanges.update(list => list.filter(s => s.id !== saved.id));
      },
      error: err => this.salaryModalError.set(
        err?.error?.detail ?? err?.error?.message ?? this.translate.instant('COST.APPROVAL_QUEUE.GENERIC_ERROR')),
    });
  }

  /** Employer cost difference over a year (after − before) × 12; 0 when either is unknown. */
  salaryAnnualImpact(s: SalaryChangeDto): number {
    return s.monthlyCostBefore != null && s.monthlyCostAfter != null
      ? (s.monthlyCostAfter - s.monthlyCostBefore) * 12 : 0;
  }

  salaryDate(iso: string | null): string {
    if (!iso) return '—';
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return new Date(iso).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  /** « Tickets restaurant 198 TND, Transport 150 TND » — as priced in the simulation. */
  salaryBenefits(list: { labelFr: string | null; labelEn: string | null; code: string; monthlyValue: number | null }[], currency: string): string {
    const en = this.translate.currentLang() === 'en';
    return list.map(b => `${(en ? b.labelEn : null) ?? b.labelFr ?? b.code} ${this.advanceAmount(b.monthlyValue, currency)}`).join(', ');
  }

  /** The advance's own currency, with that currency's decimals — never converted. */
  advanceAmount(value: number | null | undefined, currency: string | null): string {
    if (value === null || value === undefined) return '—';
    const digits = currencyFractionDigits(currency);
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const formatted = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(value);
    return currency ? `${formatted} ${currency}` : formatted;
  }

  advanceMonth(ym: string | null): string {
    if (!ym) return '—';
    const [y, m] = ym.slice(0, 7).split('-').map(Number);
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return new Date(y, (m || 1) - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  }

  // ── Formatting used by the modal bodies ────────────────────────────────────
  /** TTC dans la devise d'affichage au taux du mois de la période comptable (comme le P&L), suivi
   *  de l'équivalent EUR quand la facture et l'affichage ne sont pas déjà en EUR. */
  costAmountLabel(cost: CostInvoiceDto): string {
    const cur   = cost.currency ?? this.currencyContext.defaultCurrency() ?? 'EUR';
    const at    = costPeriod(cost);
    const local = this.currency.transform(cost.grossAmountLocal, cur, at);
    return cur.toUpperCase() !== 'EUR' && this.displaySvc.selectedCurrency().toUpperCase() !== 'EUR'
      ? `${local} (${formatEurAt(this.rates, cost.grossAmountLocal, cur, at)})`
      : local;
  }

  /** TTC en EUR au taux mensuel de la période comptable — ce que le tableau trie et que le filtre
   *  de montant compare. */
  costAmount(cost: CostInvoiceDto): number | null {
    if (cost.grossAmountLocal == null) return cost.grossAmountEur ?? null;
    const cur = cost.currency ?? this.currencyContext.defaultCurrency() ?? 'EUR';
    return this.rates.convert(cost.grossAmountLocal, cur, 'EUR', costPeriod(cost));
  }

  /** "Supplier · N° facture" — an invoice without a supplier reads "Sans fournisseur". */
  costTitle(cost: CostInvoiceDto): string {
    const supplier = cost.supplierName ?? this.translate.instant('COST.LINES.NO_SUPPLIER_CARD');
    return cost.supplierInvoiceNumber ? `${supplier} · ${cost.supplierInvoiceNumber}` : supplier;
  }

  /** Category summary of an invoice, for the decision modal header. */
  costCategoryLabel(cost: CostInvoiceDto): string {
    return invoiceCategorySummary(cost, this.translate.currentLang(),
      (key, params) => this.translate.instant(key, params));
  }

  hiringLoadedCostLabel(item: HiringCostApprovalDto): string {
    const snap = this.hiringSvc.parseSnapshot(item.simulationSnapshot);
    return this.currency.transform(snap.loadedCost ?? null, snap.localCurrency ?? this.currencyContext.defaultCurrency() ?? 'EUR');
  }
}

/** Local calendar day as `YYYY-MM-DD` — never toISOString(), which shifts to UTC. */
function toIsoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A multi-select value (or an older single value, '' / null = none) → the codes kept. */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string | number => x != null && x !== '').map(String);
  return v != null && v !== '' ? [String(v)] : [];
}

/** Amount bound typed as text ('1 500,50' accepted) → number, or null when empty/invalid. */
function parseAmount(raw: string): number | null {
  // JS `\s` also covers the non-breaking/narrow spaces fr-FR number formatting inserts.
  const s = raw.replace(/\s/g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
