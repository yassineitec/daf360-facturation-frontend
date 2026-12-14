import { DestroyRef } from '@angular/core';
import { CountryPickerService } from '../../../core/country-picker.service';
import { Component, OnInit, TemplateRef, ViewChild, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  selectSelectedCountryId,
  ButtonComponent, FilterField, FilterResult, MetricCardComponent, MetricCardOptions,
  PaginationComponent, SearchToolbarComponent, SearchToolbarFilterConfig, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { CostService } from '../cost.service';
import { COST_STATUS_CONFIG, CostInvoiceDto, ListValueDto, SupplierCostSummaryDto, localizedLabel } from '../cost.model';
import { forkJoin } from 'rxjs';
import { ClientService } from '../../clients/client.service';
import { statusKey } from '../cost-display';
import { CostLinesCardsSectionComponent } from './cost-lines-cards-section.component';
import { CostInvoiceSort, CostLinesTableSectionComponent } from './cost-lines-table-section.component';
import { CostSupplierCardsSectionComponent } from './cost-supplier-cards-section.component';
import { ReglementModalComponent } from '../modals/reglement-modal.component';
import {
  invoiceCategories, invoiceHasCategory, invoiceMatchesText, invoicePayableAmount,
} from './cost-invoice-display';
import { CostLinesStateService } from './cost-lines-state.service';
import { ExportService } from '../../../core/export.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';

type ViewMode = 'grid' | 'list' | 'supplier';

/** Jour local `yyyy-MM-dd` — jamais `toISOString()`, qui recule d'un jour à l'est d'UTC. */
function toIsoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * The cost list page. Since V93 one row / card = one cost INVOICE (a supplier invoice
 * holding one or more cost lines) — the invoice is the unit of entry, approval and payment.
 */
@Component({
  selector: 'app-cost-lines',
  standalone: true,
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, ButtonComponent, MetricCardComponent, PaginationComponent,
    SearchToolbarComponent, CostLinesCardsSectionComponent, CostLinesTableSectionComponent,
    CostSupplierCardsSectionComponent, ReglementModalComponent,
  ],
  host: { class: 'block' },
  // Conversion du P&L : chaque facture au taux moyen du mois de sa période comptable
  // (voir MonthlyCurrencyRateService) ; les cartes fournisseurs sont converties par le serveur.
  providers: [{ provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './cost-lines.component.html',
})
export class CostLinesComponent implements OnInit {
  /** Sélecteur de pays : seulement les pays qui ont des factures fournisseurs (liste complète rendue en quittant la page). */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    picker.restrictWhileAlive(this, picker.usedPays('costs'), inject(DestroyRef));
  })();

  /** Vue tableau uniquement (undefined en vues cartes et fournisseur) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(CostLinesTableSectionComponent);
  /** Boutons de la page — rendus dans l'en-tête de cost.component. */
  readonly pageActions = viewChild<TemplateRef<unknown>>('pageActions');

  private readonly svc       = inject(CostService);
  private readonly clientSvc = inject(ClientService);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);

  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  /** Rien à exporter : aucune facture côté serveur (vues factures), aucune carte (vue fournisseur). */
  readonly exportDisabled = computed(() =>
    this.viewMode() === 'supplier' ? this.supplierSummaries().length === 0 : this.total() === 0);

  /**
   * Export généré par le backend (CostListExportController). Vues cartes / tableau : TOUTES
   * les factures de l'entité — le serveur rejoue le statut, la recherche, la catégorie, la
   * période, les montants et le tri, alors qu'à l'écran ces filtres (sauf le statut) ne
   * portent que sur la page chargée. Vue « Par fournisseur » : une ligne par fournisseur.
   */
  exportExcel(): void {
    const paysId = this.paysId();
    if (this.exportDisabled()) return;
    const day = toIsoDay(new Date());
    if (this.viewMode() === 'supplier') {
      this.exportSvc.download(this.exportSvc.costBySupplier(paysId), `Couts_par_fournisseur_${day}.xlsx`, this.exporting);
      return;
    }
    const range = this.dateRangeFilter();
    const num = (v: string) => {
      const n = v.trim() ? Number(v) : NaN;
      return Number.isFinite(n) ? n : null;
    };
    this.exportSvc.download(
      this.exportSvc.costInvoices(paysId, {
        status:     this.statusFilter() || null,
        search:     this.searchText().trim() || null,
        categoryId: this.categoryFilter() ? Number(this.categoryFilter()) : null,
        dateFrom:   range && range.length >= 2 ? toIsoDay(range[0]) : null,
        dateTo:     range && range.length >= 2 ? toIsoDay(range[1]) : null,
        amountMin:  num(this.amountMinFilter()),
        amountMax:  num(this.amountMaxFilter()),
        sort:       this.sortParam(),
      }),
      `Couts_${day}.xlsx`, this.exporting);
  }

  private readonly headerPaysList = inject(HeaderPaysService).paysList;

  /**
   * Les entités dont on lit les coûts : ids FINANCE de tous les drapeaux cochés (`178,63`) ;
   * null = « Tous les pays » (le serveur applique alors le périmètre du rôle). Les montants
   * de la vue « par fournisseur » sont en EUR : ils s'additionnent d'un pays à l'autre.
   */
  readonly paysId = computed<string | null>(() => this.headerPaysList() ?? null);
  private loadedPaysId: string | null | undefined = undefined;

  /**
   * Changement de pays (drapeau, ou arrivée du pays de l'utilisateur) : page 0, liste
   * rechargée, vue « par fournisseur » recalculée — ses cartes étaient celles de l'ancien pays.
   */
  private readonly followPays = effect(() => {
    const paysId = this.paysId();
    untracked(() => {
      if (paysId === this.loadedPaysId) return;
      const first = this.loadedPaysId === undefined;
      this.loadedPaysId = paysId;
      if (!first) this.page.set(0);
      this.supplierSummaries.set([]);
      this.supplierSummariesLoaded.set(false);
      this.load();
      // Retour (ou déjà) sur la vue « par fournisseur » : elle ne se charge sinon qu'à la bascule.
      if (this.viewMode() === 'supplier') this.loadSupplierSummaries();
    });
  });

  invoices = signal<CostInvoiceDto[]>([]);
  total    = signal(0);
  page     = signal(0);
  size     = signal(25);

  statusFilter    = signal('');
  categoryFilter  = signal('');
  /** Client-side only, like categoryFilter -- GET /cost-invoices has neither a
   *  date-range nor an amount-range param. */
  dateRangeFilter = signal<Date[] | null>(null);
  amountMinFilter = signal('');
  amountMaxFilter = signal('');
  searchText      = signal('');
  viewMode        = signal<ViewMode>('grid');

  /**
   * Tri serveur choisi dans l'en-tête du tableau : `sort` tel qu'affiché (graine de la
   * flèche), `sortParam` tel qu'envoyé à l'API (champs de `CostInvoice`). Il porte sur la
   * liste paginée — les cartes suivent le même ordre puisqu'elles lisent la même page.
   */
  readonly sort      = signal<CostInvoiceSort | null>(null);
  private readonly sortParam = signal<string | null>(null);

  private readonly listState = inject(CostLinesStateService);

  /**
   * Chaque changement de filtre, de tri, de page ou de vue est mémorisé, pour que le
   * retour depuis une fiche (fil d'Ariane) retrouve la liste telle qu'on l'a quittée.
   * Le premier passage a lieu après `ngOnInit`, donc après la restauration : il réécrit
   * l'état restauré, sans l'écraser par des valeurs vides.
   */
  private readonly persistState = effect(() => {
    this.listState.save({
      searchText: this.searchText(),
      status:     this.statusFilter(),
      category:   this.categoryFilter(),
      dateRange:  this.dateRangeFilter(),
      amountMin:  this.amountMinFilter(),
      amountMax:  this.amountMaxFilter(),
      sort:       this.sort(),
      sortParam:  this.sortParam(),
      page:       this.page(),
      size:       this.size(),
      viewMode:   this.viewMode(),
    });
  });

  /**
   * Avant le premier rendu : `daf-filter` ne lit `initialValues` qu'une fois, le panneau
   * doit donc naître avec les valeurs restaurées.
   */
  private restoreState(): void {
    const s = this.listState.restore();
    if (!s) return;
    this.searchText.set(s.searchText);
    this.statusFilter.set(s.status);
    this.categoryFilter.set(s.category);
    this.dateRangeFilter.set(s.dateRange);
    this.amountMinFilter.set(s.amountMin);
    this.amountMaxFilter.set(s.amountMax);
    this.sort.set(s.sort);
    this.sortParam.set(s.sortParam);
    this.page.set(s.page);
    this.size.set(s.size);
    this.viewMode.set(s.viewMode);
  }

  /** "By supplier" cards view -- loaded lazily, the first time the toggle switches to
   *  'supplier', not on every ngOnInit. `supplierSummariesLoaded` (not `.length === 0`)
   *  is what gates re-fetching, so a pays with genuinely zero invoices doesn't re-fetch
   *  every time the toggle switches back to 'supplier'. */
  supplierSummaries        = signal<SupplierCostSummaryDto[]>([]);
  supplierSummariesLoading = signal(false);
  supplierSummariesLoaded  = signal(false);

  isLoading   = signal(false);
  serverError = signal<string | null>(null);
  actionError = signal<string | null>(null);

  @ViewChild('reglementModal') private reglementModal!: ReglementModalComponent;

  /**
   * Pays dont on lit la liste COST_CATEGORY : ceux des drapeaux cochés ; en « Tous les pays »,
   * ceux des factures chargées (la liste se lit par pays). Clé triée pour ne recharger qu'au
   * changement réel.
   */
  private readonly categoryPaysKey = computed<string>(() => {
    const list = this.paysId();
    const ids = list
      ? list.split(',').map(s => s.trim()).filter(Boolean)
      : [...new Set(this.invoices().map(inv => inv.paysId).filter((p): p is number => p != null))].map(String);
    return [...new Set(ids)].sort().join(',');
  });

  /** COST_CATEGORY des pays ci-dessus, dans l'ordre du paramétrage (même appel que /finance/cost/new). */
  private readonly categoryValues = signal<ListValueDto[]>([]);
  private readonly loadCategoryValues = effect(onCleanup => {
    const key = this.categoryPaysKey();
    if (!key) { this.categoryValues.set([]); return; }
    const sub = forkJoin(key.split(',').map(p => this.svc.getListValues('COST_CATEGORY', Number(p))))
      .subscribe(lists => {
        const seen = new Set<number>();
        this.categoryValues.set(lists.flat().filter(v => !seen.has(v.id) && !!seen.add(v.id)));
      });
    onCleanup(() => sub.unsubscribe());
  });

  /**
   * Options du filtre catégorie = celles du formulaire de saisie (/finance/cost/new) : la liste
   * paramétrée COST_CATEGORY, ordre du paramétrage, sans les AUTO_PUSH (alimentées par d'autres
   * modules). Une catégorie portée par une facture chargée mais absente de cette liste
   * (AUTO_PUSH, désactivée…) est ajoutée en fin, pour rester filtrable.
   */
  private readonly invoiceCategoryOptions = computed(() => {
    const lang = this.translate.currentLang();
    const options = this.categoryValues()
      .filter(c => c.sourceType !== 'AUTO_PUSH')
      .map(c => ({ value: String(c.id), label: localizedLabel(c.labelFr, c.labelEn, lang) ?? c.code }));
    const known = new Set(options.map(o => o.value));
    for (const inv of this.invoices()) {
      for (const c of invoiceCategories(inv, lang)) {
        if (!known.has(String(c.id))) { known.add(String(c.id)); options.push({ value: String(c.id), label: c.label }); }
      }
    }
    return options;
  });

  /** Client-side over the loaded page — the endpoint takes `status` but no free text, no
   *  category, no date range and no amount range. Only the current page is filtered, not
   *  the full result set. Category: the invoice matches when ANY of its lines does. Date:
   *  the invoice date. Amount: the invoice TTC (local currency). */
  readonly visibleInvoices = computed<CostInvoiceDto[]>(() => {
    const q = this.searchText().toLowerCase().trim();
    const cat = this.categoryFilter();
    const [dateFrom, dateTo] = this.dateRangeBounds();
    const amountMin = this.amountMinFilter() ? Number(this.amountMinFilter()) : null;
    const amountMax = this.amountMaxFilter() ? Number(this.amountMaxFilter()) : null;
    return this.invoices()
      .filter(inv => !cat || invoiceHasCategory(inv, +cat))
      .filter(inv => invoiceMatchesText(inv, q))
      .filter(inv => {
        if (!dateFrom && !dateTo) return true;
        if (!inv.invoiceDate) return false;
        const d = new Date(inv.invoiceDate);
        return (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo);
      })
      .filter(inv => {
        if (amountMin == null && amountMax == null) return true;
        const amount = inv.grossAmountLocal;
        if (amount == null) return false;
        return (amountMin == null || amount >= amountMin) && (amountMax == null || amount <= amountMax);
      });
  });

  /** `daterange` emits a 2-element `[start, end]` array (or null) -- the end bound is
   *  widened to the end of its day so "01/09 - 05/09" includes invoices dated 05/09. */
  private dateRangeBounds(): [Date | null, Date | null] {
    const range = this.dateRangeFilter();
    if (!range || range.length < 2) return [null, null];
    const [from, to] = range;
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    return [from, end];
  }

  /** KPI tiles count INVOICES (of the loaded page), not lines. */
  draftCount    = computed(() => this.invoices().filter(i => i.status === 'DRAFT').length);
  pendingCount  = computed(() => this.invoices().filter(i => i.status === 'SUBMITTED').length);
  approvedCount = computed(() =>
    this.invoices().filter(i => ['APPROVED', 'VALIDATED', 'PARTIALLY_PAID', 'POSTED'].includes(i.status)).length,
  );

  readonly totalPagesCount = computed(() => Math.ceil(this.total() / this.size()) || 1);

  /** Complete literal Tailwind classes on lib tokens (UI-PLAYBOOK §3/§4). */
  readonly kpiDrafts   : MetricCardOptions = { icon: 'edit_note',        iconColor: 'text-primary', iconBg: 'bg-primary/10' };
  readonly kpiPending  : MetricCardOptions = { icon: 'pending_actions',  iconColor: 'text-warning', iconBg: 'bg-warning/10' };
  readonly kpiApproved : MetricCardOptions = { icon: 'check_circle',     iconColor: 'text-teal',    iconBg: 'bg-teal/10'    };

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid',     icon: 'grid_view',  tooltip: this.translate.instant('COST.LINES.VIEW_GRID') },
      { id: 'list',     icon: 'table_rows', tooltip: this.translate.instant('COST.LINES.VIEW_LIST') },
      { id: 'supplier', icon: 'store',      tooltip: this.translate.instant('COST.LINES.VIEW_SUPPLIER') },
    ];
  });

  /** Status lives *inside* the filter panel — never as a loose select (§1). */
  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      {
        name: 'status',
        label: t('COST.LINES.STATUS_FILTER_LABEL'),
        type: 'select',
        placeholder: t('COST.LINES.STATUS_FILTER_PLACEHOLDER'),
        // Keys, not COST_STATUS_CONFIG's hardcoded French labels.
        options: Object.keys(COST_STATUS_CONFIG).map(value => ({ value, label: t(statusKey(value)) })),
      },
      {
        name: 'category',
        label: t('COST.LINES.CATEGORY_FILTER_LABEL'),
        type: 'select',
        placeholder: t('COST.LINES.CATEGORY_FILTER_PLACEHOLDER'),
        searchable: true,
        options: this.invoiceCategoryOptions(),
      },
      {
        name: 'dateRange',
        label: t('COST.LINES.DATE_RANGE_FILTER_LABEL'),
        type: 'daterange',
      },
      {
        name: 'amountMin',
        label: t('COST.LINES.AMOUNT_MIN_FILTER_LABEL'),
        type: 'text',
        placeholder: t('COST.LINES.AMOUNT_MIN_FILTER_PLACEHOLDER'),
      },
      {
        name: 'amountMax',
        label: t('COST.LINES.AMOUNT_MAX_FILTER_LABEL'),
        type: 'text',
        placeholder: t('COST.LINES.AMOUNT_MAX_FILTER_PLACEHOLDER'),
      },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('COST.LINES.FILTERS'),
      applyLabel:   t('COST.LINES.FILTER_APPLY'),
      cancelLabel:  t('COST.LINES.FILTER_CANCEL'),
      resetLabel:   t('COST.LINES.FILTER_RESET'),
      triggerLabel: t('COST.LINES.FILTERS'),
      // Seeded once, in the panel's internal shape — a select is a string[] (§10b).
      initialValues: {
        status:     this.statusFilter()   ? [this.statusFilter()]   : [],
        category:   this.categoryFilter() ? [this.categoryFilter()] : [],
        dateRange:  this.dateRangeFilter(),
        amountMin:  this.amountMinFilter(),
        amountMax:  this.amountMaxFilter(),
      },
    };
  });

  ngOnInit(): void {
    this.restoreState();
    // Le premier chargement est fait par `followPays` (drapeaux) : sans drapeau, le serveur
    // borne déjà la liste au périmètre du rôle — plus besoin du pays de l'utilisateur ici.
  }

  /** Bumped à chaque chargement : une page lente de l'ancien pays est ignorée. */
  private loadSeq = 0;

  load(): void {
    const paysId = this.paysId();
    const seq = ++this.loadSeq;
    this.isLoading.set(true);
    this.serverError.set(null);
    this.svc.getCostInvoices({
      paysId,
      status: this.statusFilter() || null,
      page:   this.page(),
      size:   this.size(),
      sort:   this.sortParam(),
    }).subscribe({
      next: p => {
        if (seq !== this.loadSeq) return;
        // Page restaurée devenue hors limites (factures supprimées entre-temps) :
        // on retombe sur la première plutôt que d'afficher une liste vide.
        if (p.content.length === 0 && this.page() > 0) {
          this.page.set(0);
          this.load();
          return;
        }
        this.invoices.set(p.content);
        this.total.set(p.totalElements);
        this.isLoading.set(false);
      },
      error: err => {
        this.serverError.set(err.error?.message ?? this.translate.instant('COST.LINES.LOAD_ERROR'));
        this.isLoading.set(false);
      },
    });
  }

  applyFilters(result: FilterResult): void {
    this.statusFilter.set((result['status'] as string | null) ?? '');
    this.categoryFilter.set((result['category'] as string | null) ?? '');
    this.dateRangeFilter.set((result['dateRange'] as Date[] | null) ?? null);
    this.amountMinFilter.set((result['amountMin'] as string | null) ?? '');
    this.amountMaxFilter.set((result['amountMax'] as string | null) ?? '');
    this.page.set(0);
    this.load();
  }

  /** Nouveau tri d'en-tête → retour à la première page, triée par le serveur. */
  onSortChange(change: { sort: CostInvoiceSort | null; param: string | null }): void {
    this.sort.set(change.sort);
    this.sortParam.set(change.param);
    this.page.set(0);
    this.load();
  }

  goToPage(p: number): void {
    if (p < 0 || p >= this.totalPagesCount()) return;
    this.page.set(p);
    this.load();
  }

  /** `pageSizeChange` fires alone — the page decides to go back to the first page (§7). */
  onPageSize(size: number): void {
    this.size.set(size);
    this.page.set(0);
    this.load();
  }

  /** `cost/new` = the new-invoice form. */
  openCreate(): void { this.router.navigate(['new'], { relativeTo: this.route }); }
  /** `cost/:id` is the INVOICE detail page since V93, `cost/:id/edit` the invoice form. */
  openDetail(inv: CostInvoiceDto): void { this.router.navigate([inv.id], { relativeTo: this.route }); }
  openEdit(inv: CostInvoiceDto): void { this.router.navigate([inv.id, 'edit'], { relativeTo: this.route }); }

  /** Lazily loads the by-supplier aggregation the first time the toggle switches to
   *  'supplier' -- not on every ngOnInit, since the flat grid/list views never need it. */
  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
    if (mode === 'supplier' && !this.supplierSummariesLoaded() && !this.supplierSummariesLoading()) {
      this.loadSupplierSummaries();
    }
  }

  private readonly displayCurrency = inject(CurrencyDisplayService);
  private supplierCurrencyAsked: string | null = null;
  /** Totaux fournisseurs convertis côté serveur : changer de devise les redemande. */
  private readonly reloadSuppliersOnCurrency = effect(() => {
    const cur = this.displayCurrency.selectedCurrency();
    if (this.supplierCurrencyAsked === null || cur === this.supplierCurrencyAsked) return;
    untracked(() => this.loadSupplierSummaries());
  });

  private loadSupplierSummaries(): void {
    const paysId = this.paysId();
    const currency = this.displayCurrency.selectedCurrency();
    this.supplierCurrencyAsked = currency;
    this.supplierSummariesLoading.set(true);
    this.svc.getCostInvoicesBySupplier(paysId, currency).subscribe({
      next: rows => {
        if (paysId !== this.paysId() || currency !== this.supplierCurrencyAsked) return;   // réponse périmée
        this.supplierSummaries.set(rows);
        this.supplierSummariesLoading.set(false);
        this.supplierSummariesLoaded.set(true);
      },
      error: () => {
        this.supplierSummariesLoading.set(false);
        this.supplierSummariesLoaded.set(true);
      },
    });
  }

  /** Navigates to the supplier detail page. `null` means the "Sans fournisseur"
   *  pseudo-card, routed to the literal `supplier/none` path. */
  openSupplierCard(supplierId: number | null): void {
    this.router.navigate(['supplier', supplierId ?? 'none'], { relativeTo: this.route });
  }

  submitInvoice(inv: CostInvoiceDto): void {
    this.actionError.set(null);
    this.svc.submitCostInvoice(inv.id).subscribe({
      next:  () => this.load(),
      error: err => this.actionError.set(err.error?.message ?? this.translate.instant('COST.LINES.SUBMIT_ERROR')),
    });
  }

  /** One règlement per invoice; the expected amount is what is paid to the supplier (TTC − RS). */
  openReglementForInvoice(inv: CostInvoiceDto): void {
    this.reglementModal.open({
      editing:               null,
      costInvoiceId:         inv.id,
      expectedAmount:        invoicePayableAmount(inv),
      invoiceReference:      inv.reference,
      supplierInvoiceNumber: inv.supplierInvoiceNumber,
      currency:              inv.currency,
      paysId:                inv.paysId,
    }, () => this.load());
  }
}
