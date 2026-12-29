import { Component, DestroyRef, OnInit, Pipe, PipeTransform, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { injectFlagEntity } from '../../../core/flag-entity';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import {
  ButtonComponent, CheckboxComponent, DafCellDirective, DataTableComponent,
  ModalService, PageComponent, PageHeaderComponent, SelectComponent, SelectOption,
  StatusBadgeComponent, TabItem, TabsComponent, TableColumn, TableConfig, TableRow,
  BreadcrumbItem,
} from '@khalilrebhiitec/daf360';
import { ClientService } from '../../clients/client.service';
import { PaysRefDto } from '../../affaires/affaire.model';
import { UserStore } from '../../../core/user.store';
import { GroupCatalogueLineService } from '../group-catalogue-line.service';
import { GroupCatalogueLineDto, PlPeriodDto } from '../pl-reporting.model';
import { PlPeriodService } from '../pl-period.service';
import { PlCatalogueAdminService } from '../pl-catalogue-admin.service';
import { PlBudgetRowAdminService } from '../pl-budget-row-admin.service';
import {
  PlBudgetRowDto, PlBudgetRowMappingDto, PlBudgetRowMappingEntryDto, PlBudgetRowTransform,
} from '../pl-budget-row.model';
import {
  PL_CATALOGUE_SOURCE_TYPES, PlAmountBasis, PlCataloguePreviewResultDto, PlCatalogueSourceType,
  PlCatalogueStatusConfigDto, PlCatalogueStatusConfigVersionDto, PlCategoryLineMappingDto,
  PlCategoryLineMappingVersionDto, PlCategoryMappingRole, PlCostCategoryDto, PlCostLineDto,
} from '../pl-catalogue.model';
import { CategoryBasisChange, CategoryLinkChange, PlCategoryLinkBoardComponent } from './pl-category-link-board.component';
import { PlRevenueMappingTabComponent } from './pl-revenue-mapping-tab.component';

/** Sentinel for the "Global Default" pays option — `paysId=null` server-side, never a real id. */
const GLOBAL_DEFAULT = 0;

/** L'onglet « Taux de change » (taux mensuels) a été déplacé dans Administration → Taux mensuels
 *  (`PlFxRatesAdminComponent`), pour regrouper tous les taux au même endroit. */
type CatalogueTab = 'status' | 'mapping' | 'revenue';
type MappingSheet = 'template' | 'budget';

/** `row['catalogueLineIds']` on the Budget mapping table is a `number[]`, but `daf-select`'s
 *  `[selected]` input expects `string[]` — this tiny standalone pipe keeps that conversion purely
 *  declarative in the template, matching this codebase's existing pipe usage style. Only ever
 *  used from `pl-catalogue-admin.component.html`, so it lives in this file rather than its own. */
@Pipe({ name: 'plAsStrings', standalone: true })
export class PlAsStringsPipe implements PipeTransform {
  transform(value: number[]): string[] {
    return value.map(String);
  }
}

/**
 * P&L source catalogue admin (docs/PL_CATALOGUE_PLAN.md §6 in daf360-facturation-service,
 * F.08 follow-on). Two sub-screens sharing one pays selector:
 *  - Status config: which statuses count as "active" per source type (COST_BOOKED etc.).
 *  - Category → line mapping (DEC-CATMAP-1): which `group_catalogue_lines` row each REAL,
 *    per-pays cost category (`fact_configurable_list_values` type `COST_CATEGORY` — the same
 *    category a user picks on a cost line) re-attributes to, and under what role (COST/
 *    EXTERNAL_COGS/MANUAL/EXCLUDED) — see coverage check below. `group_catalogue_lines` itself
 *    is the TARGET only; rendered one row per line (not per category), each with a multi-select
 *    of the categories currently assigned to it — `lines` below still reads it for that grouping.
 *
 * Two plan items from §6 are NOT built here, by deliberate scope decision, not oversight:
 *  - Preview (run a DRAFT config against a closed period without persisting) — no backend
 *    endpoint exists for this; building one safely (a parallel, non-mutating execution path
 *    through PlPeriodService/PlWorkbookExportService) is a meaningfully sized feature in its
 *    own right, not "a small addition" — left for a dedicated follow-up pass.
 *  - Version history (list of ARCHIVED versions with who/when) — `getStatusConfig`/
 *    `getCategoryMapping` only ever return the current DRAFT-or-ACTIVE row, never the archive;
 *    there is no endpoint to list past versions. Only the CURRENT version/status is shown.
 *  - The plan's "two-actor" activation (mirroring budget_references' separate CD/Group
 *    approval steps) is not implemented — the backend's `activate` endpoints are single-step
 *    (one `approvedBy`), matching what's actually built; the UI reflects that honestly as one
 *    "Activer" action rather than inventing a second step the API can't support.
 */
@Component({
  selector: 'app-pl-catalogue-admin',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, SelectComponent,
    TabsComponent, CheckboxComponent, StatusBadgeComponent, DataTableComponent, DafCellDirective,
    PlAsStringsPipe, PlCategoryLinkBoardComponent, PlRevenueMappingTabComponent,
  ],
  host: { class: 'block' },
  templateUrl: './pl-catalogue-admin.component.html',
})
export class PlCatalogueAdminComponent implements OnInit {
  private readonly svc        = inject(PlCatalogueAdminService);
  private readonly clientSvc  = inject(ClientService);
  private readonly lineSvc    = inject(GroupCatalogueLineService);
  private readonly periodSvc  = inject(PlPeriodService);
  private readonly userStore  = inject(UserStore);
  private readonly modals     = inject(ModalService);
  private readonly translate  = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly budgetRowSvc = inject(PlBudgetRowAdminService);

