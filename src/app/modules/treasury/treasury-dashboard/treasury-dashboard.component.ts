import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BarChartComponent, ButtonComponent, DafCellDirective, DataTableComponent,
  MetricCardComponent, PageComponent, PageHeaderComponent, PaginationComponent,
  SearchToolbarComponent, SectionCardComponent,
} from '@khalilrebhiitec/daf360';
import type {
  BarChartBar, BarChartOptions, ButtonOptions, FilterField, FilterResult, MetricCardOptions,
  MetricDelta, SearchToolbarFilterConfig, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';

import { TreasuryService } from '../treasury.service';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import {
  TreasuryBucket, TreasuryFlow, TreasurySummary,
  TREASURY_HORIZONS, TreasuryHorizon,
} from '../treasury.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { TableSort, delegatedSort, searchTableRows, sortTableRows, tableTools, toTableSort } from '../../../shared/table-tools';
import {
  TreasuryBucketFilter, TreasuryDashboardStateService, TreasuryFlowFilter,
  EMPTY_BUCKET_FILTER, EMPTY_FLOW_FILTER,
} from './treasury-dashboard-state.service';

interface KpiTile {
  label:   string;
  value:   string;
  delta:   MetricDelta | null;
  options: MetricCardOptions;
}

/**
 * Trésorerie prévisionnelle — `/finance/tresorerie`.
 *
 * <h2>Ce que la page dit, et ce qu'elle se refuse à dire</h2>
 * Elle projette les **flux** attendus mois par mois : ce qui doit rentrer (factures
 * ouvertes) et ce qui doit sortir (coûts engagés). Elle ne montre
 * **pas** un solde de trésorerie, parce qu'il n'y en a pas dans le modèle : aucun compte
 * bancaire, aucune position d'ouverture. La courbe cumulée part donc de zéro et se lit
 * « à partir d'aujourd'hui, la caisse varie de tant » — ce qui répond quand même à la
 * seule vraie question d'un prévisionnel : *quand est-ce que ça coince*. C'est le rôle du
 * point bas, mis en avant en tuile et surligné dans le tableau.
 *
 * Entrées et sorties ne sont jamais fondues en une seule colonne : une créance est
 * exigible, un engagement de dépense n'est réputé payé que si quelqu'un a saisi le
 * règlement. Les additionner sans le dire donnerait un chiffre lisse et faux.
 *
 * <h2>Deux graphiques plutôt qu'un</h2>
 * `daf-bar-chart` est mono-série, et surtout il ne sait pas dessiner de valeur négative
 * (`barPct` diviserait un négatif par l'échelle). Entrées et sorties sont donc deux
 * graphiques, **partageant le même `max`** pour rester comparables à l'œil, et le net —
 * qui, lui, est signé — vit dans le tableau, où une couleur le porte sans ambiguïté.
 */
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.TREASURY.${key}_TITLE`, textKey: `GUIDE.TREASURY.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'account_balance'),
  step('HORIZON', 'date_range', 'treasury-horizon'),
  step('KPIS', 'insights', 'treasury-kpis'),
  step('LOW_POINT', 'south', 'treasury-kpis'),
  step('CHARTS', 'bar_chart', 'treasury-charts'),
  step('TABLE', 'table_rows', 'treasury-table'),
  step('FLOWS', 'swap_vert', 'treasury-flows'),
  step('LIMITS', 'info', 'treasury-limits'),
  step('END', 'help'),
];

@Component({
  selector: 'app-treasury-dashboard',
  imports: [
    TranslatePipe, DisplayCurrencyPipe,
    PageComponent, PageHeaderComponent, SectionCardComponent,
    MetricCardComponent, ButtonComponent, BarChartComponent,
    DataTableComponent, DafCellDirective, PaginationComponent, SearchToolbarComponent,
    PageGuideComponent,
  ],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  templateUrl: './treasury-dashboard.component.html',
})
export class TreasuryDashboardComponent implements OnInit {

