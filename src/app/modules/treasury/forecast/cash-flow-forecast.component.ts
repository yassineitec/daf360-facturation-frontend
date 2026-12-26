import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, ChipGroupComponent, PageComponent, PageHeaderComponent, TabsComponent,
} from '@khalilrebhiitec/daf360';
import type { BreadcrumbItem, ButtonOptions, ChipOption, TabItem } from '@khalilrebhiitec/daf360';
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { ForecastStateService } from './forecast-state.service';

import { TreasuryForecastService } from './forecast.service';
import {
  FORECAST_HORIZONS, FORECAST_TABS, ForecastHorizon, ForecastTab, TreasuryForecast,
} from './forecast.model';
import { monthLabelTitle, ymKey } from './forecast-format';
import { FcKpiCardsComponent } from './fc-kpi-cards.component';
import { FcStatementTableComponent } from './fc-statement-table.component';
import { FcManualGridComponent } from './fc-manual-grid.component';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { UserStore } from '../../../core/user.store';
import { injectFlagEntity } from '../../../core/flag-entity';
import { ClientService } from '../../clients/client.service';

const TAB_DEFS: Record<ForecastTab, { labelKey: string; icon: string }> = {
  'synthese':  { labelKey: 'TREASURY_FC.TAB.SYNTHESE',  icon: 'dashboard' },
  'cash-in':   { labelKey: 'TREASURY_FC.TAB.CASH_IN',   icon: 'trending_up' },
  'cash-out':  { labelKey: 'TREASURY_FC.TAB.CASH_OUT',  icon: 'trending_down' },
  'cash-flow': { labelKey: 'TREASURY_FC.TAB.CASH_FLOW', icon: 'swap_vert' },
  'detail':    { labelKey: 'TREASURY_FC.TAB.DETAIL',    icon: 'table_rows' },
  'saisie':    { labelKey: 'TREASURY_FC.TAB.MANUAL',    icon: 'edit_note' },
};

/** Guide de la page — `target` = un `data-guide` du gabarit, `tab` = onglet à afficher. */
/** Onglets retirés de la page (gardés dans le modèle pour pouvoir les remettre) :
 *  « Flux de trésorerie » retiré le 2026-12-26, ses cartes sont dans la Vue générale. */
const HIDDEN_TABS: readonly ForecastTab[] = ['cash-flow'];

