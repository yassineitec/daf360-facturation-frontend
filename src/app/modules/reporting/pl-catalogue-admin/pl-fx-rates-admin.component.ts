import { plErrorMessage } from '../pl-error';
import { Component, DestroyRef, OnInit, TemplateRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { rememberPageState } from '../../../core/page-state';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, MetricCardComponent, SelectComponent, SelectOption, ModalRef, ModalService, PaginationComponent,
  PaginationConfig, SectionCardComponent, StatusBadgeComponent, TabItem, TableColumn, TableConfig, TableRow, TabsComponent,
} from '@khalilrebhiitec/daf360';
import { ToastService } from '../../../core/toast.service';
import { PlFxRateAdminService } from '../pl-fx-rate-admin.service';
import { PlDailyExchangeRateDto, PlMonthlyExchangeRateDto } from '../pl-fx-rate.model';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import { PlFxMonthPanelComponent } from './pl-fx-month-panel.component';
import { fxStatusView } from './pl-fx-status';
import { ForexApiPanelComponent, ForexRateTarget } from '../../admin/forex-api/forex-api-panel.component';

/** Paire affichée par défaut dans l'historique ; saisie libre (le serveur valide la paire). */
const DEFAULT_FX_PAIR = 'TND/EUR';
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

type FxSubTab = 'month' | 'history' | 'import' | 'forex-api';

/** Paire croisée « A/B » (B différent de l'euro) : calculée à partir de A/EUR et B/EUR. */
interface CrossLegs { a: string; b: string; }
interface PairData { rates: PlMonthlyExchangeRateDto[]; days: PlDailyExchangeRateDto[]; }

/** Statut le moins sûr d'abord : celui du taux croisé est le moins sûr de ses deux paires. */
const STATUS_WEAKNESS = ['REVIEW', 'SEED', 'DERIVED', 'SOURCED', 'CONFIRMED'];

function crossLegsOf(pair: string): CrossLegs | null {
  const m = /^([A-Z]{3})\/([A-Z]{3})$/.exec(pair);
  if (!m || m[2] === 'EUR' || m[1] === m[2]) return null;
  return { a: m[1], b: m[2] };
}

/** 4 décimales, 6 sous 1 (taux croisés comme TND/EGP ≈ 0,06). */
function formatRate(v: number): string {
  return v.toFixed(Math.abs(v) < 1 ? 6 : 4);
}

const laterOf = (x?: string | null, y?: string | null) => !x ? (y ?? null) : !y ? x : (x > y ? x : y);

