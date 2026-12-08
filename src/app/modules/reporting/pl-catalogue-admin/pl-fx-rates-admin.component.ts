import { Component, DestroyRef, OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, MetricCardComponent, PaginationComponent,
  PaginationConfig, SectionCardComponent, StatusBadgeComponent, TabItem, TableColumn, TableConfig, TableRow, TabsComponent,
} from '@khalilrebhiitec/daf360';
import { PlFxRateAdminService } from '../pl-fx-rate-admin.service';
import { PlMonthlyExchangeRateDto } from '../pl-fx-rate.model';
import { PlFxMonthPanelComponent } from './pl-fx-month-panel.component';
import { fxStatusView } from './pl-fx-status';
import { ForexApiPanelComponent, ForexRateTarget } from '../../admin/forex-api/forex-api-panel.component';

/** Paire affichée par défaut dans l'historique ; saisie libre (le serveur valide la paire). */
const DEFAULT_FX_PAIR = 'TND/EUR';
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

type FxSubTab = 'month' | 'history' | 'import' | 'forex-api';

/**
 * Taux de change mensuels (`pl_monthly_exchange_rates`), en trois sous-onglets (daf-tabs « pill »,
 * comme les catégories de « Listes configurables ») :
 * - « Par mois » : les taux d'un mois, ajout / correction dans une fenêtre, confirmation ;
 * - « Historique d'une paire » : tous les mois d'une paire, confirmation en masse ;
 * - « Import » : classeur Forex de la finance ;
 * - « API Forex » : l'unique API de taux (Frankfurter v2 ou Fixer.io), qui remplit les taux mensuels —
 *   tout l'écran est le composant `app-forex-api-panel` (configuration, planification, dernier
 *   passage, mise à jour d'une période, journal) ; un taux écrit cliqué ouvre « Par mois ».
 * Les anciens « Taux de secours » (RATE_EUR_*) sont supprimés depuis le 2026-12-07 : les taux
 * mensuels sont la seule source.
 *
 * Anciennement l'onglet « Taux de change » de Reporting → Catalogue des sources P&L ; déplacé
 * dans Administration → Taux mensuels pour regrouper tous les taux au même endroit. Le P&L lit
 * toujours la même table : rien ne change pour lui.
 *
 * Réservé à `FACT_MANAGE_FX_RATES` : l'onglet parent n'existe pas sans cette permission, et chaque
 * appel est revérifié côté serveur (`PlFxRateAdminController`).
 */