  readonly guideSteps = GUIDE_STEPS;
  private readonly svc       = inject(TreasuryService);
  private readonly translate = inject(TranslateService);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly displaySvc = inject(CurrencyDisplayService);
  private summaryCurrencyAsked: string | null = null;
  /** Montants convertis côté serveur : changer de devise redemande la projection. */
  private readonly reloadOnCurrency = effect(() => {
    const cur = this.displaySvc.selectedCurrency();
    if (this.summaryCurrencyAsked === null || cur === this.summaryCurrencyAsked) return;
    untracked(() => this.load());
  });
  /** Totaux : déjà dans la devise d'affichage, « ≈ » si un taux est provisoire. */
  private total(v: number | null | undefined, s: { devise: string; fxApproximate?: boolean }): string {
    return this.currency.transform(v ?? null, s.devise, undefined, !!s.fxApproximate);
  }
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);

  summary   = signal<TreasurySummary | null>(null);
  firstLoad = signal(true);
  reloading = signal(false);
  error     = signal<string | null>(null);

  horizon = signal<TreasuryHorizon>(6);

  readonly horizons = TREASURY_HORIZONS;

  // ═══ Horizon ══════════════════════════════════════════════════════════════

  /**
   * Trois boutons `toggle` plutôt qu'un `daf-search-toolbar` : il n'y a rien à
   * rechercher ni à filtrer ici, et une barre de recherche vide au-dessus d'un
   * prévisionnel serait un contrôle qui ne fait rien. L'horizon vit donc dans
   * `[pageActions]`, qui est le seul emplacement d'action que laisse la page
   * canonique quand il n'y a pas de barre d'outils (UI-PLAYBOOK §1).
   */
  horizonOptions(months: TreasuryHorizon): ButtonOptions {
    this.translate.currentLang();
    return {
      variant: 'toggle',
      size:    'sm',
      active:  this.horizon() === months,
      label:   this.translate.instant('TREASURY.HORIZON.MONTHS', { n: months }),
    };
  }

  setHorizon(months: TreasuryHorizon): void {
    if (this.horizon() === months) return;
    this.horizon.set(months);
    this.load();
  }

  // ═══ Indicateurs ══════════════════════════════════════════════════════════

  readonly devise = computed(() => this.summary()?.devise ?? '');

  /**
   * Les quatre tuiles, chacune avec son `help`.
   *
   * `daf-metric-card` révèle le panneau au survol de **toute** la tuile, sans glyphe ni
   * bouton (§ `MetricCardOptions.help`) : l'écran ne gagne donc aucun `(i)`. C'est ce qui
   * permet d'en mettre sur les quatre sans transformer la ligne d'indicateurs en sapin de
   * Noël. Le texte y est une *annotation* — rien d'indispensable ne doit y vivre, un
   * appareil tactile ne le lira pas.
   */
  readonly kpiTiles = computed<KpiTile[]>(() => {
    const s = this.summary();
    if (!s) return [];
    this.translate.currentLang();
    const money = (v: number) => this.total(v, s);
    const t = (k: string, p?: object) => this.translate.instant(k, p);

    return [
      {
        // Le plus urgent en premier : ce qui est déjà exigible et pas encaissé.
        label: 'TREASURY.KPI.OVERDUE_IN',
        value: money(s.creancesEchues),
        delta: { value: t('TREASURY.KPI.OVERDUE_OUT_DELTA', { amount: money(s.engagementsEchus) }), direction: 'down' },
        options: {
          icon: 'error', iconColor: 'text-danger', iconBg: 'bg-danger/10',
          valueColor: 'text-danger', deltaColor: 'text-on-surface-variant',
          helpTitle: t('TREASURY.KPI.OVERDUE_IN'),
          help:      t('TREASURY.HELP.OVERDUE_IN', { n: s.lookbackJours }),
        },
      },
      {
        label: 'TREASURY.KPI.EXPECTED_IN',
        value: money(s.creancesAVenir),
        delta: { value: t('TREASURY.KPI.NET_DELTA', { amount: money(s.netHorizon) }), direction: s.netHorizon < 0 ? 'down' : 'up' },
        options: {
          icon: 'trending_up', iconColor: 'text-teal', iconBg: 'bg-teal/10',
          deltaColor: 'text-on-surface-variant',
          helpTitle: t('TREASURY.KPI.EXPECTED_IN'),
          help:      t('TREASURY.HELP.EXPECTED_IN'),
        },
      },
      {
        label: 'TREASURY.KPI.EXPECTED_OUT',
        value: money(s.engagementsAVenir),
        delta: { value: t('TREASURY.KPI.COLLECTED_DELTA', { amount: money(s.encaisseRecent) }), direction: 'neutral' },
        options: {
          icon: 'trending_down', iconColor: 'text-warning', iconBg: 'bg-warning/10',
          deltaColor: 'text-on-surface-variant',
          helpTitle: t('TREASURY.KPI.EXPECTED_OUT'),
          help:      t('TREASURY.HELP.EXPECTED_OUT'),
        },
      },
      {
        // La tuile qui justifie la page : le creux, et quand il tombe.
        label: 'TREASURY.KPI.LOW_POINT',
        value: money(s.pointBasCumule),
        delta: s.pointBasPeriode
          ? { value: this.periodLabel(s.pointBasPeriode), direction: s.pointBasCumule < 0 ? 'down' : 'up' }
          : null,
        // `monitoring` (une courbe avec son creux) et non `savings`, dont le glyphe est
        // une tirelire : la tuile ne parle pas d'épargne mais du point le plus bas d'une
        // projection. Ni `trending_down`, déjà porté par la tuile des décaissements, ni
        // `south`, qui marque déjà la ligne du creux dans le tableau — trois endroits
        // avec la même flèche ne distinguent plus rien.
        //
        // `helpPlacement: 'top'` sur cette seule tuile : elle est la dernière de la
        // ligne et le panneau par défaut s'ouvre vers le bas, par-dessus les graphiques.
        options: s.pointBasCumule < 0
          ? {
              icon: 'warning', iconColor: 'text-danger', iconBg: 'bg-danger/10',
              valueColor: 'text-danger', deltaColor: 'text-danger',
              helpTitle: t('TREASURY.KPI.LOW_POINT'), help: t('TREASURY.HELP.LOW_POINT'),
            }
          : {
              icon: 'monitoring', iconColor: 'text-primary', iconBg: 'bg-primary/10',
              deltaColor: 'text-on-surface-variant',
              helpTitle: t('TREASURY.KPI.LOW_POINT'), help: t('TREASURY.HELP.LOW_POINT'),
            },
      },
    ];
  });

  // ═══ Graphiques ═══════════════════════════════════════════════════════════

  /** Seaux mensuels seuls : le seau « échu » n'a pas de place sur un axe de temps. */
  private readonly monthlyBuckets = computed<TreasuryBucket[]>(() =>
    (this.summary()?.buckets ?? []).filter(b => !b.overdue));

  /**
   * Échelle commune aux deux graphiques. Sans elle, un mois à 12 k€ de sorties et un
   * mois à 300 k€ d'entrées dessineraient deux barres de même hauteur.
   */
  private readonly chartMax = computed(() => {
    const values = this.monthlyBuckets().flatMap(b => [b.encaissements, b.decaissements]);
    return Math.max(1, ...values);
  });

  readonly inflowBars = computed<BarChartBar[]>(() =>
    this.monthlyBuckets().map((b, i) => ({
      label:      this.shortPeriodLabel(b.periodKey),
      value:      b.encaissements,
      valueLabel: this.total(b.encaissements, this.summary() ?? { devise: this.devise() }),
      highlight:  i === 0,
    })));

  readonly outflowBars = computed<BarChartBar[]>(() =>
    this.monthlyBuckets().map((b, i) => ({
      label:      this.shortPeriodLabel(b.periodKey),
      value:      b.decaissements,
      valueLabel: this.total(b.decaissements, this.summary() ?? { devise: this.devise() }),
      highlight:  i === 0,
    })));

  readonly inflowChartOptions = computed<BarChartOptions>(() => {
    this.translate.currentLang();
    return {
      variant:      'teal',
      height:       '180px',
      max:          this.chartMax(),
      emptyMessage: this.translate.instant('TREASURY.CHART.EMPTY'),
      ariaLabel:    this.translate.instant('TREASURY.CHART.IN_ARIA'),
    };
  });

  readonly outflowChartOptions = computed<BarChartOptions>(() => {
    this.translate.currentLang();
    return {
      variant:      'warning',
      height:       '180px',
      max:          this.chartMax(),
      emptyMessage: this.translate.instant('TREASURY.CHART.EMPTY'),
      ariaLabel:    this.translate.instant('TREASURY.CHART.OUT_ARIA'),
    };
  });

  // ═══ Tableau de projection ════════════════════════════════════════════════

  readonly bucketColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Plus de colonne « Jalons » : elle affichait « — » sur toutes les lignes depuis
    // toujours, faute d'échéancier dans le modèle (V46). Une colonne vide en permanence
    // se lit comme une panne de la page.
    // `align: 'right'` sur les quatre colonnes de montants, y compris les deux `custom`.
    // La lib ne centre ni n'aligne rien d'office : `align` non renseigné retombe sur
    // `text-left`, pour l'en-tête comme pour la cellule. Les gabarits projetés de `net`
    // et `cumul` forçaient déjà leur texte à droite de leur côté, donc l'en-tête restait
    // seul à gauche au-dessus de chiffres alignés à droite.
    //
    // Tri local (l'horizon arrive entier, sans pagination), sur les montants bruts. Le
    // cumulé de chaque ligne reste celui de la projection chronologique : il ne se recalcule
    // pas quand on trie sur une autre colonne.
    const b = (row: TableRow) => row['_bucket'] as TreasuryBucket;
    return [
      { key: 'period', label: t('TREASURY.TABLE.PERIOD'), type: 'custom', sortable: true,
        sortAccessor: row => b(row).periodKey },
      { key: 'in',     label: t('TREASURY.TABLE.IN'),     type: 'text',   align: 'right', sortable: true,
        sortAccessor: row => b(row).encaissements },
      { key: 'out',    label: t('TREASURY.TABLE.OUT'),    type: 'text',   align: 'right', sortable: true,
        sortAccessor: row => b(row).decaissements },
      { key: 'net',    label: t('TREASURY.TABLE.NET'),    type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => b(row).net },
      { key: 'cumul',  label: t('TREASURY.TABLE.CUMUL'),  type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => b(row).cumule },
    ];
  });

  readonly bucketRows = computed<TableRow[]>(() => {
    const s = this.summary();
    if (!s) return [];
    this.translate.currentLang();
    const money = (v: number) => this.total(v, s);

    return s.buckets.map(b => ({
      id:         b.periodKey,
      _bucket:    b,
      // Rendus par les gabarits projetés : la période porte un marqueur « échu », et le
      // net comme le cumulé sont signés — une valeur négative doit se voir.
      _period:    b.overdue ? this.translate.instant('TREASURY.TABLE.OVERDUE_ROW') : this.periodLabel(b.periodKey),
      _overdue:   b.overdue,
      _lowPoint:  b.periodKey === s.pointBasPeriode,
      in:         b.encaissements ? money(b.encaissements) : '—',
      out:        b.decaissements ? money(b.decaissements) : '—',
      _net:       money(b.net),
      _netSign:   Math.sign(b.net),
      _cumul:     money(b.cumule),
      _cumulSign: Math.sign(b.cumule),
    }));
  });

  /**
   * Recherche de la barre au-dessus de la projection — filtre local (horizon entier).
   * Les accesseurs de tri lisent les montants bruts : la recherche lit le texte affiché
   * (« août 2026 », montants formatés).
   */
  readonly bucketSearch = signal('');
  readonly filteredBucketRows = computed(() => {
    const shown: Record<string, string> = { period: '_period', net: '_net', cumul: '_cumul' };
    const columns = this.bucketColumns().map((c): TableColumn => {
      const key = shown[c.key];
      return { ...c, sortAccessor: key ? row => row[key] as string : undefined };
    });
    const f = this.bucketFilter();
    const rows = this.bucketRows().filter(row => {
      const b = row['_bucket'] as TreasuryBucket;
      if (f.net === 'POS' && !(b.net > 0)) return false;
      if (f.net === 'NEG' && !(b.net < 0)) return false;
      if (f.hideEmpty && !b.encaissements && !b.decaissements) return false;
      return true;
    });
    return searchTableRows(rows, columns, this.bucketSearch());
  });

  // ── Filtres du tableau de projection ──────────────────────────────────────
  //
  // Locaux, comme la recherche : l'horizon arrive entier. Le cumulé d'une ligne reste
  // celui de la projection complète — masquer un mois ne le recalcule pas.

  readonly bucketFilter = signal<TreasuryBucketFilter>(EMPTY_BUCKET_FILTER);

  readonly bucketFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { name: 'net', label: t('TREASURY.FILTER.NET'), type: 'select', placeholder: t('TREASURY.FILTER.ALL'),
        options: [
          { value: 'POS', label: t('TREASURY.FILTER.NET_POS') },
          { value: 'NEG', label: t('TREASURY.FILTER.NET_NEG') },
        ] },
      { name: 'hideEmpty', label: t('TREASURY.FILTER.HIDE_EMPTY'), type: 'checkbox' },
    ];
  });

  readonly bucketFilterConfig = computed<SearchToolbarFilterConfig>(() => {
    const f = this.bucketFilter();
    return this.filterPanel({ net: f.net, hideEmpty: f.hideEmpty });
  });

  applyBucketFilters(r: FilterResult): void {
    this.bucketFilter.set({
      net:       ((r['net'] as string | null) ?? '') as TreasuryBucketFilter['net'],
      hideEmpty: r['hideEmpty'] === true,
    });
  }

  /** Libellés du panneau « Filtres », communs aux trois tableaux. */
  private filterPanel(initialValues: FilterResult): SearchToolbarFilterConfig {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      title:              t('TREASURY.FILTER.PANEL_TITLE'),
      applyLabel:         t('TREASURY.FILTER.APPLY'),
      cancelLabel:        t('TREASURY.FILTER.CANCEL'),
      resetLabel:         t('TREASURY.FILTER.RESET'),
      triggerLabel:       t('TREASURY.FILTER.FILTERS'),
      clearAllLabel:      t('TREASURY.FILTER.CLEAR_ALL'),
      removeFilterLabel:  t('TREASURY.FILTER.REMOVE'),
      activeFiltersLabel: t('TREASURY.FILTER.ACTIVE'),
      locale:             this.locale(),
      initialValues,
    };
  }

  readonly bucketConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    false,
      loading:      this.reloading(),
      skeletonRows: this.horizon() + 1,
      emptyMessage: this.translate.instant('TREASURY.TABLE.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  // ═══ Principaux flux ══════════════════════════════════════════════════════

  readonly flowColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const f = (row: TableRow) => row['_flow'] as TreasuryFlow;
    return [
      { key: 'tiers',  label: t('TREASURY.FLOWS.COUNTERPARTY'), type: 'custom', sortable: true,
        sortAccessor: row => row['_tiers'] as string },
      { key: 'due',    label: t('TREASURY.FLOWS.DUE'),          type: 'custom', sortable: true,
        sortAccessor: row => f(row).dateEcheance },
      { key: 'amount', label: t('TREASURY.FLOWS.AMOUNT'),       type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => f(row).montant },
    ];
  });

  /**
   * Tri d'en-tête des deux tableaux de flux. Ils sont paginés ici, côté client : le tri
   * porte sur tous les flux AVANT la découpe (`sortTableRows`), et leur config passe
   * `manualSort` pour que la lib ne retrie pas la seule page affichée.
   */
  readonly inflowSort  = signal<TableSort | null>(null);
  readonly outflowSort = signal<TableSort | null>(null);

  onInflowSort(event: Parameters<typeof toTableSort>[0]): void {
    this.inflowSort.set(toTableSort(event));
    this.inflowPage.set(0);
  }

  onOutflowSort(event: Parameters<typeof toTableSort>[0]): void {
    this.outflowSort.set(toTableSort(event));
    this.outflowPage.set(0);
  }

  // ── Pagination ────────────────────────────────────────────────────────────
  //
  // Côté client : la page charge déjà tous les flux en un appel (c'est la raison d'être
  // de l'endpoint unique), donc paginer côté serveur voudrait dire redemander ce qu'on a
  // déjà. Le backend ne tronque plus à huit lignes — huit suffisaient à illustrer, pas à
  // vérifier un total ni à retrouver une facture.

  readonly inflowPage  = signal(0);
  readonly outflowPage = signal(0);
  readonly flowPageSize = signal(10);

  private readonly allInflows  = computed(() => this.summary()?.topEncaissements ?? []);
  private readonly allOutflows = computed(() => this.summary()?.topDecaissements ?? []);

  // ── Recherche ─────────────────────────────────────────────────────────────
  //
  // Locale, AVANT tri et découpe : la pagination compte les flux trouvés, et une
  // nouvelle recherche revient en première page.

  readonly inflowSearch  = signal('');
  readonly outflowSearch = signal('');

  onInflowSearch(q: string): void {
    this.inflowSearch.set(q);
    this.inflowPage.set(0);
  }

  onOutflowSearch(q: string): void {
    this.outflowSearch.set(q);
    this.outflowPage.set(0);
  }

  /** Colonnes de recherche : le texte affiché par les gabarits, pas les valeurs de tri. */
  private readonly flowSearchColumns = computed(() => {
    const shown: Record<string, (row: TableRow) => string> = {
      tiers:  row => `${row['_tiers']} ${row['_label']}`,
      due:    row => row['_due'] as string,
      amount: row => `${row['amount']} ${row['_origin'] ?? ''}`,
    };
    return this.flowColumns().map((c): TableColumn => ({ ...c, sortAccessor: shown[c.key] }));
  });

  private readonly filteredInflows = computed(() => {
    const f = this.inflowFilter();
    return searchTableRows(this.toFlowRows(this.allInflows().filter(x => this.matchesFlow(x, f))),
      this.flowSearchColumns(), this.inflowSearch());
  });
  private readonly filteredOutflows = computed(() => {
    const f = this.outflowFilter();
    return searchTableRows(this.toFlowRows(this.allOutflows().filter(x => this.matchesFlow(x, f))),
      this.flowSearchColumns(), this.outflowSearch());
  });

  // ── Filtres des tableaux de flux ──────────────────────────────────────────
  //
  // Locaux, appliqués AVANT recherche, tri et découpe ; un nouveau filtre revient en
  // première page. Les tiers proposés sont ceux du tableau concerné.

  readonly inflowFilter  = signal<TreasuryFlowFilter>(EMPTY_FLOW_FILTER);
  readonly outflowFilter = signal<TreasuryFlowFilter>(EMPTY_FLOW_FILTER);

  readonly inflowFilterFields  = computed(() => this.flowFilterFields(this.allInflows()));
  readonly outflowFilterFields = computed(() => this.flowFilterFields(this.allOutflows()));

  readonly inflowFilterConfig  = computed(() => this.filterPanel(this.flowInitialValues(this.inflowFilter())));
  readonly outflowFilterConfig = computed(() => this.filterPanel(this.flowInitialValues(this.outflowFilter())));

  applyInflowFilters(r: FilterResult): void {
    this.inflowFilter.set(this.toFlowFilter(r));
    this.inflowPage.set(0);
  }

  applyOutflowFilters(r: FilterResult): void {
    this.outflowFilter.set(this.toFlowFilter(r));
    this.outflowPage.set(0);
  }

  private flowFilterFields(flows: TreasuryFlow[]): FilterField[] {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const tiers = [...new Set(flows.map(f => f.tiers).filter((v): v is string => !!v))]
      .sort((a, b) => a.localeCompare(b, this.locale()));
    return [
      { name: 'tiers', label: t('TREASURY.FLOWS.COUNTERPARTY'), type: 'select', searchable: true,
        placeholder: t('TREASURY.FILTER.ALL'), options: tiers.map(v => ({ value: v, label: v })) },
      { name: 'dates', label: t('TREASURY.FILTER.DUE_PERIOD'), type: 'daterange',
        placeholder: t('TREASURY.FILTER.DATE_PH') },
      { name: 'overdueOnly', label: t('TREASURY.FILTER.OVERDUE_ONLY'), type: 'checkbox' },
    ];
  }

  private flowInitialValues(f: TreasuryFlowFilter): FilterResult {
    return { tiers: f.tiers, dates: f.dates, overdueOnly: f.overdueOnly };
  }

  private toFlowFilter(r: FilterResult): TreasuryFlowFilter {
    const dates = r['dates'];
    return {
      tiers:       (r['tiers'] as string | null) ?? '',
      dates:       Array.isArray(dates) && dates.length ? (dates as Date[]) : null,
      overdueOnly: r['overdueOnly'] === true,
    };
  }

  /**
   * Comparaison en date locale (`yyyy-MM-dd`) : passer la borne par `toISOString()`
   * la décalerait d'un jour à l'est de Greenwich.
   */
  private matchesFlow(flow: TreasuryFlow, f: TreasuryFlowFilter): boolean {
    if (f.tiers && flow.tiers !== f.tiers) return false;
    if (f.overdueOnly && !(flow.joursRetard > 0)) return false;
    if (f.dates) {
      const [from, to] = f.dates;
      const due = flow.dateEcheance?.slice(0, 10);
      if (!due) return false;
      if (from && due < this.localYmd(from)) return false;
      if (to && due > this.localYmd(to)) return false;
    }
    return true;
  }

  private localYmd(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  readonly inflowTotalPages  = computed(() => this.pageCount(this.filteredInflows().length));
  readonly outflowTotalPages = computed(() => this.pageCount(this.filteredOutflows().length));
  readonly inflowTotal  = computed(() => this.filteredInflows().length);
  readonly outflowTotal = computed(() => this.filteredOutflows().length);

  readonly inflowRows  = computed<TableRow[]>(() =>
    this.slice(sortTableRows(this.filteredInflows(), this.flowColumns(), this.inflowSort()),
      this.inflowPage()));

  readonly outflowRows = computed<TableRow[]>(() =>
    this.slice(sortTableRows(this.filteredOutflows(), this.flowColumns(), this.outflowSort()),
      this.outflowPage()));

  private pageCount(total: number): number {
    return Math.max(1, Math.ceil(total / this.flowPageSize()));
  }

  private slice<T>(flows: T[], page: number): T[] {
    const size = this.flowPageSize();
    return flows.slice(page * size, page * size + size);
  }

  goToInflowPage(p: number):  void { this.inflowPage.set(p); }
  goToOutflowPage(p: number): void { this.outflowPage.set(p); }

  /**
   * `daf-pagination` n'émet jamais `pageChange` en même temps que `pageSizeChange`
   * (UI-PLAYBOOK §7) : c'est à la page de revenir en tête, sinon on reste sur une page
   * qui n'existe plus après agrandissement.
   */
  onFlowPageSize(size: number): void {
    this.flowPageSize.set(size);
    this.inflowPage.set(0);
    this.outflowPage.set(0);
  }

  private toFlowRows(flows: TreasuryFlow[]): TableRow[] {
    const s = this.summary();
    if (!s) return [];
    this.translate.currentLang();
    return flows.map(f => ({
      id:        `${f.source}-${f.id}`,
      _flow:     f,
      _tiers:    f.tiers || '—',
      _label:    f.libelle || f.reference || '—',
      _due:      this.formatDate(f.dateEcheance),
      _late:     f.joursRetard,
      amount:    this.currency.transform(f.montant, f.devise || s.devise),
      // Le montant d'origine n'est montré que s'il a réellement été converti — sinon
      // chaque ligne répéterait sa propre valeur sous elle-même.
      _origin:   this.originLabel(f),
      _source:   f.source,
      _id:       f.id,
    }));
  }

  /** `"12 000,00 TND"` quand la ligne a été convertie, `null` quand elle était déjà en EUR. */
  private originLabel(f: TreasuryFlow): string | null {
    if (!f.deviseOrigine || !f.montantOrigine) return null;
    if (f.deviseOrigine === (f.devise ?? this.currencyContext.defaultCurrency() ?? 'EUR')) return null;
    return `${f.montantOrigine.toLocaleString(this.locale(), { maximumFractionDigits: 3 })} ${f.deviseOrigine}`;
  }

  readonly inflowFlowConfig = computed<TableConfig>(() => ({
    ...this.flowConfig('TREASURY.FLOWS.TOP_IN', 'TREASURY.FLOWS.EMPTY_IN'),
    ...delegatedSort(untracked(this.inflowSort)),
  }));

  readonly outflowFlowConfig = computed<TableConfig>(() => ({
    ...this.flowConfig('TREASURY.FLOWS.TOP_OUT', 'TREASURY.FLOWS.EMPTY_OUT'),
    ...delegatedSort(untracked(this.outflowSort)),
  }));

  /**
   * `showHeader: true` **avec** un `title` — l'exception à UI-PLAYBOOK §6b règle 2, qui
   * proscrit la barre de titre de la table parce qu'elle se rend vide (`title ?? ''`)
   * au-dessus des lignes. Ici les deux tables sont côte à côte et doivent se distinguer ;
   * la barre porte donc un vrai libellé, et le `<h3>` qu'elle rend ne dispute pas son
   * `h1` au `daf-page-header`. C'est ce qui a permis de supprimer le `daf-section-card`
   * qui doublait la bordure de la table (§6b règle 1).
   *
   * `skeletonRows` suit la taille de page : le squelette a exactement la hauteur du
   * tableau qu'il remplace, donc un changement d'horizon ne fait pas sauter la page.
   */
  private flowConfig(titleKey: string, emptyKey: string): TableConfig {
    this.translate.currentLang();
    return {
      title:        this.translate.instant(titleKey),
      showHeader:   true,
      hoverable:    true,
      loading:      this.reloading(),
      skeletonRows: this.flowPageSize(),
      emptyMessage: this.translate.instant(emptyKey),
      ...tableTools(this.translate),
    };
  }

  /**
   * Seules les factures ont une fiche à ouvrir — une ligne de coût n'en a pas ici.
   * `from=tresorerie` : le fil d'Ariane de la fiche ramène alors ici, et non à la liste du
   * Recouvrement — c'est ce retour qui retrouve la page telle qu'on l'a laissée.
   */
  onFlowClick(row: TableRow): void {
    if (row['_source'] !== 'INVOICE') return;
    this.router.navigate(['../recouvrement', row['_id']],
      { relativeTo: this.route, queryParams: { from: 'tresorerie' } });
  }

  // ═══ Mémoire de la page ═══════════════════════════════════════════════════

  private readonly pageState = inject(TreasuryDashboardStateService);

  /**
   * Chaque changement d'horizon, de recherche, de filtre, de tri ou de page est mémorisé, pour que le
   * retour depuis la fiche d'une facture retrouve la page telle qu'on l'a quittée. Le tri
   * du tableau de projection, fait par la lib elle-même, n'en fait pas partie. Le premier
   * passage a lieu après `ngOnInit`, donc après la restauration.
   */
  private readonly persistState = effect(() => {
    this.pageState.save({
      horizon:       this.horizon(),
      bucketSearch:  this.bucketSearch(),
      inflowSearch:  this.inflowSearch(),
      outflowSearch: this.outflowSearch(),
      inflowSort:    this.inflowSort(),
      outflowSort:   this.outflowSort(),
      inflowPage:    this.inflowPage(),
      outflowPage:   this.outflowPage(),
      flowPageSize:  this.flowPageSize(),
      bucketFilter:  this.bucketFilter(),
      inflowFilter:  this.inflowFilter(),
      outflowFilter: this.outflowFilter(),
    });
  });

  /**
   * Avant le premier chargement : l'horizon décide de la requête, et les tableaux de flux
   * ne lisent leur tri (`delegatedSort`) qu'à leur création.
   */
  private restoreState(): void {
    const s = this.pageState.restore();
    if (!s) return;
    this.horizon.set(s.horizon);
    this.bucketSearch.set(s.bucketSearch);
    this.inflowSearch.set(s.inflowSearch);
    this.outflowSearch.set(s.outflowSearch);
    this.inflowSort.set(s.inflowSort);
    this.outflowSort.set(s.outflowSort);
    this.inflowPage.set(s.inflowPage);
    this.outflowPage.set(s.outflowPage);
    this.flowPageSize.set(s.flowPageSize);
    this.bucketFilter.set(s.bucketFilter ?? EMPTY_BUCKET_FILTER);
    this.inflowFilter.set(s.inflowFilter ?? EMPTY_FLOW_FILTER);
    this.outflowFilter.set(s.outflowFilter ?? EMPTY_FLOW_FILTER);
  }

  // ═══ Chargement ═══════════════════════════════════════════════════════════

  ngOnInit(): void {
    this.restoreState();
    this.load();
  }

  load(): void {
    this.reloading.set(true);
    this.error.set(null);
    const currency = this.displaySvc.selectedCurrency();
    this.summaryCurrencyAsked = currency;
    this.svc.getSummary(this.horizon(), currency).subscribe({
      next: s => {
        if (currency !== this.summaryCurrencyAsked) return;
        this.summary.set(s);
        // Pages restaurées devenues hors limites (factures soldées entre-temps) : on
        // retombe sur la dernière page qui existe plutôt que sur une page vide.
        this.inflowPage.update(p => Math.min(p, this.inflowTotalPages() - 1));
        this.outflowPage.update(p => Math.min(p, this.outflowTotalPages() - 1));
        this.reloading.set(false);
        this.firstLoad.set(false);
      },
      error: () => {
        this.error.set(this.translate.instant('TREASURY.ERROR_LOAD'));
        this.reloading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  // ═══ Libellés ═════════════════════════════════════════════════════════════

  /** `"2026-08"` → `"août 2026"`. */
  periodLabel(periodKey: string): string {
    const [year, month] = periodKey.split('-').map(Number);
    if (!year || !month) return periodKey;
    return new Date(year, month - 1, 1)
      .toLocaleDateString(this.locale(), { month: 'long', year: 'numeric' });
  }

  /** `"2026-08"` → `"août"` — l'axe d'un graphique n'a pas la place pour l'année. */
  shortPeriodLabel(periodKey: string): string {
    const [year, month] = periodKey.split('-').map(Number);
    if (!year || !month) return periodKey;
    return new Date(year, month - 1, 1).toLocaleDateString(this.locale(), { month: 'short' });
  }

  formatDate(d: string | null): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString(this.locale(), { day: '2-digit', month: 'short', year: 'numeric' });
  }

  private locale(): string {
    return this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
  }
}