  /** WP1(c) DEC10 — distinct from `FACT_ADMIN_PL_CATALOGUE` (create/save a DRAFT); only a
   *  DIFFERENT user holding this permission can activate it (server enforces `createdBy !=
   *  approvedBy`, see `activateErrorMessage`). */
  readonly canApprove = computed(() => this.userStore.hasPermission('FACT_APPROVE_PL_CATALOGUE'));

  // ── Pays selector (shared by both tabs) ─────────────────────────────────────
  paysList = signal<PaysRefDto[]>([]);
  /** `GLOBAL_DEFAULT` (0) = the `paysId IS NULL` global default row, never a real pays id. */
  paysId = signal<number>(GLOBAL_DEFAULT);

  /** Le pays de l'utilisateur (`/ref/me`) — 0 tant qu'il n'est pas connu. */
  private readonly ownPaysId = signal(0);
  /** L'entité tirée des drapeaux de la barre (une seule — voir injectFlagEntity). */
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);

  /**
   * Deux choix seulement : le « Défaut global » (`paysId IS NULL`, la règle commune) ou
   * l'entité des drapeaux. Plus de liste des 194 pays : c'est la barre qui choisit l'entité.
   */
  readonly paysOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    const entity = this.paysList().find(p => p.id === this.flagEntity());
    return [
      { value: String(GLOBAL_DEFAULT), label: this.translate.instant('REPORTING.PL_CATALOGUE.GLOBAL_DEFAULT') },
      ...(entity ? [{ value: String(entity.id), label: `${entity.frenchLabel} (${entity.isoCode})` }] : []),
    ];
  });

  /** Drapeaux changés pendant qu'une ENTITÉ est affichée : on passe à la nouvelle. */
  private readonly followFlags = effect(() => {
    const id = this.flagEntity();
    untracked(() => {
      if (this.firstLoad() || id <= 0) return;
      const current = this.paysId();
      if (current !== GLOBAL_DEFAULT && current !== id) this.onPaysSelected([String(id)]);
    });
  });

  private get effectivePaysId(): number | null {
    return this.paysId() === GLOBAL_DEFAULT ? null : this.paysId();
  }

  get revenuePaysId(): number | null { return this.effectivePaysId; }

  onPaysSelected(values: string[]): void {
    const id = Number(values[0]);
    if (!Number.isFinite(id) || id === this.paysId()) return;
    this.paysId.set(id);
    this.loadStatusConfig();
    this.loadRealCostCategories();
    this.loadMapping();
    this.loadClosedPeriods();
  }

  // ── Tabs ─────────────────────────────────────────────────────────────────────
  activeTab = signal<CatalogueTab>('status');

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const tabs: TabItem[] = [
      { id: 'status',  label: this.translate.instant('REPORTING.PL_CATALOGUE.TAB_STATUS') },
      { id: 'mapping', label: this.translate.instant('REPORTING.PL_CATALOGUE.TAB_MAPPING') },
      { id: 'revenue', label: this.translate.instant('REPORTING.PL_CATALOGUE.TAB_REVENUE') },
    ];
    return tabs;
  });

  onTabChange(id: string): void {
    this.activeTab.set(id as CatalogueTab);
  }

  /** Catalogue P&L › onglet actif. Le titre (sans lien → bouton de la lib) ramène au premier. */
  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    const tab = this.tabs().find(t => t.id === this.activeTab());
    return [
      { label: this.translate.instant('REPORTING.PL_CATALOGUE.TITLE') },
      ...(tab ? [{ label: tab.label }] : []),
    ];
  });

  onCrumb(crumb: BreadcrumbItem): void {
    if (!crumb.link) this.onTabChange('status');
  }

  firstLoad = signal(true);

  ngOnInit(): void {
    forkJoin({
      myPays:  this.clientSvc.getMyPays(),
      allPays: this.clientSvc.getPays(),
      lines:   this.lineSvc.list(),
      costLines: this.svc.listCostLines(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ myPays, allPays, lines, costLines }) => {
        this.paysList.set(allPays);
        this.ownPaysId.set(myPays ?? 0);
        this.lines.set(lines);
        this.costLines.set(costLines);
        this.loadStatusConfig();
        this.loadRealCostCategories();
        this.loadMapping();
        this.loadClosedPeriods();
        this.firstLoad.set(false);
      },
      error: () => {
        this.statusError.set(this.translate.instant('REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.mappingError.set(this.translate.instant('REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.firstLoad.set(false);
      },
    });
  }

  // ════════════════════════════════════════════════════════════════════════════
  // Status config
  // ════════════════════════════════════════════════════════════════════════════

  sourceType = signal<PlCatalogueSourceType>('COST_BOOKED');

  readonly sourceTypeOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return PL_CATALOGUE_SOURCE_TYPES.map(t => ({
      value: t, label: this.translate.instant('REPORTING.PL_CATALOGUE.SOURCE_TYPE.' + t),
    }));
  });

  onSourceTypeSelected(values: string[]): void {
    const t = values[0] as PlCatalogueSourceType;
    if (!t || t === this.sourceType()) return;
    this.sourceType.set(t);
    this.loadStatusConfig();
  }

  statusConfig  = signal<PlCatalogueStatusConfigDto | null>(null);
  statusLoading = signal(false);
  statusError   = signal<string | null>(null);
  statusSaving  = signal(false);
  statusActivating = signal(false);
  statusSuccess = signal<string | null>(null);

  /** The statuses currently checked in the editor — seeded from `statusConfig()` on every load,
   *  edited locally until "Enregistrer" commits it. A plain `Set`, not a signal-of-array, so
   *  `toggleStatus` doesn't need to rebuild the whole array on every click. */
  private editedSelected = new Set<string>();
  /** Bumped on every edit so `computed()`s reading `editedSelected` (a plain mutable Set) know
   *  to re-run — signals don't track mutations inside a non-signal object. */
  private editedTick = signal(0);

  /**
   * Today's exact hard-coded defaults (`PlCatalogueConfigService.DEFAULTS`), mirrored here only
   * to drive the "today's behaviour" badge — informational only, never sent to the server. Keep
   * in sync with the backend constant if it changes; this duplication is a known, accepted
   * trade-off (the backend doesn't expose a `GET .../defaults` endpoint to read it from).
   */
  private static readonly DEFAULT_STATUSES: Record<PlCatalogueSourceType, readonly string[]> = {
    COST_BOOKED:      ['POSTED', 'PARTIALLY_PAID'],
    CUSTOMER_BILLED:  ['EMITTED', 'SENT', 'PARTIALLY_PAID', 'PAID'],
    CUSTOMER_OPEN:    ['EMITTED', 'SENT', 'PARTIALLY_PAID'],
    COST_PAYABLE:     [],
    WIP_DECLARATION:  [],
  };

  isDefaultStatus(status: string): boolean {
    return PlCatalogueAdminComponent.DEFAULT_STATUSES[this.sourceType()].includes(status);
  }

  /**
   * Reads a backend error for display. Fixes a real pre-existing bug found while building this:
   * every call site here read `err.error?.message`, but `GlobalExceptionHandler` returns Spring's
   * `ProblemDetail` (field `detail`, plus an optional `rule` code) — `.message` is never present
   * on that body, so no backend error text has ever actually reached this screen; every failure
   * silently fell back to the generic translated message. `RG_PL_CATALOGUE_SELF_APPROVAL` (WP1(c)
   * DEC10's two-person-activation rule) gets its own friendly, translated wording instead of the
   * raw backend sentence, since it's the one error a user here is actually expected to hit.
   */
  private backendErrorMessage(err: unknown, fallbackKey: string): string {
    const body = (err as { error?: { detail?: string; rule?: string } } | undefined)?.error;
    if (body?.rule === 'RG_PL_CATALOGUE_SELF_APPROVAL') {
      return this.translate.instant('REPORTING.PL_CATALOGUE.SELF_APPROVAL_ERROR');
    }
    return body?.detail ?? this.translate.instant(fallbackKey);
  }

  /** WIP_DECLARATION has no server-side never-selectable set (D4: all statuses stay choosable),
   *  but selecting the "not yet validated" statuses deserves a visible warning, not a block. */
  private static readonly WIP_WARN_STATUSES = new Set(['EN_ATTENTE', 'PENDING']);

  readonly wipWarningStatuses = computed(() => {
    this.editedTick();
    if (this.sourceType() !== 'WIP_DECLARATION') return [];
    return [...this.editedSelected].filter(s => PlCatalogueAdminComponent.WIP_WARN_STATUSES.has(s));
  });

  readonly statusEntries = computed(() => {
    this.editedTick();
    const cfg = this.statusConfig();
    if (!cfg) return [];
    return cfg.entries.map(e => ({ ...e, selected: this.editedSelected.has(e.status) }));
  });

  isStatusChecked(status: string): boolean {
    this.editedTick();
    return this.editedSelected.has(status);
  }

  toggleStatus(status: string, checked: boolean): void {
    if (checked) this.editedSelected.add(status); else this.editedSelected.delete(status);
    this.editedTick.update(v => v + 1);
  }

  loadStatusConfig(): void {
    this.statusLoading.set(true);
    this.statusError.set(null);
    this.statusSuccess.set(null);
    this.svc.getStatusConfig(this.effectivePaysId, this.sourceType())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: cfg => {
          this.statusConfig.set(cfg);
          this.editedSelected = new Set(cfg.entries.filter(e => e.selected).map(e => e.status));
          this.editedTick.update(v => v + 1);
          this.statusLoading.set(false);
        },
        error: err => {
          this.statusError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
          this.statusLoading.set(false);
        },
      });
  }

  saveStatusDraft(): void {
    this.statusSaving.set(true);
    this.statusError.set(null);
    this.statusSuccess.set(null);
    this.svc.saveStatusConfig({
      paysId: this.effectivePaysId,
      sourceType: this.sourceType(),
      selectedStatuses: [...this.editedSelected],
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: cfg => {
        this.statusConfig.set(cfg);
        this.statusSaving.set(false);
        this.statusSuccess.set(this.translate.instant('REPORTING.PL_CATALOGUE.SAVE_SUCCESS'));
      },
      error: err => {
        this.statusError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.SAVE_ERROR'));
        this.statusSaving.set(false);
      },
    });
  }

  readonly canActivateStatus = computed(() => this.statusConfig()?.configStatus === 'DRAFT');

  activateStatus(): void {
    const cfg = this.statusConfig();
    if (!cfg?.version) return;
    this.statusActivating.set(true);
    this.statusError.set(null);
    this.svc.activateStatusConfig(this.effectivePaysId, this.sourceType(), cfg.version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.statusConfig.set(updated);
          this.editedSelected = new Set(updated.entries.filter(e => e.selected).map(e => e.status));
          this.editedTick.update(v => v + 1);
          this.statusActivating.set(false);
          this.statusSuccess.set(this.translate.instant('REPORTING.PL_CATALOGUE.ACTIVATE_SUCCESS'));
        },
        error: err => {
          this.statusError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.ACTIVATE_ERROR'));
          this.statusActivating.set(false);
        },
      });
  }

  badgeVariant(status: string): 'success' | 'neutral' | 'warning' {
    if (status === 'ACTIVE') return 'success';
    if (status === 'DRAFT') return 'warning';
    return 'neutral';
  }

  // ── WP1(c): status-config version history ───────────────────────────────────

  private readonly statusHistoryTpl = viewChild.required<TemplateRef<unknown>>('statusHistoryTpl');
  statusHistory = signal<PlCatalogueStatusConfigVersionDto[]>([]);
  statusHistoryLoading = signal(false);
  statusHistoryError = signal<string | null>(null);

  openStatusHistory(): void {
    this.statusHistoryLoading.set(true);
    this.statusHistoryError.set(null);
    this.svc.getStatusConfigHistory(this.effectivePaysId, this.sourceType())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: versions => {
          this.statusHistory.set(versions);
          this.statusHistoryLoading.set(false);
        },
        error: err => {
          this.statusHistoryError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
          this.statusHistoryLoading.set(false);
        },
      });
    this.modals.open({
      title: this.translate.instant('REPORTING.PL_CATALOGUE.HISTORY.TITLE'),
      size: 'lg',
      body: this.statusHistoryTpl(),
      buttons: [{ label: this.translate.instant('REPORTING.DETAIL.CLOSE'), variant: 'secondary', action: r => r.close() }],
    });
  }

  // ── WP1(c): status-config preview (DRAFT vs. ACTIVE, one closed period, nothing persisted) ──

  private readonly previewTpl = viewChild.required<TemplateRef<unknown>>('previewTpl');
  closedPeriods = signal<PlPeriodDto[]>([]);
  previewPeriodId = signal<number | null>(null);
  previewResult = signal<PlCataloguePreviewResultDto | null>(null);
  previewLoading = signal(false);
  previewError = signal<string | null>(null);

  readonly previewPeriodOptions = computed<SelectOption[]>(() =>
    this.closedPeriods()
      .filter(p => p.status !== 'OPEN')
      .map(p => ({ value: String(p.id), label: `${p.periodYear}-${String(p.periodMonth).padStart(2, '0')} (${p.status})` })));

  private loadClosedPeriods(): void {
    this.closedPeriods.set([]);
    if (this.effectivePaysId == null) return; // no periods for the "Global Default" pseudo-pays
    this.periodSvc.getPeriods(this.effectivePaysId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: periods => this.closedPeriods.set(periods),
      error: () => this.closedPeriods.set([]),
    });
  }

  onPreviewPeriodSelected(values: string[]): void {
    const id = Number(values[0]);
    this.previewPeriodId.set(Number.isFinite(id) ? id : null);
  }

  openPreview(): void {
    this.previewResult.set(null);
    this.previewError.set(null);
    this.modals.open({
      title: this.translate.instant('REPORTING.PL_CATALOGUE.PREVIEW.TITLE'),
      size: 'md',
      body: this.previewTpl(),
      buttons: [{ label: this.translate.instant('REPORTING.DETAIL.CLOSE'), variant: 'secondary', action: r => r.close() }],
    });
  }

  runPreview(): void {
    const cfg = this.statusConfig();
    const periodId = this.previewPeriodId();
    if (!cfg?.version || periodId == null) return;
    this.previewLoading.set(true);
    this.previewError.set(null);
    this.svc.previewStatusConfig(periodId, this.sourceType(), cfg.version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: result => {
          this.previewResult.set(result);
          this.previewLoading.set(false);
        },
        error: err => {
          this.previewError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
          this.previewLoading.set(false);
        },
      });
  }

  // ════════════════════════════════════════════════════════════════════════════
  // Category → line mapping
  // ════════════════════════════════════════════════════════════════════════════

  /** TARGET side only (DEC-CATMAP-1) — the fixed `group_catalogue_lines` registry, unchanged. */
  lines = signal<GroupCatalogueLineDto[]>([]);

  /** SOURCE side (DEC-CATMAP-1) — the real, per-pays `COST_CATEGORY` list; reloaded on every
   *  pays change, unlike `lines` above which is global and fetched once. */
  realCategories = signal<PlCostCategoryDto[]>([]);
  realCategoriesLoading = signal(false);

  private loadRealCostCategories(): void {
    this.realCategoriesLoading.set(true);
    this.svc.listRealCostCategories(this.effectivePaysId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: categories => {
          this.realCategories.set(categories);
          this.realCategoriesLoading.set(false);
        },
        error: () => {
          this.realCategories.set([]);
          this.realCategoriesLoading.set(false);
        },
      });
  }

  /** RIGHT-hand column of the category → cost line board: the P&L cost lines (Template rows 20,
   *  26, 27, 31, 32, 35, 36, 44 + "Hors P&L"), global, fetched once. */
  costLines = signal<PlCostLineDto[]>([]);

  mapping        = signal<PlCategoryLineMappingDto | null>(null);
  mappingLoading = signal(false);
  mappingError   = signal<string | null>(null);
  mappingSaving  = signal(false);
  mappingActivating = signal(false);
  mappingSuccess = signal<string | null>(null);

  /** categoryCode → linked cost line id, seeded from `mapping()` on every load (each entry's
   *  `costLineCode`, so a legacy target such as HR_OVERHEAD shows on "Other Costs"), edited
   *  locally until "Enregistrer". One key per category: a category can only have one link. */
  readonly links = signal<Record<string, number>>({});
  /** categoryCode → HT/TTC of the draft (2026-12-29: each cost category has its own basis),
   *  seeded from `mapping()` on every load; a category without one counts HT. */
  readonly bases = signal<Record<string, PlAmountBasis>>({});

  private basesFrom(dto: PlCategoryLineMappingDto): Record<string, PlAmountBasis> {
    const out: Record<string, PlAmountBasis> = {};
    for (const e of dto.entries) out[e.categoryCode] = e.amountBasis === 'TTC' ? 'TTC' : 'HT';
    return out;
  }

  /** HT unless the category is TTC. */
  basisOf(code: string): PlAmountBasis {
    return this.bases()[code] === 'TTC' ? 'TTC' : 'HT';
  }

  /** « 3 catégories en TTC sur 12 », next to the bulk select. */
  readonly ttcCount = computed(() => this.realCategories().filter(c => this.bases()[c.code] === 'TTC').length);

  /** Options of the « Tout passer en… » select (a one-shot action, nothing stays selected). */
  readonly bulkBasisOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'HT',  label: this.translate.instant('REPORTING.PL_CATALOGUE.AMOUNT_BASIS_ALL_HT') },
      { value: 'TTC', label: this.translate.instant('REPORTING.PL_CATALOGUE.AMOUNT_BASIS_ALL_TTC') },
    ];
  });

  private linksFrom(dto: PlCategoryLineMappingDto): Record<string, number> {
    const idByCode = new Map(this.costLines().map(l => [l.code, l.id]));
    const links: Record<string, number> = {};
    for (const e of dto.entries) {
      const id = e.costLineCode ? idByCode.get(e.costLineCode) : undefined;
      if (id) links[e.categoryCode] = id;
    }
    return links;
  }

  loadMapping(): void {
    this.mappingLoading.set(true);
    this.mappingError.set(null);
    this.mappingSuccess.set(null);
    this.svc.getCategoryMapping(this.effectivePaysId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: dto => {
          this.mapping.set(dto);
          this.links.set(this.linksFrom(dto));
          this.bases.set(this.basesFrom(dto));
          this.mappingLoading.set(false);
        },
        error: err => {
          this.mappingError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
          this.mappingLoading.set(false);
        },
      });
  }

  /** One category's switch on the board. */
  onCategoryBasisChange(change: CategoryBasisChange): void {
    this.mappingSuccess.set(null);
    this.bases.update(current => ({ ...current, [change.categoryCode]: change.basis }));
  }

  /** The bulk select is an action, not a value: back to its placeholder once applied. */
  readonly bulkBasisSelection = signal<string[]>([]);

  /** « Tout passer en HT / TTC »: every category of the board at once. */
  onBulkBasis(values: string[]): void {
    const basis: PlAmountBasis | null = values[0] === 'TTC' ? 'TTC' : values[0] === 'HT' ? 'HT' : null;
    if (!basis) return;
    this.mappingSuccess.set(null);
    const next: Record<string, PlAmountBasis> = {};
    for (const c of this.realCategories()) next[c.code] = basis;
    this.bases.set(next);
    this.bulkBasisSelection.set(values);
    setTimeout(() => this.bulkBasisSelection.set([]));
  }

  onLinkChange(change: CategoryLinkChange): void {
    this.mappingSuccess.set(null);
    this.links.update(current => {
      const next = { ...current };
      if (change.lineId == null) delete next[change.categoryCode];
      else next[change.categoryCode] = change.lineId;
      return next;
    });
  }

  categoryLabel(code: string): string {
    const c = this.realCategories().find(c => c.code === code);
    return c ? `${c.labelFr} (${c.code})` : code;
  }

  /** Every category linked to exactly one cost line — mirrors the backend's `coverageCheck`,
   *  so "Enregistrer" is disabled with an immediate reason; the server re-validates anyway. */
  readonly mappingCoverage = computed(() => {
    const links = this.links();
    const unmapped = this.realCategories().filter(c => !links[c.code]).map(c => c.code);
    return {
      ok: unmapped.length === 0,
      unmappedCategoryCodes: unmapped,
      linked: this.realCategories().length - unmapped.length,
      total: this.realCategories().length,
    };
  });

  /** True once the links differ from what was loaded — the save button only matters then. */
  readonly mappingDirty = computed(() => {
    const dto = this.mapping();
    if (!dto) return false;
    const loaded = this.linksFrom(dto);
    const links = this.links();
    const keys = new Set([...Object.keys(loaded), ...Object.keys(links)]);
    const loadedBases = this.basesFrom(dto);
    const basisChanged = this.realCategories()
      .some(c => (loadedBases[c.code] ?? 'HT') !== this.basisOf(c.code));
    return basisChanged || [...keys].some(k => loaded[k] !== links[k]);
  });

  saveMappingDraft(): void {
    if (!this.mappingCoverage().ok) {
      this.mappingError.set(this.translate.instant('REPORTING.PL_CATALOGUE.MAPPING.COVERAGE_BLOCKED', {
        codes: this.mappingCoverage().unmappedCategoryCodes.join(', '),
      }));
      return;
    }
    this.mappingSaving.set(true);
    this.mappingError.set(null);
    this.mappingSuccess.set(null);
    // Only real categories of this pays are sent; the server derives each role from the line
    // (Hors P&L = EXCLUDED), so the role sent here is a placeholder.
    const links = this.links();
    const entries = this.realCategories().map(c => ({
      categoryCode: c.code, catalogueLineId: links[c.code], mappingRole: 'COST' as PlCategoryMappingRole,
      amountBasis: this.basisOf(c.code),
    }));
    this.svc.saveCategoryMapping({ paysId: this.effectivePaysId, entries })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.mappingSaving.set(false);
          this.mappingSuccess.set(this.translate.instant('REPORTING.PL_CATALOGUE.SAVE_SUCCESS'));
          this.loadMapping();
        },
        error: err => {
          this.mappingError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.SAVE_ERROR'));
          this.mappingSaving.set(false);
        },
      });
  }

  /** Back to what was loaded (the current draft or active version). */
  resetLinks(): void {
    const dto = this.mapping();
    if (dto) { this.links.set(this.linksFrom(dto)); this.bases.set(this.basesFrom(dto)); }
    this.mappingError.set(null);
  }

  readonly canActivateMapping = computed(() => this.mapping()?.configStatus === 'DRAFT');

  activateMapping(): void {
    const m = this.mapping();
    if (!m?.version) return;
    this.mappingActivating.set(true);
    this.mappingError.set(null);
    this.svc.activateCategoryMapping(this.effectivePaysId, m.version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updated => {
          this.mapping.set(updated);
          this.links.set(this.linksFrom(updated));
          this.bases.set(this.basesFrom(updated));
          this.mappingActivating.set(false);
          this.mappingSuccess.set(this.translate.instant('REPORTING.PL_CATALOGUE.ACTIVATE_SUCCESS'));
        },
        error: err => {
          this.mappingError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.ACTIVATE_ERROR'));
          this.mappingActivating.set(false);
        },
      });
  }

  // ── WP1(c): category-mapping version history (same pattern as status-config's own above) ───

  private readonly mappingHistoryTpl = viewChild.required<TemplateRef<unknown>>('mappingHistoryTpl');
  mappingHistory = signal<PlCategoryLineMappingVersionDto[]>([]);
  mappingHistoryLoading = signal(false);
  mappingHistoryError = signal<string | null>(null);

  openMappingHistory(): void {
    this.mappingHistoryLoading.set(true);
    this.mappingHistoryError.set(null);
    this.svc.getCategoryMappingHistory(this.effectivePaysId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: versions => {
          this.mappingHistory.set(versions);
          this.mappingHistoryLoading.set(false);
        },
        error: err => {
          this.mappingHistoryError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
          this.mappingHistoryLoading.set(false);
        },
      });
    this.modals.open({
      title: this.translate.instant('REPORTING.PL_CATALOGUE.HISTORY.TITLE'),
      size: 'lg',
      body: this.mappingHistoryTpl(),
      buttons: [{ label: this.translate.instant('REPORTING.DETAIL.CLOSE'), variant: 'secondary', action: r => r.close() }],
    });
  }

  // ════════════════════════════════════════════════════════════════════════════
  // Budget-row mapping (Sheet selector, sibling to the Template category mapping above)
  // ════════════════════════════════════════════════════════════════════════════

  mappingSheet = signal<MappingSheet>('template');

  readonly mappingSheetOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'template', label: this.translate.instant('REPORTING.PL_CATALOGUE.MAPPING.SHEET_TEMPLATE') },
      { value: 'budget', label: this.translate.instant('REPORTING.PL_CATALOGUE.MAPPING.SHEET_BUDGET') },
    ];
  });

  private budgetRowsLoaded = false;

  onMappingSheetSelected(values: string[]): void {
    const sheet = values[0] as MappingSheet;
    if (!sheet || sheet === this.mappingSheet()) return;
    this.mappingSheet.set(sheet);
    if (sheet === 'budget' && !this.budgetRowsLoaded) {
      this.budgetRowsLoaded = true;
      this.loadBudgetRows();
      this.loadBudgetRowMapping();
    }
  }

  budgetRows = signal<PlBudgetRowDto[]>([]);
  budgetRowsLoading = signal(false);

  budgetRowMapping = signal<PlBudgetRowMappingDto | null>(null);
  budgetRowMappingLoading = signal(false);
  budgetRowMappingError = signal<string | null>(null);
  budgetRowMappingSaving = signal(false);
  budgetRowMappingActivating = signal(false);
  budgetRowMappingSuccess = signal<string | null>(null);

  /** Keyed by `catalogueLineId` (the SOURCE, a `group_catalogue_lines` id) -- mirrors
   *  `editedMapping`'s shape one level up: which Budget row it feeds and with which transform. */
  private editedBudgetRowByLineId = new Map<number, { budgetRowId: number; transform: PlBudgetRowTransform | null }>();
  private budgetMappingTick = signal(0);

  readonly transformOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    const transforms: PlBudgetRowTransform[] = ['DIRECT', 'NEGATE', 'POSITIVE_PART', 'NEGATIVE_PART'];
    return transforms.map(t => ({ value: t, label: this.translate.instant('REPORTING.PL_CATALOGUE.MAPPING.TRANSFORM.' + t) }));
  });

  private loadBudgetRows(): void {
    this.budgetRowsLoading.set(true);
    this.budgetRowSvc.listBudgetRows().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: rows => {
        this.budgetRows.set(rows);
        this.budgetRowsLoading.set(false);
      },
      error: () => {
        this.budgetRows.set([]);
        this.budgetRowsLoading.set(false);
      },
    });
  }

  loadBudgetRowMapping(): void {
    this.budgetRowMappingLoading.set(true);
    this.budgetRowMappingError.set(null);
    this.budgetRowMappingSuccess.set(null);
    this.budgetRowSvc.getBudgetRowMapping().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: dto => {
        this.budgetRowMapping.set(dto);
        this.editedBudgetRowByLineId = new Map(
          dto.entries.map(e => [e.catalogueLineId, { budgetRowId: e.budgetRowId, transform: e.transform }]));
        this.budgetMappingTick.update(v => v + 1);
        this.budgetRowMappingLoading.set(false);
      },
      error: err => {
        this.budgetRowMappingError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.budgetRowMappingLoading.set(false);
      },
    });
  }

  /** One row per `pl_budget_row` TARGET, each with the `group_catalogue_lines` SOURCE ids
   *  currently assigned to it -- the exact same grouping shape as `mappingRows()` above, just
   *  keyed by `catalogueLineId` (number) instead of `categoryCode` (string). */
  readonly budgetMappingRows = computed<TableRow[]>(() => {
    this.budgetMappingTick();
    const byRow = new Map<number, number[]>();
    for (const [lineId, edit] of this.editedBudgetRowByLineId) {
      const ids = byRow.get(edit.budgetRowId) ?? [];
      ids.push(lineId);
      byRow.set(edit.budgetRowId, ids);
    }
    return this.budgetRows().map(row => ({
      id: String(row.id),
      budgetRowId: row.id,
      rowLabel: `${row.labelFr} (${row.code}) · row ${row.excelRow}`,
      catalogueLineIds: byRow.get(row.id) ?? [],
    }));
  });

  readonly budgetSourceOptions = computed<SelectOption[]>(() =>
    this.lines().map(l => ({
      value: String(l.id),
      label: l.excelRow ? `${l.labelFr} (${l.code}) · Template row ${l.excelRow}` : `${l.labelFr} (${l.code})`,
    })));

  budgetSourceLabel(lineId: number): string {
    const line = this.lines().find(l => l.id === lineId);
    return line ? `${line.labelFr} (${line.code})` : String(lineId);
  }

  budgetTransformFor(lineId: number): PlBudgetRowTransform | null {
    return this.editedBudgetRowByLineId.get(lineId)?.transform ?? null;
  }

  onCatalogueLinesForBudgetRowChange(budgetRowId: number, lineIdStrings: string[]): void {
    const selected = new Set(lineIdStrings.map(Number));
    for (const [lineId, edit] of this.editedBudgetRowByLineId) {
      if (edit.budgetRowId === budgetRowId && !selected.has(lineId)) {
        this.editedBudgetRowByLineId.delete(lineId);
      }
    }
    for (const lineId of selected) {
      const current = this.editedBudgetRowByLineId.get(lineId);
      if (current?.budgetRowId !== budgetRowId) {
        this.editedBudgetRowByLineId.set(lineId, { budgetRowId, transform: current?.transform ?? null });
      }
    }
    this.budgetMappingTick.update(v => v + 1);
  }

  onBudgetRowTransformChange(lineId: number, values: string[]): void {
    const transform = (values[0] || null) as PlBudgetRowTransform | null;
    const current = this.editedBudgetRowByLineId.get(lineId);
    if (!current) return;
    this.editedBudgetRowByLineId.set(lineId, { ...current, transform });
    this.budgetMappingTick.update(v => v + 1);
  }

  /** Mirrors `mappingCoverage()` one level up: every ACTIVE `pl_budget_row` must have at least
   *  one source assigned, computed client-side for immediate UX feedback. */
  readonly budgetMappingCoverage = computed(() => {
    this.budgetMappingTick();
    const coveredRowIds = new Set<number>();
    const incompleteRowIds = new Set<number>();
    for (const edit of this.editedBudgetRowByLineId.values()) {
      coveredRowIds.add(edit.budgetRowId);
      if (edit.transform == null) incompleteRowIds.add(edit.budgetRowId);
    }
    const unmapped = this.budgetRows()
        .filter(r => !coveredRowIds.has(r.id) || incompleteRowIds.has(r.id))
        .map(r => r.code);
    return { ok: unmapped.length === 0, unmappedBudgetRowCodes: unmapped };
  });

  saveBudgetRowMappingDraft(): void {
    if (!this.budgetMappingCoverage().ok) {
      this.budgetRowMappingError.set(this.translate.instant('REPORTING.PL_CATALOGUE.MAPPING.BUDGET_COVERAGE_BLOCKED', {
        codes: this.budgetMappingCoverage().unmappedBudgetRowCodes.join(', '),
      }));
      return;
    }
    this.budgetRowMappingSaving.set(true);
    this.budgetRowMappingError.set(null);
    this.budgetRowMappingSuccess.set(null);
    const entries = [...this.editedBudgetRowByLineId.entries()]
        .filter(([, e]) => e.transform != null)
        .map(([catalogueLineId, e]) => ({ budgetRowId: e.budgetRowId, catalogueLineId, transform: e.transform! }));
    this.budgetRowSvc.saveBudgetRowMapping({ entries }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.budgetRowMappingSaving.set(false);
        this.budgetRowMappingSuccess.set(this.translate.instant('REPORTING.PL_CATALOGUE.SAVE_SUCCESS'));
        this.loadBudgetRowMapping();
      },
      error: err => {
        this.budgetRowMappingError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.SAVE_ERROR'));
        this.budgetRowMappingSaving.set(false);
      },
    });
  }

  readonly canActivateBudgetRowMapping = computed(() => this.budgetRowMapping()?.configStatus === 'DRAFT');

  activateBudgetRowMapping(): void {
    const m = this.budgetRowMapping();
    if (!m?.version) return;
    this.budgetRowMappingActivating.set(true);
    this.budgetRowMappingError.set(null);
    this.budgetRowSvc.activateBudgetRowMapping(m.version).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: updated => {
        this.budgetRowMapping.set(updated);
        this.editedBudgetRowByLineId = new Map(
          updated.entries.map(e => [e.catalogueLineId, { budgetRowId: e.budgetRowId, transform: e.transform }]));
        this.budgetMappingTick.update(v => v + 1);
        this.budgetRowMappingActivating.set(false);
        this.budgetRowMappingSuccess.set(this.translate.instant('REPORTING.PL_CATALOGUE.ACTIVATE_SUCCESS'));
      },
      error: err => {
        this.budgetRowMappingError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.ACTIVATE_ERROR'));
        this.budgetRowMappingActivating.set(false);
      },
    });
  }

  readonly budgetMappingColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'rowLabel',   label: t('REPORTING.PL_CATALOGUE.MAPPING.COL_LINE') },
      { key: 'sources',    label: t('REPORTING.PL_CATALOGUE.MAPPING.COL_BUDGET_SOURCES'), type: 'custom' },
      { key: 'transforms', label: t('REPORTING.PL_CATALOGUE.MAPPING.COL_TRANSFORM'), type: 'custom' },
    ];
  });

  readonly budgetMappingTableConfig = computed<TableConfig>(() => ({
    showHeader: true,
    hoverable: true,
    loading: this.budgetRowMappingLoading() || this.budgetRowsLoading(),
    emptyMessage: this.translate.instant('REPORTING.PL_CATALOGUE.MAPPING.EMPTY'),
  }));
}