@Component({
  selector: 'app-pl-fx-rates-admin',
  imports: [
    TranslatePipe, ButtonComponent, StatusBadgeComponent, DataTableComponent, DafCellDirective,
    FormFieldComponent, TabsComponent, PlFxMonthPanelComponent, ForexApiPanelComponent,
    SectionCardComponent, MetricCardComponent, PaginationComponent,
  ],
  host: { class: 'flex flex-col gap-4' },
  /* Pas d'effet de survol sur les cartes des onglets Taux de change : la lib fait monter et
     grossir toute .glass-card (daf-section-card, daf-metric-card) au survol, sans option pour
     le couper. Mêmes valeurs qu'au repos (lib styles.css .glass-card) ; s'applique aussi aux
     cartes des sous-composants (Par mois, Import, API Forex). */
  styles: [`
    :host ::ng-deep .glass-card:hover {
      transform: none;
      translate: none;
      scale: none;
      background: rgba(255, 255, 255, 0.8);
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -1px rgba(0, 0, 0, 0.03);
    }
  `],
  template: `
    <div class="self-start bg-white rounded-xl p-2">
      <daf-tabs
        [tabs]="subTabs()"
        [active]="subTab()"
        (activeChange)="onSubTabChange($event)"
        variant="pill"
        idPrefix="admin-pl-fx"
        [tabsLabel]="'REPORTING.PL_CATALOGUE.FX.TABS.LABEL' | translate" />
    </div>

    @switch (subTab()) {
      @case ('forex-api') {
        <app-forex-api-panel [canManagePeriod]="true" (openRate)="openRate($event)" />
      }

      @case ('month') {
        <app-pl-fx-month-panel section="month" [initialMonth]="focusMonth()" [initialSearch]="focusSearch()"
                               (changed)="loadFxRates()" />
      }

      @case ('history') {
        <!-- ── Historique d'une paire : daf-section-card pleine hauteur (paire, compteurs, tableau paginé) ── -->
        <daf-section-card
          [title]="'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.CARD_TITLE' | translate"
          [hint]="'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.CARD_HINT' | translate">
          <div class="flex flex-col mt-4 min-h-[calc(100vh-21rem)]">

            <!-- Bandeau : choix de la paire + actions -->
            <div class="flex items-end justify-between gap-4 flex-wrap px-5 py-4
                        bg-surface-container-low border-y border-outline-variant/30">
              <div class="flex items-end gap-3 flex-wrap">
                <div class="w-10 h-10 rounded-lg flex items-center justify-center bg-tertiary/15 shrink-0">
                  <span class="material-symbols-outlined text-[22px] text-tertiary">history</span>
                </div>
                <daf-form-field
                  [options]="fxPairFieldOptions()"
                  [value]="fxPair()"
                  (valueChange)="onFxPairChange($event)" />
                <daf-button
                  [options]="{ variant: 'secondary', iconStart: 'refresh', label: ('REPORTING.PL_CATALOGUE.FX.RELOAD' | translate), loading: fxLoading() }"
                  (onClick)="loadFxRates()" />
              </div>
              <daf-button
                [options]="{
                  variant: 'teal', size: 'sm', iconStart: 'check_circle',
                  label: ('REPORTING.PL_CATALOGUE.FX.CONFIRM_ALL' | translate: { n: fxConfirmableIds().length }),
                  loading: fxConfirming(), disabled: fxConfirmableIds().length === 0
                }"
                (onClick)="confirmAllFxRates()" />
            </div>

            <div class="flex-1 flex flex-col gap-4 p-5">
              @if (fxError()) {
                <div class="flex items-center gap-2 rounded-xl bg-error-container px-4 py-3 text-body-md text-on-error-container">
                  <span class="material-symbols-outlined text-[18px]">error</span>
                  {{ fxError() }}
                </div>
              }
              @if (fxSuccess()) {
                <div class="flex items-center gap-2 rounded-xl bg-tertiary/10 px-4 py-3 text-body-md text-on-tertiary-container">
                  <span class="material-symbols-outlined text-[18px]">check_circle</span>
                  {{ fxSuccess() }}
                </div>
              }

              <!-- Compteurs de la paire (daf-metric-card) : un clic filtre le tableau par statut -->
              <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
                @for (k of fxKpis(); track k.id) {
                  <button type="button"
                          class="block text-left rounded-xl transition-shadow
                                 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tertiary/40"
                          [class.ring-2]="isKpiActive(k.id)"
                          [class.ring-tertiary]="isKpiActive(k.id)"
                          [attr.aria-pressed]="isKpiActive(k.id)"
                          (click)="toggleKpi(k.id)">
                    <daf-metric-card [label]="k.label | translate" [value]="'' + k.value"
                                     [options]="{ icon: k.icon, iconColor: k.color, valueColor: k.value ? k.color : 'text-on-surface' }" />
                  </button>
                }
              </div>

              <p class="text-label-caps text-outline m-0">
                {{ 'REPORTING.PL_CATALOGUE.FX.HISTORY_SECTION' | translate: { pair: fxPair() } }}
              </p>

              <daf-data-table
                [columns]="fxColumns()"
                [rows]="fxPageRows()"
                [config]="fxTableConfig()">
                <ng-template dafCell="status" let-row>
                  <span [title]="statusHint(row['status'])">
                    <daf-badge [label]="statusLabel(row['status'])"
                               [options]="{ variant: status(row['status']).variant, icon: status(row['status']).icon }" />
                  </span>
                </ng-template>
              </daf-data-table>

              <daf-pagination
                [currentPage]="fxPage()"
                [totalPages]="fxTotalPages()"
                [totalElements]="fxVisibleRows().length"
                [pageSize]="fxPageSize()"
                [pageSizeOptions]="pageSizeOptions"
                [perPageLabel]="'COMMON.PAGINATION.PER_PAGE' | translate"
                [config]="paginationConfig"
                (pageChange)="fxPage.set($event)"
                (pageSizeChange)="fxPageSize.set($event); fxPage.set(0)" />
            </div>
          </div>
        </daf-section-card>
      }

      @case ('import') {
        <app-pl-fx-month-panel section="import" (changed)="loadFxRates()" />
      }
    }
  `,
})
export class PlFxRatesAdminComponent implements OnInit {
  private readonly fxSvc      = inject(PlFxRateAdminService);
  private readonly translate  = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  /** Sous-onglet « API Forex » affiché (Administration → Taux de change). */
  readonly showForexApi = input(true);