const step = (key: string, icon: string, target?: string, tab?: ForecastTab): GuideStep => ({
  icon, titleKey: `GUIDE.TREASURY_FC.${key}_TITLE`, textKey: `GUIDE.TREASURY_FC.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'account_balance'),
  step('PERIOD', 'date_range', 'fc-period'),
  step('TABS', 'tab', 'fc-tabs'),
  step('KPIS', 'insights', 'fc-kpis', 'synthese'),
  step('TABLE', 'table_rows', 'fc-statement', 'detail'),
  step('MANUAL', 'edit_note', 'fc-manual', 'saisie'),
  step('END', 'help'),
];

/**
 * Trésorerie — « Cash Flow Forecast », habillé avec la lib DAF (page, en-tête, onglets,
 * cartes KPI, cartes de section) comme les autres pages Finance.
 *
 * Une seule requête rend toute la page (`GET /api/fact/treasury/forecast`) : lignes de
 * l'Excel de référence auto-alimentées par CORE360 + saisies manuelles, totaux et KPI
 * calculés côté serveur. La page ne recalcule rien ; elle choisit l'horizon (3/6/12 mois),
 * le mois de début et l'onglet. L'entité suit les drapeaux de la barre (`injectFlagEntity`),
 * la devise suit le sélecteur du shell.
 */
@Component({
  selector: 'app-cash-flow-forecast',
  standalone: true,
  imports: [
    TranslatePipe, FcKpiCardsComponent,
    PageComponent, PageHeaderComponent, ButtonComponent, ChipGroupComponent, TabsComponent,
    FcStatementTableComponent,
    FcManualGridComponent, PageGuideComponent,
  ],
  host: { class: 'block' },
  templateUrl: './cash-flow-forecast.component.html',
  styleUrl: './cash-flow-forecast.component.scss',
})
export class CashFlowForecastComponent implements OnInit {
  private readonly svc        = inject(TreasuryForecastService);
  private readonly translate  = inject(TranslateService);
  private readonly displaySvc = inject(CurrencyDisplayService);
  private readonly userStore  = inject(UserStore);
  private readonly clientSvc  = inject(ClientService);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly stateSvc   = inject(ForecastStateService);

  readonly horizons = FORECAST_HORIZONS;
  readonly guideSteps = GUIDE_STEPS;

  // ═══ État (repris de la dernière visite dans le module, voir ForecastStateService) ══
  private readonly saved = this.stateSvc.restore();
  readonly horizon = signal<ForecastHorizon>(this.saved?.horizon ?? 6);
  readonly start   = signal(this.saved?.start ?? currentYm());
  readonly tab     = signal<ForecastTab>('synthese');
  readonly data    = signal<TreasuryForecast | null>(null);
  readonly loading = signal(false);
  readonly error   = signal<string | null>(null);
  /** Bouton « Prévisionnel » : montre la nature de chaque mois (réel / en cours / prévu). */
  readonly showMonthKinds = signal(this.saved?.showMonthKinds ?? false);

  private readonly persist = effect(() => {
    this.stateSvc.save({ horizon: this.horizon(), start: this.start(), showMonthKinds: this.showMonthKinds() });
  });

  readonly canEdit = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('FACT_MANAGE_PAYMENT');
  });

  readonly tabItems = computed<TabItem[]>(() => {
    this.translate.currentLang();
    return FORECAST_TABS.filter(t => !HIDDEN_TABS.includes(t) && (t !== 'saisie' || this.canEdit()))
      .map(id => ({ id, label: this.translate.instant(TAB_DEFS[id].labelKey), icon: TAB_DEFS[id].icon }));
  });

  // ═══ Entité (drapeaux de la barre) ════════════════════════════════════════
  // Entité et devise ne sont pas répétées dans l'en-tête : le menu latéral les affiche déjà
  // (« Pays » et « Devise »), et la page les suit.
  private readonly ownPaysId = signal(0);
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  /** Vrai une fois `/ref/me` arrivé : avant, l'entité n'est pas connue. */
  private readonly paysReady = signal(false);
  readonly paysId = computed(() => this.flagEntity() || null);

  /** Horizon en boutons segmentés (3 / 6 / 12 mois). */
  readonly horizonChips = computed<ChipOption[]>(() => {
    this.translate.currentLang();
    return this.horizons.map(h => ({ value: String(h), label: this.translate.instant('TREASURY_FC.HORIZON_MONTHS', { n: h }) }));
  });

  onHorizonChips(values: string[]): void {
    const h = Number(values[0]) as ForecastHorizon;
    if ((this.horizons as readonly number[]).includes(h)) this.horizon.set(h);
  }

  readonly monthKindsOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return {
      variant: 'toggle', size: 'sm', active: this.showMonthKinds(), iconStart: 'event_note',
      label: this.translate.instant('TREASURY_FC.FORECAST_CHIP'),
    };
  });

  /** Trésorerie › onglet actif ; le titre (sans lien) ramène au premier onglet via onCrumb. */
  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    const tab = this.tabItems().find(t => t.id === this.tab());
    return [
      { label: this.translate.instant('TREASURY_FC.TITLE') },
      ...(tab ? [{ label: tab.label }] : []),
    ];
  });

  onCrumb(crumb: BreadcrumbItem): void {
    if (!crumb.link) this.setTab('synthese');
  }

  /** Le guide demande un onglet pour son étape. */
  onGuideTab(id: string): void {
    if ((FORECAST_TABS as readonly string[]).includes(id) && !HIDDEN_TABS.includes(id as ForecastTab)) this.setTab(id as ForecastTab);
  }

  readonly retryOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return { variant: 'secondary', size: 'sm', iconStart: 'refresh', label: this.translate.instant('TREASURY_FC.RETRY') };
  });

  readonly noOpeningOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return { variant: 'teal', iconStart: 'edit', label: this.translate.instant('TREASURY_FC.NO_OPENING_ACTION') };
  });

  readonly locale = computed(() => (this.translate.currentLang() ?? '').startsWith('en') ? 'en-GB' : 'fr-FR');
  readonly startKey = computed(() => ymKey(this.start().y, this.start().m));

  /** Mois de début affiché entre ‹ et ›. */
  readonly startLabel = computed(() => monthLabelTitle(this.startKey(), this.locale()));

  /** Période couverte, à droite de la barre : « 6 mois · déc. 2026 → mai 2027 ». */
  readonly periodRange = computed(() => {
    const months = this.data()?.months ?? [];
    if (!months.length) return null;
    return {
      n: months.length,
      from: monthLabelTitle(months[0].key, this.locale()),
      to: monthLabelTitle(months[months.length - 1].key, this.locale()),
    };
  });

  // ═══ Chargement ═══════════════════════════════════════════════════════════
  private requestSeq = 0;

  /** Horizon, mois de début, devise ou entité changent : on redemande la page. */
  private readonly reload = effect(() => {
    this.horizon(); this.start(); this.displaySvc.selectedCurrency(); this.paysId();
    if (!this.paysReady()) return;
    untracked(() => this.load());
  });

  ngOnInit(): void {
    const qTab = this.route.snapshot.queryParamMap.get('tab') as ForecastTab | null;
    if (qTab && (FORECAST_TABS as readonly string[]).includes(qTab) && !HIDDEN_TABS.includes(qTab)) this.tab.set(qTab);

    this.clientSvc.getMyPays()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(myPays => {
        this.ownPaysId.set(myPays ?? 0);
        this.paysReady.set(true);
      });
  }

  load(): void {
    const seq = ++this.requestSeq;
    const { y, m } = this.start();
    this.loading.set(true);
    this.error.set(null);
    this.svc.get(y, m, this.horizon(), this.displaySvc.selectedCurrency(), this.paysId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: d => {
          if (seq !== this.requestSeq) return;
          this.data.set(d);
          this.loading.set(false);
        },
        error: () => {
          if (seq !== this.requestSeq) return;
          this.error.set(this.translate.instant('TREASURY_FC.ERROR_LOAD'));
          this.loading.set(false);
        },
      });
  }

  // ═══ Actions ══════════════════════════════════════════════════════════════
  setHorizon(h: ForecastHorizon): void {
    this.horizon.set(h);
  }

  /** ‹ / › : décale le mois de début d'un mois. */
  shiftStart(delta: number): void {
    const { y, m } = this.start();
    const d = new Date(y, m - 1 + delta, 1);
    this.start.set({ y: d.getFullYear(), m: d.getMonth() + 1 });
  }

  goToCurrentMonth(): void {
    this.start.set(currentYm());
  }

  setTab(t: ForecastTab): void {
    if (t === 'saisie' && !this.canEdit()) return;
    this.tab.set(t);
    this.router.navigate([], {
      relativeTo: this.route, queryParams: { tab: t === 'synthese' ? null : t },
      queryParamsHandling: 'merge', replaceUrl: true,
    });
  }

  toggleMonthKinds(): void {
    this.showMonthKinds.update(v => !v);
  }
}

function currentYm(): { y: number; m: number } {
  const d = new Date();
  return { y: d.getFullYear(), m: d.getMonth() + 1 };
}
