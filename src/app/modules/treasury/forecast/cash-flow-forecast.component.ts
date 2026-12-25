import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { TreasuryForecastService } from './forecast.service';
import {
  FORECAST_HORIZONS, FORECAST_TABS, ForecastHorizon, ForecastMonthKind, ForecastTab, TreasuryForecast,
} from './forecast.model';
import { currencySymbol, monthLabel, ymKey } from './forecast-format';
import { FcKpiCardsComponent } from './fc-kpi-cards.component';
import { FcComboChartComponent } from './fc-combo-chart.component';
import { DonutPart, FcSplitDonutComponent } from './fc-split-donut.component';
import { FcLiquidityBridgeComponent } from './fc-liquidity-bridge.component';
import { FcStatementTableComponent } from './fc-statement-table.component';
import { FcManualGridComponent } from './fc-manual-grid.component';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { UserStore } from '../../../core/user.store';
import { injectFlagEntity } from '../../../core/flag-entity';
import { ClientService } from '../../clients/client.service';
import { PaysRefDto, paysLabel } from '../../affaires/affaire.model';
import { MonthFieldComponent } from '../../../shared/month-field.component';

interface TabDef { id: ForecastTab; labelKey: string; }

const TAB_LABELS: Record<ForecastTab, string> = {
  'synthese':  'TREASURY_FC.TAB.SYNTHESE',
  'cash-in':   'TREASURY_FC.TAB.CASH_IN',
  'cash-out':  'TREASURY_FC.TAB.CASH_OUT',
  'cash-flow': 'TREASURY_FC.TAB.CASH_FLOW',
  'detail':    'TREASURY_FC.TAB.DETAIL',
  'saisie':    'TREASURY_FC.TAB.MANUAL',
};

const KIND_CLS: Record<ForecastMonthKind, string> = {
  ACTUAL:   'bg-[var(--fc-surface-container)] text-[var(--fc-inverse-surface)]',
  CURRENT:  'bg-[var(--fc-warning-soft)] text-[var(--fc-warning)]',
  FORECAST: 'bg-[var(--fc-primary-container)]/50 text-[var(--fc-on-primary-container)]',
};

/**
 * Trésorerie — « Cash Flow Forecast » (port du template Stitch, contenu du `<main>` seulement :
 * la barre du haut et le menu latéral sont ceux du shell).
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
    TranslatePipe, FcKpiCardsComponent, MonthFieldComponent,
    FcComboChartComponent, FcSplitDonutComponent, FcLiquidityBridgeComponent, FcStatementTableComponent,
    FcManualGridComponent,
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

  readonly horizons = FORECAST_HORIZONS;

  // ═══ État ═════════════════════════════════════════════════════════════════
  readonly horizon = signal<ForecastHorizon>(6);
  readonly start   = signal(currentYm());
  readonly tab     = signal<ForecastTab>('synthese');
  readonly data    = signal<TreasuryForecast | null>(null);
  readonly loading = signal(false);
  readonly error   = signal<string | null>(null);
  /** Chip « Prévisionnel » : montre la nature de chaque mois (réel / en cours / prévu). */
  readonly showMonthKinds = signal(false);

  readonly canEdit = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('FACT_MANAGE_PAYMENT');
  });

  readonly tabs = computed<TabDef[]>(() =>
    FORECAST_TABS.filter(t => t !== 'saisie' || this.canEdit()).map(id => ({ id, labelKey: TAB_LABELS[id] })));

  // ═══ Entité (drapeaux de la barre) ════════════════════════════════════════
  private readonly paysList  = signal<PaysRefDto[]>([]);
  private readonly ownPaysId = signal(0);
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  /** Vrai une fois `/ref/me` et `/ref/pays` arrivés : avant, l'entité n'est pas connue. */
  private readonly paysReady = signal(false);
  readonly paysId = computed(() => this.flagEntity() || null);

  readonly entity = computed(() => {
    const id = this.data()?.paysId ?? this.paysId();
    const p = this.paysList().find(x => x.id === id);
    return p ? { label: paysLabel(p, this.translate.currentLang()), iso: (p.isoCode ?? '').toLowerCase() } : null;
  });

  // ═══ Devise ═══════════════════════════════════════════════════════════════
  readonly currency = computed(() => this.data()?.currency ?? this.displaySvc.selectedCurrency());
  readonly currencyLabel = computed(() => {
    const c = this.currency();
    const s = currencySymbol(c);
    return s && s !== c ? `${c} (${s})` : c;
  });

  readonly locale = computed(() => (this.translate.currentLang() ?? '').startsWith('en') ? 'en-GB' : 'fr-FR');
  readonly startKey = computed(() => ymKey(this.start().y, this.start().m));

  readonly monthBadges = computed(() => (this.data()?.months ?? []).map(m => ({
    key: m.key, label: monthLabel(m.key, this.locale()),
    kindKey: `TREASURY_FC.MONTH_KIND.${m.kind}`, cls: KIND_CLS[m.kind] ?? KIND_CLS.FORECAST,
  })));

  // ═══ Répartitions Third Parties / Intercompany (anneaux) ═════════════════
  readonly inParts = computed<DonutPart[]>(() => {
    const t = this.data()?.totals ?? [];
    return [
      { labelKey: 'TREASURY_FC.CHART.THIRD_PARTIES', color: 'var(--fc-primary)', value: sumOf(t.map(x => x.cashInTp)) },
      { labelKey: 'TREASURY_FC.CHART.INTERCOMPANY', color: 'var(--fc-primary-container)', value: sumOf(t.map(x => x.cashInIc)) },
    ];
  });

  readonly outParts = computed<DonutPart[]>(() => {
    const t = this.data()?.totals ?? [];
    return [
      { labelKey: 'TREASURY_FC.CHART.THIRD_PARTIES', color: 'var(--fc-inverse-surface)',
        value: Math.abs(sumOf(t.map(x => x.cashOutTp))) },
      { labelKey: 'TREASURY_FC.CHART.INTERCOMPANY', color: '#94A3B8', value: Math.abs(sumOf(t.map(x => x.cashOutIc))) },
    ];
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
    if (qTab && (FORECAST_TABS as readonly string[]).includes(qTab)) this.tab.set(qTab);

    forkJoin({ myPays: this.clientSvc.getMyPays(), pays: this.clientSvc.getPays() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ myPays, pays }) => {
        this.paysList.set(pays);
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

  onStartChange(key: string): void {
    const [y, m] = key.split('-').map(Number);
    if (y && m) this.start.set({ y, m });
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

function sumOf(xs: (number | null)[]): number {
  return xs.reduce<number>((a, v) => a + (v ?? 0), 0);
}