  /** Ouverture de « Par mois » sur un taux cliqué dans l'onglet API Forex. */
  readonly focusMonth  = signal<string | null>(null);
  readonly focusSearch = signal('');

  openRate(t: ForexRateTarget): void {
    this.focusMonth.set(t.month);
    this.focusSearch.set(t.pair);
    this.subTab.set('month');
  }

  readonly subTab = signal<FxSubTab>('month');
  readonly subTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'month',   label: t('REPORTING.PL_CATALOGUE.FX.TABS.MONTH'),   icon: 'calendar_month' },
      { id: 'history', label: t('REPORTING.PL_CATALOGUE.FX.TABS.HISTORY'), icon: 'history' },
      { id: 'import',  label: t('REPORTING.PL_CATALOGUE.FX.TABS.IMPORT'),  icon: 'upload_file' },
      ...(this.showForexApi()
        ? [{ id: 'forex-api', label: t('REPORTING.PL_CATALOGUE.FX.TABS.FOREX_API'), icon: 'cloud_sync' }]
        : []),
    ];
  });

  onSubTabChange(id: string): void {
    this.focusMonth.set(null);
    this.focusSearch.set('');
    this.subTab.set(id === 'history' || id === 'import' || id === 'forex-api' ? id : 'month');
    this.fxError.set(null);
    this.fxSuccess.set(null);
  }

  status(s: string) { return fxStatusView(s); }
  statusLabel(s: string): string { return this.translate.instant(fxStatusView(s).labelKey); }
  statusHint(s: string): string { return this.translate.instant(fxStatusView(s).hintKey); }

  fxPair = signal<string>(DEFAULT_FX_PAIR);
  fxRates = signal<PlMonthlyExchangeRateDto[]>([]);
  fxLoading = signal(false);
  fxError = signal<string | null>(null);
  fxSuccess = signal<string | null>(null);

  fxConfirming = signal(false);

  ngOnInit(): void {
    this.loadFxRates();
  }

  readonly fxPairFieldOptions = computed(() => ({
    label: this.translate.instant('REPORTING.PL_CATALOGUE.FX.PAIR'), placeholder: 'TND/EUR', required: true,
  }));

  readonly fxColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'month',       label: t('REPORTING.PL_CATALOGUE.FX.COL_MONTH') },
      { key: 'rateMonthEnd', label: t('REPORTING.PL_CATALOGUE.FX.COL_MONTH_END') },
      { key: 'rateMonthAvg', label: t('REPORTING.PL_CATALOGUE.FX.COL_MONTH_AVG') },
      { key: 'minMax',       label: t('REPORTING.PL_CATALOGUE.FX.COL_MIN_MAX') },
      { key: 'nLines',       label: t('REPORTING.PL_CATALOGUE.FX.COL_N_LINES') },
      { key: 'status',       label: t('REPORTING.PL_CATALOGUE.FX.COL_STATUS'), type: 'custom' },
      { key: 'source',       label: t('REPORTING.PL_CATALOGUE.FX.COL_SOURCE') },
    ];
  });

  readonly fxRows = computed<TableRow[]>(() => this.fxRates().map(r => ({
    id: r.id,
    month: `${r.rateYear}-${String(r.rateMonth).padStart(2, '0')}`,
    rateMonthEnd: r.rateMonthEnd != null ? r.rateMonthEnd.toFixed(4) : '—',
    rateMonthAvg: r.rateMonthAvg != null ? r.rateMonthAvg.toFixed(4) : '—',
    minMax: r.rateMin != null && r.rateMax != null ? `${r.rateMin.toFixed(4)} – ${r.rateMax.toFixed(4)}` : '—',
    nLines: r.nLines ?? '—',
    status: r.status,
    source: r.source,
  })));

  // ── Compteurs + filtre de statut ──
  private readonly kpiStatuses: Record<string, string[]> = {
    all: [], toConfirm: ['SOURCED', 'DERIVED', 'SEED'], confirmed: ['CONFIRMED'], review: ['REVIEW'],
  };
  readonly fxStatusFilter = signal<string[]>([]);
  readonly fxKpis = computed(() => {
    const rates = this.fxRates();
    return [
      { id: 'all',       label: 'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.KPI_ALL',        icon: 'calendar_month', color: 'text-on-surface', value: rates.length },
      { id: 'toConfirm', label: 'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.KPI_TO_CONFIRM',   icon: 'pending',        color: 'text-warning',    value: this.fxConfirmableIds().length },
      { id: 'confirmed', label: 'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.KPI_CONFIRMED',    icon: 'lock',           color: 'text-success',    value: rates.filter(r => r.status === 'CONFIRMED').length },
      { id: 'review',    label: 'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.KPI_REVIEW',     icon: 'error',          color: 'text-danger',     value: rates.filter(r => r.status === 'REVIEW').length },
    ];
  });
  isKpiActive(id: string): boolean {
    const want = this.kpiStatuses[id] ?? [];
    const st = this.fxStatusFilter();
    return st.length === want.length && want.every(x => st.includes(x));
  }
  /** Clic sur un compteur : filtre le tableau sur ces statuts ; un second clic retire le filtre. */
  toggleKpi(id: string): void {
    this.fxStatusFilter.set(this.isKpiActive(id) ? [] : [...(this.kpiStatuses[id] ?? [])]);
  }
  readonly fxVisibleRows = computed<TableRow[]>(() => {
    const st = this.fxStatusFilter();
    return st.length === 0 ? this.fxRows() : this.fxRows().filter(r => st.includes(String(r['status'])));
  });

  // ── Pagination (côté client) ──
  readonly pageSizeOptions = PAGE_SIZE_OPTIONS;
  readonly paginationConfig: PaginationConfig = { showFirstLast: true, showPrevNext: true, maxVisible: 5 };
  readonly fxPage = signal(0);
  readonly fxPageSize = signal(PAGE_SIZE_OPTIONS[1]);
  readonly fxTotalPages = computed(() => Math.max(1, Math.ceil(this.fxVisibleRows().length / this.fxPageSize())));
  readonly fxPageRows = computed<TableRow[]>(() => {
    const page = Math.min(this.fxPage(), this.fxTotalPages() - 1);
    const size = this.fxPageSize();
    return this.fxVisibleRows().slice(page * size, (page + 1) * size);
  });
  /** Retour à la page 1 quand la paire chargée ou le filtre change. */
  private readonly resetFxPage = effect(() => {
    this.fxRates(); this.fxStatusFilter();
    untracked(() => this.fxPage.set(0));
  });

  readonly fxTableConfig = computed<TableConfig>(() => ({
    showHeader: true,
    hoverable: true,
    loading: this.fxLoading(),
    emptyMessage: this.translate.instant('REPORTING.PL_CATALOGUE.FX.EMPTY'),
  }));

  /** Only DERIVED/SEED/SOURCED rows are ever confirmable (CONFIRMED stays confirmed forever;
   *  REVIEW needs a human to resolve the >2% spread first, not a blind bulk-confirm). */
  readonly fxConfirmableIds = computed(() =>
    this.fxRates().filter(r => r.status === 'DERIVED' || r.status === 'SEED' || r.status === 'SOURCED').map(r => r.id));

  onFxPairChange(value: string | number | null): void {
    this.fxPair.set(value != null ? String(value) : '');
  }

  loadFxRates(): void {
    const pair = this.fxPair().trim();
    if (!pair) return;
    this.fxLoading.set(true);
    this.fxError.set(null);
    this.fxSvc.listRates(pair).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: rates => {
        this.fxRates.set(rates);
        this.fxLoading.set(false);
      },
      error: err => {
        this.fxError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.fxLoading.set(false);
      },
    });
  }

  /** DEC19 — bulk "Confirm" for every DERIVED/SEED/SOURCED row currently listed; never
   *  un-confirms, never touches REVIEW rows. */
  confirmAllFxRates(): void {
    const ids = this.fxConfirmableIds();
    if (ids.length === 0) return;
    this.fxConfirming.set(true);
    this.fxError.set(null);
    this.fxSuccess.set(null);
    this.fxSvc.confirm(ids).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.fxConfirming.set(false);
        this.fxSuccess.set(this.translate.instant('REPORTING.PL_CATALOGUE.FX.CONFIRM_SUCCESS', { n: ids.length }));
        this.loadFxRates();
      },
      error: err => {
        this.fxError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.fxConfirming.set(false);
      },
    });
  }

  private backendErrorMessage(err: unknown, fallbackKey: string): string {
    const body = (err as { error?: { detail?: string } } | undefined)?.error;
    return body?.detail ?? this.translate.instant(fallbackKey);
  }
}