/**
 * Taux de change mensuels (`pl_monthly_exchange_rates`), en trois sous-onglets (daf-tabs « pill »,
 * comme les catégories de « Listes configurables ») :
 * - « Par mois » : les taux d'un mois, ajout / correction dans une fenêtre, confirmation ;
 * - « Import » : classeur Forex de la finance ;
 * - « API Forex » : l'unique API de taux (Frankfurter v2 ou Fixer.io), qui remplit les taux mensuels —
 *   tout l'écran est le composant `app-forex-api-panel` (configuration, planification, dernier
 *   passage, mise à jour d'une période, journal) ; un taux écrit cliqué ouvre « Par mois » ;
 * - « Historique » (après « API Forex ») : une paire jour par jour (cours publiés par l'API Forex,
 *   `pl_daily_exchange_rates`, depuis le 2026-12-09) ; un mois sans cours du jour (classeur, saisie
 *   manuelle, mois antérieur) tient en une ligne « mois entier ». La confirmation reste par mois.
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
    FormFieldComponent, SelectComponent, TabsComponent, PlFxMonthPanelComponent, ForexApiPanelComponent,
    SectionCardComponent, MetricCardComponent, PaginationComponent, NgTemplateOutlet,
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
    <!-- Sous-onglets ; sous « Par mois » et « Historique », ils sont posés à gauche du bandeau de l'onglet. -->
    <ng-template #tabsTpl>
      <div class="flex items-center bg-white rounded-xl p-2">
        <daf-tabs
          [tabs]="subTabs()"
          [active]="subTab()"
          (activeChange)="onSubTabChange($event)"
          variant="pill"
          idPrefix="admin-pl-fx"
          [tabsLabel]="'REPORTING.PL_CATALOGUE.FX.TABS.LABEL' | translate" />
      </div>
    </ng-template>

    @if (subTab() !== 'month' && subTab() !== 'history') {
      <div class="self-start"><ng-container [ngTemplateOutlet]="tabsTpl" /></div>
    }

    @switch (subTab()) {
      @case ('forex-api') {
        <app-forex-api-panel [canManagePeriod]="true" (openRate)="openRate($event)" />
      }

      @case ('month') {
        <app-pl-fx-month-panel section="month" [initialMonth]="focusMonth()" [initialSearch]="focusSearch()"
                               [tabsTpl]="tabsTpl" (changed)="loadFxRates()" />
      }

      @case ('history') {
        <!-- ── Ligne du haut : sous-onglets + choix de la paire et actions (comme « Par mois ») ── -->
        <!-- items-stretch : le bandeau prend la hauteur des daf-tabs (libellés des listes à gauche, pas au-dessus). -->
        <div class="flex items-stretch justify-between gap-4 flex-wrap">
          <ng-container [ngTemplateOutlet]="tabsTpl" />
            <div class="flex items-center justify-between gap-4 flex-wrap flex-1 bg-white rounded-xl px-3 py-1.5">
              <div class="flex items-center gap-3 flex-wrap">
                <div class="w-8 h-8 rounded-lg flex items-center justify-center bg-tertiary/15 shrink-0">
                  <span class="material-symbols-outlined text-[18px] text-tertiary">history</span>
                </div>
                <!-- Devise de référence (ex. EUR), puis devise convertie par rapport à elle : paire « convertie/référence » -->
                <span class="text-label-caps text-outline whitespace-nowrap">{{ 'REPORTING.PL_CATALOGUE.FX.PAIR_BASE' | translate }}</span>
                <div class="w-40">
                  <daf-select
                    [options]="fxBaseOptions()"
                    [config]="fxBaseSelectConfig()"
                    [selected]="[fxBase()]"
                    (selectedChange)="onFxBaseChange($event[0])" />
                </div>
                <span class="text-label-caps text-outline whitespace-nowrap">{{ 'REPORTING.PL_CATALOGUE.FX.PAIR_QUOTE' | translate }}</span>
                <div class="w-40">
                  <daf-select
                    [options]="fxQuoteOptions()"
                    [config]="fxQuoteSelectConfig()"
                    [selected]="[fxQuote()]"
                    (selectedChange)="onFxQuoteChange($event[0])" />
                </div>
                <daf-button
                  [options]="{ variant: 'secondary', size: 'sm', iconStart: 'refresh', title: ('REPORTING.PL_CATALOGUE.FX.RELOAD' | translate), loading: fxLoading() }"
                  (onClick)="loadFxRates()" />
              </div>
              @if (!fxCross()) {
              <daf-button
                [options]="{
                  variant: 'teal', size: 'sm', iconStart: 'check_circle',
                  label: ('REPORTING.PL_CATALOGUE.FX.CONFIRM_ALL' | translate: { n: fxConfirmableIds().length }),
                  loading: fxConfirming(), disabled: fxConfirmableIds().length === 0
                }"
                (onClick)="confirmAllFxRates()" />
              }
            </div>
        </div>

        <!-- ── Historique d'une paire : daf-section-card pleine hauteur (compteurs, tableau paginé) ── -->
        <daf-section-card
          [title]="'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.CARD_TITLE' | translate">
          <div class="flex flex-col mt-4 min-h-[calc(100vh-21rem)] border-t border-outline-variant/30">

            <div class="flex-1 flex flex-col gap-4 p-5">
              @if (fxCross(); as c) {
                <div class="flex items-start gap-2 rounded-xl bg-primary/5 px-4 py-3 text-body-md text-on-surface">
                  <span class="material-symbols-outlined text-[18px] text-primary">calculate</span>
                  <span>{{ 'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.CROSS_INFO' | translate: crossParams(c) }}</span>
                </div>
              }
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
                <ng-template dafCell="date" let-row>
                  <span [class.font-semibold]="row['wholeMonth']">{{ row['date'] }}</span>
                  @if (row['wholeMonth']) {
                    <span class="ml-2 text-body-sm text-outline">{{ 'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.WHOLE_MONTH' | translate }}</span>
                  }
                </ng-template>
                <ng-template dafCell="variation" let-row>
                  <span [class.text-success]="row['variationSign'] < 0" [class.text-danger]="row['variationSign'] > 0"
                        [class.text-outline]="!row['variationSign']">{{ row['variation'] }}</span>
                </ng-template>
                <ng-template dafCell="status" let-row>
                  @if (row['status']) {
                    <span [title]="statusHint(row['status'])">
                      <daf-badge [label]="statusLabel(row['status'])"
                                 [options]="{ variant: status(row['status']).variant, icon: status(row['status']).icon }" />
                    </span>
                  } @else {
                    <span class="text-outline">—</span>
                  }
                </ng-template>
                <ng-template dafCell="edit" let-row>
                  @if (row['monthKey']) {
                    <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'edit',
                                             title: ('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.EDIT_MONTH' | translate: { month: monthText(row['monthKey']) }) }"
                                (onClick)="openEdit(row['monthKey'])" />
                  }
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

    <!-- Fenêtre « Modifier / Corriger le taux d'un mois » (ModalService) -->
    <ng-template #editTpl>
      <div class="flex flex-col gap-3">
        @if (editError()) {
          <div class="rounded-lg bg-error-container px-3 py-2 text-body-sm text-on-error-container">{{ editError() }}</div>
        }
        @if (editConfirmed()) {
          <div class="flex items-start gap-2 rounded-lg bg-tertiary/10 px-3 py-2.5">
            <span class="material-symbols-outlined text-[16px] text-on-tertiary-container">lock</span>
            <span class="text-body-sm text-on-tertiary-container">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.CORRECT_INFO' | translate }}</span>
          </div>
        }
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_AVG' | translate), type: 'number', align: 'end', required: true,
                       placeholder: '0,000000' }"
          [value]="editAvg()"
          (valueChange)="editAvg.set($event == null ? '' : '' + $event)" />
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_END' | translate), type: 'number', align: 'end',
                       hint: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_END_HINT' | translate) }"
          [value]="editEnd()"
          (valueChange)="editEnd.set($event == null ? '' : '' + $event)" />
        <daf-form-field
          [options]="{ label: ((editConfirmed() ? 'REPORTING.PL_CATALOGUE.FX_IMPORT.REASON' : 'REPORTING.PL_CATALOGUE.FX_IMPORT.COMMENT') | translate) }"
          [value]="editComment()"
          (valueChange)="editComment.set($event == null ? '' : '' + $event)" />
      </div>
    </ng-template>
  `,
})
export class PlFxRatesAdminComponent implements OnInit {
  private readonly fxSvc      = inject(PlFxRateAdminService);
  private readonly translate  = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly modal      = inject(ModalService);
  private readonly toast      = inject(ToastService);

  // ── Modifier / corriger le taux d'un mois depuis l'Historique ──
  private readonly editTpl = viewChild.required<TemplateRef<unknown>>('editTpl');
  private editRef: ModalRef | null = null;
  readonly editMonth = signal('');
  readonly editAvg = signal('');
  readonly editEnd = signal('');
  readonly editComment = signal('');
  readonly editConfirmed = signal(false);
  readonly editError = signal<string | null>(null);
  readonly editSaving = signal(false);

  monthText(key: string): string {
    const [y, m] = key.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(this.translate.currentLang() || 'fr', { month: 'long', year: 'numeric' });
  }

  /** Ouvre la fenêtre pour le mois « AAAA-MM » de la paire affichée (taux confirmé compris). */
  openEdit(key: string): void {
    const [y, m] = key.split('-').map(Number);
    const r = this.fxRates().find(x => x.rateYear === y && x.rateMonth === m);
    if (!r) return;
    this.editMonth.set(key);
    this.editAvg.set(r.rateMonthAvg == null ? '' : String(r.rateMonthAvg));
    this.editEnd.set(r.rateMonthEnd == null || r.rateMonthEnd === r.rateMonthAvg ? '' : String(r.rateMonthEnd));
    this.editComment.set('');
    this.editConfirmed.set(r.status === 'CONFIRMED');
    this.editError.set(null);
    const params = { currency: this.fxPair().split('/')[0], month: this.monthText(key) };
    this.editRef = this.modal.open({
      title: this.translate.instant(this.editConfirmed()
        ? 'REPORTING.PL_CATALOGUE.FX_IMPORT.MODAL_CORRECT' : 'REPORTING.PL_CATALOGUE.FX_IMPORT.MODAL_EDIT', params),
      subtitle: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.MODAL_SUBTITLE'),
      body: this.editTpl(),
      size: 'md',
      minWidth: '360px',
      closeOnBackdrop: false,
      buttons: [
        { label: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.SAVE'), variant: 'primary', icon: 'save', action: () => this.saveEdit() },
      ],
    });
  }

  saveEdit(): void {
    if (this.editSaving()) return;
    const t = (k: string) => this.translate.instant(k);
    if (!(Number(this.editAvg()) > 0)) { this.editError.set(t('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_INVALID')); return; }
    if (this.editEnd() !== '' && !(Number(this.editEnd()) > 0)) { this.editError.set(t('REPORTING.PL_CATALOGUE.FX_IMPORT.END_INVALID')); return; }
    const [y, m] = this.editMonth().split('-').map(Number);
    const pair = this.fxPair().trim().toUpperCase();
    this.editSaving.set(true);
    this.editError.set(null);
    this.fxSvc.saveManual({
      currencyPair: pair, rateYear: y, rateMonth: m,
      rateMonthAvg: Number(this.editAvg()),
      rateMonthEnd: this.editEnd() === '' ? null : Number(this.editEnd()),
      comment: this.editComment() || null,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: saved => {
        this.editSaving.set(false);
        this.editRef?.close();
        this.editRef = null;
        this.toast.success(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.SAVE_SUCCESS',
          { pair: saved.currencyPair, month: this.monthText(this.editMonth()) }));
        this.loadFxRates();
      },
      error: err => {
        this.editError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.editSaving.set(false);
      },
    });
  }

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
      { id: 'import',  label: t('REPORTING.PL_CATALOGUE.FX.TABS.IMPORT'),  icon: 'upload_file' },
      ...(this.showForexApi()
        ? [{ id: 'forex-api', label: t('REPORTING.PL_CATALOGUE.FX.TABS.FOREX_API'), icon: 'cloud_sync' }]
        : []),
      // « Historique » (tous les mois d'une paire) après « API Forex ».
      { id: 'history', label: t('REPORTING.PL_CATALOGUE.FX.TABS.HISTORY'), icon: 'history' },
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
  /** Cours du jour de la paire, du plus récent au plus ancien. */
  fxDays = signal<PlDailyExchangeRateDto[]>([]);
  fxLoading = signal(false);
  fxError = signal<string | null>(null);
  fxSuccess = signal<string | null>(null);

  fxConfirming = signal(false);
  /** Paire croisée chargée (lecture seule, calculée via l'euro) ; nul pour une paire « X/EUR ». */
  readonly fxCross = signal<CrossLegs | null>(null);

  crossParams(c: CrossLegs): Record<string, string> {
    const legs = c.a === 'EUR' ? `${c.b}/EUR`
      : `${c.a}/EUR ${this.translate.instant('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.CROSS_AND')} ${c.b}/EUR`;
    return { a: c.a, b: c.b, legs };
  }

  ngOnInit(): void {
    this.loadFxRates();
    this.loadPairCurrencies();
  }

  /** Devises qui ont des taux « XXX/EUR » (mois en cours et mois précédent), pour la liste des paires. */
  readonly pairCurrencies = signal<string[]>([]);
  private loadPairCurrencies(): void {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    forkJoin([
      this.fxSvc.listRatesForMonth(now.getFullYear(), now.getMonth() + 1).pipe(catchError(() => of([] as PlMonthlyExchangeRateDto[]))),
      this.fxSvc.listRatesForMonth(prev.getFullYear(), prev.getMonth() + 1).pipe(catchError(() => of([] as PlMonthlyExchangeRateDto[]))),
    ]).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(lists => {
      const codes = new Set<string>();
      for (const r of lists.flat()) {
        const m = /^([A-Z]{3})\/EUR$/.exec(r.currencyPair ?? '');
        if (m) codes.add(m[1]);
      }
      this.pairCurrencies.set([...codes].sort());
    });
  }

  /** Devise de référence (2e terme de la paire « A/B ») et devise convertie (1er terme). */
  readonly fxBase = computed(() => this.fxPair().split('/')[1] ?? 'EUR');
  readonly fxQuote = computed(() => this.fxPair().split('/')[0] ?? '');

  private currencyOption(c: string): SelectOption {
    return { value: c, label: c, icon: c === 'EUR' ? 'euro' : 'payments' };
  }

  /** Devises disponibles : l'euro puis celles qui ont des taux « XXX/EUR » ; la paire affichée y reste. */
  private readonly fxCodes = computed(() => {
    const codes = ['EUR', ...this.pairCurrencies().filter(c => c !== 'EUR')];
    for (const c of [this.fxBase(), this.fxQuote()]) if (c && !codes.includes(c)) codes.push(c);
    return codes;
  });

  readonly fxBaseOptions = computed<SelectOption[]>(() => this.fxCodes().map(c => this.currencyOption(c)));
  readonly fxQuoteOptions = computed<SelectOption[]>(() =>
    this.fxCodes().filter(c => c !== this.fxBase()).map(c => this.currencyOption(c)));

  readonly fxBaseSelectConfig = computed(() => ({
    placeholder: 'EUR', required: true,
    searchable: true, fullWidth: true,
  }));
  readonly fxQuoteSelectConfig = computed(() => ({
    placeholder: 'TND', required: true,
    searchable: true, fullWidth: true,
  }));

  /** Nouvelle devise de référence : si elle était la devise convertie, on prend la première autre devise. */
  onFxBaseChange(value: string | number | null): void {
    const base = value != null ? String(value) : '';
    if (!base || base === this.fxBase()) return;
    let quote = this.fxQuote();
    if (!quote || quote === base) quote = this.fxCodes().find(c => c !== base) ?? '';
    if (quote) this.onFxPairChange(`${quote}/${base}`);
  }

  onFxQuoteChange(value: string | number | null): void {
    const quote = value != null ? String(value) : '';
    if (!quote || quote === this.fxQuote()) return;
    this.onFxPairChange(`${quote}/${this.fxBase()}`);
  }

  readonly fxColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'date',      label: t('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.COL_DATE'), type: 'custom' },
      { key: 'rate',      label: t('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.COL_RATE'), align: 'right' },
      { key: 'variation', label: t('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.COL_VARIATION'), type: 'custom', align: 'right' },
      { key: 'status',    label: t('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.COL_MONTH_STATUS'), type: 'custom' },
      { key: 'source',    label: t('REPORTING.PL_CATALOGUE.FX.COL_SOURCE') },
      { key: 'updatedAt', label: t('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.COL_UPDATED_AT') },
      { key: 'edit', label: '', type: 'custom', width: '56px' },
    ];
  });

  /**
   * Une ligne par jour publié (variation par rapport au jour précédent de la liste), plus une ligne
   * « mois entier » (taux moyen) pour chaque mois enregistré sans aucun cours du jour. Le statut
   * affiché est celui du mois : c'est lui qui se confirme.
   */
  readonly fxRows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang() || 'fr';
    const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
    const months = new Map(this.fxRates().map(r => [monthKey(r.rateYear, r.rateMonth), r]));
    const days = this.fxDays();
    const cross = this.fxCross() != null;
    const withDays = new Set(days.map(d => d.rateDate.slice(0, 7)));
    // Date et heure de mise à jour, à la minute (heure locale du navigateur).
    const stamp = (iso: string | null | undefined) => iso
      ? new Date(iso).toLocaleString(lang, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '—';
    const pct = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });

    const rows: (TableRow & { sortKey: string })[] = days.map((d, i) => {
      const prev = days[i + 1];
      const change = prev && prev.rate ? (d.rate - prev.rate) / prev.rate * 100 : null;
      const rounded = change == null ? null : Math.round(change * 100) / 100;
      return {
        id: 'd' + d.id,
        sortKey: d.rateDate,
        date: new Date(d.rateDate + 'T00:00:00').toLocaleDateString(lang, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }),
        wholeMonth: false,
        rate: formatRate(d.rate),
        variation: rounded == null ? '—' : pct.format(rounded) + ' %',
        variationSign: rounded == null ? 0 : Math.sign(rounded),
        status: months.get(d.rateDate.slice(0, 7))?.status ?? '',
        monthKey: !cross && months.has(d.rateDate.slice(0, 7)) ? d.rateDate.slice(0, 7) : '',
        source: d.provider,
        updatedAt: stamp(d.fetchedAt),
      };
    });
    for (const [key, r] of months) {
      if (withDays.has(key)) continue;
      rows.push({
        id: 'm' + r.id,
        sortKey: key + '-32',
        date: new Date(r.rateYear, r.rateMonth - 1, 1).toLocaleDateString(lang, { month: 'long', year: 'numeric' }),
        wholeMonth: true,
        rate: r.rateMonthAvg != null ? formatRate(r.rateMonthAvg) : '—',
        variation: '—',
        variationSign: 0,
        status: r.status,
        monthKey: cross ? '' : key,
        source: r.source,
        updatedAt: stamp(r.updatedAt ?? r.confirmedAt ?? r.createdAt),
      });
    }
    return rows.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  });

  // ── Compteurs + filtre de statut ──
  private readonly kpiStatuses: Record<string, string[]> = {
    all: [], toConfirm: ['SOURCED', 'DERIVED', 'SEED'], confirmed: ['CONFIRMED'], review: ['REVIEW'],
  };
  readonly fxStatusFilter = signal<string[]>([]);
  readonly fxKpis = computed(() => {
    const rates = this.fxRates();
    return [
      { id: 'all',       label: 'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.KPI_ALL',        icon: 'today',          color: 'text-on-surface', value: this.fxDays().length },
      { id: 'toConfirm', label: 'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.KPI_TO_CONFIRM',   icon: 'pending',        color: 'text-warning',    value: rates.filter(r => r.status === 'DERIVED' || r.status === 'SEED' || r.status === 'SOURCED').length },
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

  /** Sous-onglet, paire, filtre et page de l'historique gardés en changeant de page Finance. */
  private readonly memory = rememberPageState('admin.fx-rates', {
    subTab: this.subTab, fxPair: this.fxPair, fxStatusFilter: this.fxStatusFilter,
    fxPage: this.fxPage, fxPageSize: this.fxPageSize,
  });
  readonly fxTotalPages = computed(() => Math.max(1, Math.ceil(this.fxVisibleRows().length / this.fxPageSize())));
  readonly fxPageRows = computed<TableRow[]>(() => {
    const page = Math.min(this.fxPage(), this.fxTotalPages() - 1);
    const size = this.fxPageSize();
    return this.fxVisibleRows().slice(page * size, (page + 1) * size);
  });
  /**
   * Retour à la page 1 quand la paire ou le filtre change. Pas au premier passage ni à
   * l'arrivée des données : la page restaurée par `rememberPageState` serait écrasée.
   */
  private fxPageKey: string | null = null;
  private readonly resetFxPage = effect(() => {
    const key = JSON.stringify([this.fxPair(), this.fxStatusFilter()]);
    untracked(() => {
      if (this.fxPageKey !== null && key !== this.fxPageKey) this.fxPage.set(0);
      this.fxPageKey = key;
    });
  });

  readonly fxTableConfig = computed<TableConfig>(() => ({
    showHeader: true,
    hoverable: true,
    loading: this.fxLoading(),
    emptyMessage: this.translate.instant('REPORTING.PL_CATALOGUE.FX.EMPTY'),
  }));

  /** Only DERIVED/SEED/SOURCED rows are ever confirmable (CONFIRMED stays confirmed forever;
   *  REVIEW needs a human to resolve the >2% spread first, not a blind bulk-confirm). */
  readonly fxConfirmableIds = computed(() => this.fxCross() ? [] :
    this.fxRates().filter(r => r.status === 'DERIVED' || r.status === 'SEED' || r.status === 'SOURCED').map(r => r.id));

  /** Choix d'une paire dans la liste : l'historique se recharge tout de suite. */
  onFxPairChange(value: string | number | null): void {
    const pair = value != null ? String(value) : '';
    if (!pair || pair === this.fxPair()) return;
    this.fxPair.set(pair);
    this.loadFxRates();
  }

  loadFxRates(): void {
    const pair = this.fxPair().trim().toUpperCase();
    if (!pair) return;
    const legs = crossLegsOf(pair);
    this.fxLoading.set(true);
    this.fxError.set(null);
    (legs ? this.loadCross(legs) : this.loadPair(pair))
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ rates, days }) => {
        this.fxCross.set(legs);
        this.fxRates.set(rates);
        this.fxDays.set(days);
        this.fxLoading.set(false);
      },
      error: err => {
        this.fxCross.set(legs);
        this.fxError.set(this.backendErrorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.fxLoading.set(false);
      },
    });
  }

  private loadPair(pair: string): Observable<PairData> {
    return forkJoin({
      rates: this.fxSvc.listRates(pair),
      // Sans les cours du jour (route indisponible), l'historique retombe sur les lignes « mois entier ».
      days: this.fxSvc.listDailyRates(pair).pipe(catchError(() => of([] as PlDailyExchangeRateDto[]))),
    });
  }

  /**
   * Paire croisée « A/B » = A pour 1 B = (A pour 1 EUR) ÷ (B pour 1 EUR), mois par mois et jour par
   * jour : c'est exactement le calcul des conversions (passage par l'euro). L'euro vaut 1. Un jour
   * n'est calculé que si les deux paires ont un cours ce jour-là ; une paire sans aucun cours du jour
   * dans le mois y entre avec son taux moyen du mois. Rien n'est enregistré.
   */
  private loadCross(c: CrossLegs): Observable<PairData> {
    const leg = (cur: string): Observable<PairData | null> => cur === 'EUR' ? of(null) : this.loadPair(cur + '/EUR');
    return forkJoin({ a: leg(c.a), b: leg(c.b) }).pipe(map(({ a, b }) => this.crossData(c, a, b)));
  }

  private crossData(c: CrossLegs, a: PairData | null, b: PairData | null): PairData {
    const pair = `${c.a}/${c.b}`;
    const key = (r: PlMonthlyExchangeRateDto) => `${r.rateYear}-${String(r.rateMonth).padStart(2, '0')}`;
    const monthsOf = (d: PairData | null) => new Map((d?.rates ?? []).map(r => [key(r), r]));
    const daysOf = (d: PairData | null) => new Map((d?.days ?? []).map(x => [x.rateDate, x]));
    const ma = monthsOf(a), mb = monthsOf(b), da = daysOf(a), db = daysOf(b);
    const dayMonths = (d: PairData | null) => new Set((d?.days ?? []).map(x => x.rateDate.slice(0, 7)));
    const dma = dayMonths(a), dmb = dayMonths(b);
    const source = this.translate.instant(
      c.a === 'EUR' ? 'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.CROSS_SOURCE_EUR' : 'REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.CROSS_SOURCE',
      { a: c.a, b: c.b });

    // Mois : présents dans les deux paires (ou dans B seule quand A est l'euro).
    const keys = [...mb.keys()].filter(k => a == null || ma.has(k));
    const val = (r: PlMonthlyExchangeRateDto | undefined, end: boolean) =>
      r == null ? 1 : end ? (r.rateMonthEnd ?? r.rateMonthAvg) : r.rateMonthAvg;
    const ratio = (x: number | null, y: number | null) => x != null && y ? x / y : null;
    let id = -1;
    const rates: PlMonthlyExchangeRateDto[] = keys.map(k => {
      const ra = ma.get(k), rb = mb.get(k)!;
      const status = [ra?.status, rb.status].filter(Boolean)
        .sort((x, y) => STATUS_WEAKNESS.indexOf(x!) - STATUS_WEAKNESS.indexOf(y!))[0]!;
      return {
        id: id--, currencyPair: pair, rateYear: rb.rateYear, rateMonth: rb.rateMonth,
        rateMonthAvg: ratio(val(ra, false), val(rb, false)),
        rateMonthEnd: ratio(val(ra, true), val(rb, true)),
        nLines: null, rateMin: null, rateMax: null,
        status, source, comment: null, createdBy: null,
        createdAt: laterOf(ra?.createdAt, rb.createdAt),
        confirmedBy: null, confirmedAt: laterOf(ra?.confirmedAt, rb.confirmedAt),
        updatedAt: laterOf(laterOf(ra?.updatedAt, rb.updatedAt), laterOf(ra?.confirmedAt, rb.confirmedAt)),
      };
    });

    // Jours : cours du jour de chaque paire, ou son taux moyen si elle n'a aucun cours ce mois-là.
    const dates = new Set([...da.keys(), ...db.keys()]);
    const dayRate = (d: Map<string, PlDailyExchangeRateDto>, dm: Set<string>, mm: Map<string, PlMonthlyExchangeRateDto>,
                     present: boolean, date: string): { rate: number; provider: string; at: string | null } | null => {
      if (!present) return { rate: 1, provider: '', at: null };
      const x = d.get(date);
      if (x) return { rate: x.rate, provider: x.provider, at: x.fetchedAt };
      const m = dm.has(date.slice(0, 7)) ? undefined : mm.get(date.slice(0, 7));
      return m?.rateMonthAvg ? { rate: m.rateMonthAvg, provider: '', at: m.updatedAt ?? m.createdAt } : null;
    };
    const days: PlDailyExchangeRateDto[] = [];
    for (const date of dates) {
      const xa = dayRate(da, dma, ma, a != null, date), xb = dayRate(db, dmb, mb, true, date);
      if (!xa || !xb || !xb.rate) continue;
      const providers = [...new Set([xa.provider, xb.provider].filter(Boolean))].join(' + ');
      days.push({
        id: id--, currencyPair: pair, rateDate: date, rate: xa.rate / xb.rate,
        provider: providers ? `${providers} (${source})` : source,
        fetchedAt: laterOf(xa.at, xb.at) ?? '',
      });
    }
    days.sort((x, y) => y.rateDate.localeCompare(x.rateDate));
    return { rates, days };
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
    // One wording for every P&L screen (pl-error.ts): network, rights, 404, 409, 500 + support
    // reference, the business rule message of the server otherwise.
    return plErrorMessage(err, this.translate, fallbackKey);
  }
}
