import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, untracked,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BarChartComponent, ButtonComponent, ChipGroupComponent, FormFieldComponent, ModalService, SectionCardComponent,
  SelectComponent, SkeletonComponent,
} from '@khalilrebhiitec/daf360';
import type { BarChartLegendItem, BarChartOptions, ChipOption, SelectOption } from '@khalilrebhiitec/daf360';

import { McrService } from './mcr.service';
import type { McrGranularity, McrOverviewDto, McrSnapshotDto } from './mcr.model';
import { McrWipComparisonComponent } from './mcr-wip-comparison.component';
import {
  deltaIcon, deltaToneClass, defaultTrendRange, formatRatio, formatRatioDelta, formatRatioTick, mcrCardActions,
  mcrChartVariant, mcrDelta, mcrDriftBadge, mcrDriftState, mcrEntityIds, mcrTrendBars, thresholdChanged, trendRangeError,
  trendRangeIncluding,
} from './mcr.logic';
import type { McrDateRange, McrDelta } from './mcr.logic';
import { formatNativeAmount, serverMessage } from '../recouvrement-format';
import { formatDate } from '../payments-display';
import { periodLabel } from '../recouvrement-provisions/provision.logic';
import { AffaireService } from '../../affaires/affaire.service';
import type { PaysRefDto } from '../../affaires/affaire.model';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';

/**
 * Carte « Missing Cash Ratio » (F.06 phase 2, WP2F.1) — tableau de bord du recouvrement et vue
 * Indicateurs. Lecture FACT_VIEW_RECOUVREMENT_KPI (l'hôte ne l'affiche qu'avec elle).
 *
 * - Valeur courante (formule du classeur P&L), écart avec une semaine et un mois avant, badge de
 *   dérive (jugé par le serveur), mention « approché » quand le WIP et le GR1 viennent du dernier
 *   mois clôturé ; le détail du calcul (et la formule de la spécification, gardée pour comparaison)
 *   se déplie.
 * - Tendance (`daf-bar-chart` de la lib, pas de bibliothèque de graphiques) : période, quotidien /
 *   hebdomadaire, ligne de seuil, barres au-dessus du seuil en rouge.
 * - Entité : celle de l'hôte (`paysId`) ; un sélecteur pour qui en a plusieurs (`entitySelect`).
 * - Sans instantané : état vide, et « Calculer maintenant » pour FACT_MANAGE_RECOUVREMENT_SETTINGS.
 * - `focusDate` (lien d'une alerte MCR_DRIFT) : la tendance inclut ce jour et la carte défile à l'écran.
 */
@Component({
  selector: 'app-mcr-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslatePipe, SectionCardComponent, SkeletonComponent, ButtonComponent, SelectComponent, FormFieldComponent,
    ChipGroupComponent, BarChartComponent, McrWipComparisonComponent,
  ],
  host: { class: 'block scroll-mt-4', id: 'mcr' },
  templateUrl: './mcr-card.component.html',
})
export class McrCardComponent {
  private readonly svc        = inject(McrService);
  private readonly translate  = inject(TranslateService);
  private readonly toast      = inject(ToastService);
  private readonly modals     = inject(ModalService);
  private readonly userStore  = inject(UserStore);
  private readonly header     = inject(HeaderPaysService);
  private readonly host       = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly arx        = toSignal(inject(AffaireService).getArxEntities(), { initialValue: [] as PaysRefDto[] });

  /** Entité de l'hôte (id FINANCE) ; null = celle de l'utilisateur (serveur). */
  readonly paysId       = input<number | null>(null);
  /** Sélecteur d'entité dans la carte (faux quand l'hôte a déjà le sien). */
  readonly entitySelect = input(true);
  /** Jour d'une alerte ouverte depuis une notification (`AAAA-MM-JJ`). */
  readonly focusDate    = input<string | null>(null);

  /** Entité choisie dans la carte ; null = celle de l'hôte. */
  private readonly picked = signal<number | null>(null);
  readonly effectivePaysId = computed(() => this.picked() ?? this.paysId());

  readonly overview  = signal<McrOverviewDto | null>(null);
  readonly loading   = signal(true);
  readonly forbidden = signal(false);
  readonly error     = signal<string | null>(null);
  readonly running   = signal(false);

  readonly range       = signal<McrDateRange>(defaultTrendRange(new Date()));
  readonly granularity = signal<McrGranularity>('DAILY');
  readonly points      = signal<McrSnapshotDto[]>([]);
  readonly trendLoading = signal(false);
  readonly trendError   = signal<string | null>(null);
  readonly rangeError   = computed(() => trendRangeError(this.range().from, this.range().to));

  private seq = 0;
  private trendSeq = 0;
  private scrolledFor: string | null = null;

  /** Entité (ou jour ciblé) de l'hôte changé : la sélection locale tombe, tout est rechargé. */
  private readonly followHost = effect(() => {
    this.paysId();
    const focus = this.focusDate();
    untracked(() => {
      this.picked.set(null);
      if (focus) this.range.set(trendRangeIncluding(this.range(), focus));
      this.load();
    });
  });

  // ── Chargement ────────────────────────────────────────────────────────────

  load(): void {
    const paysId = this.effectivePaysId();
    const key = ++this.seq;
    this.loading.set(true);
    this.error.set(null);
    this.forbidden.set(false);
    this.svc.overview(paysId).subscribe({
      next: o => {
        if (key !== this.seq) return;
        this.overview.set(o ?? null);
        this.loading.set(false);
        if (o?.current) this.loadTrend();
        else this.points.set([]);
        this.scrollIfFocused();
      },
      error: err => {
        if (key !== this.seq) return;
        this.overview.set(null);
        this.points.set([]);
        this.loading.set(false);
        if (err instanceof HttpErrorResponse && err.status === 403) this.forbidden.set(true);
        else this.error.set(serverMessage(err, this.t('RECOUVREMENT.MCR.LOAD_ERROR')));
      },
    });
  }

  loadTrend(): void {
    if (this.rangeError()) return;
    const paysId = this.overview()?.paysId ?? this.effectivePaysId();
    const { from, to } = this.range();
    const key = ++this.trendSeq;
    this.trendLoading.set(true);
    this.trendError.set(null);
    this.svc.trend(paysId, from, to, this.granularity()).subscribe({
      next: list => {
        if (key !== this.trendSeq) return;
        this.points.set(list ?? []);
        this.trendLoading.set(false);
      },
      error: err => {
        if (key !== this.trendSeq) return;
        this.points.set([]);
        this.trendLoading.set(false);
        this.trendError.set(serverMessage(err, this.t('RECOUVREMENT.MCR.TREND.LOAD_ERROR')));
      },
    });
  }

  /** Lien d'une alerte : la carte vient à l'écran une fois par jour ciblé. */
  private scrollIfFocused(): void {
    const focus = this.focusDate();
    if (!focus || this.scrolledFor === focus) return;
    this.scrolledFor = focus;
    setTimeout(() => this.host.nativeElement.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  }

  // ── Entité ────────────────────────────────────────────────────────────────

  readonly entityOptions = computed<SelectOption[]>(() => {
    if (!this.entitySelect()) return [];
    const en = this.translate.currentLang() === 'en';
    const byId = new Map(this.arx().map(p => [p.id, p] as const));
    return mcrEntityIds(this.arx().map(p => p.id), this.header.paysList(), this.header.headerPaysIds())
      .map(id => byId.get(id))
      .filter((p): p is PaysRefDto => !!p)
      .map(p => ({ value: String(p.id), label: `${(en && p.englishLabel) || p.frenchLabel} (${p.isoCode})` }));
  });

  /** L'entité montrée : celle choisie, sinon celle que le serveur a résolue. */
  readonly shownPaysId = computed(() => this.effectivePaysId() ?? this.overview()?.paysId ?? null);

  readonly entityLabel = computed(() => {
    const id = this.overview()?.paysId ?? this.effectivePaysId();
    const p = this.arx().find(x => x.id === id);
    if (!p) return '';
    const en = this.translate.currentLang() === 'en';
    return `${(en && p.englishLabel) || p.frenchLabel} (${p.isoCode})`;
  });

  onEntityChange(values: string[]): void {
    const id = Number(values[values.length - 1]);
    if (!Number.isInteger(id) || id <= 0 || id === this.shownPaysId()) return;
    this.picked.set(id);
    this.load();
  }

  // ── Valeur courante ───────────────────────────────────────────────────────

  readonly current = computed(() => this.overview()?.current ?? null);
  readonly actions = computed(() => {
    this.userStore.permissions();
    return mcrCardActions(c => this.userStore.hasPermission(c), !!this.current());
  });

  readonly ratioText = computed(() => formatRatio(this.current()?.ratio, this.translate.currentLang()));
  readonly badge     = computed(() => mcrDriftBadge(mcrDriftState(this.current())));

  readonly asOf = computed(() => {
    const c = this.current();
    if (!c) return '';
    const lang = this.translate.currentLang();
    return c.driftThreshold != null
      ? this.t('RECOUVREMENT.MCR.AS_OF_THRESHOLD', { date: formatDate(c.snapshotDate, lang), threshold: formatRatio(c.driftThreshold, lang) })
      : this.t('RECOUVREMENT.MCR.AS_OF', { date: formatDate(c.snapshotDate, lang) });
  });

  /** Le seuil a changé depuis le calcul : le badge suivra au prochain calcul. */
  readonly thresholdHint = computed(() => {
    const c = this.current();
    const now = this.overview()?.driftThreshold ?? null;
    if (!thresholdChanged(c, now)) return '';
    const lang = this.translate.currentLang();
    return this.t('RECOUVREMENT.MCR.THRESHOLD_CHANGED', {
      threshold: now == null ? this.t('RECOUVREMENT.MCR.THRESHOLD_NONE') : formatRatio(now, lang),
    });
  });

  readonly approximateHint = computed(() => {
    const c = this.current();
    if (!c?.approximate) return '';
    const month = c.plReferenceMonth ? periodLabel(c.plReferenceMonth, this.translate.currentLang()) : '—';
    return this.t('RECOUVREMENT.MCR.APPROXIMATE_HINT', { month });
  });

  /**
   * Détail « Source du WIP » (F.06 phase 3) ouvert : la comparaison ne se charge qu'à l'ouverture. Le DTO de
   * l'instantané ne dit pas quelle source il a utilisée (ni s'il est retombé sur le P&L) : la mention
   * « approché » n'en parle donc pas.
   */
  readonly wipOpen = signal(false);

  onWipToggle(e: Event): void {
    this.wipOpen.set(!!(e.target as HTMLDetailsElement | null)?.open);
  }

  /** La formule de la spécification, gardée pour comparaison (discrète : infobulle et détail). */
  readonly specText = computed(() => {
    const c = this.current();
    return c ? this.t('RECOUVREMENT.MCR.SPEC_TOOLTIP', { value: formatRatio(c.ratioSpec, this.translate.currentLang()) }) : '';
  });

  readonly weekDelta  = computed(() => this.deltaView(mcrDelta(this.current(), this.overview()?.previousWeek)));
  readonly monthDelta = computed(() => this.deltaView(mcrDelta(this.current(), this.overview()?.previousMonth)));

  private deltaView(d: McrDelta) {
    const lang = this.translate.currentLang();
    return {
      has:   d.previous != null,
      ratio: d.previous ? formatRatio(d.previous.ratio, lang) : '—',
      date:  d.previous ? formatDate(d.previous.snapshotDate, lang) : '',
      delta: formatRatioDelta(d.value, lang),
      tone:  deltaToneClass(d.direction),
      icon:  deltaIcon(d.direction),
    };
  }

  /** Les composantes du calcul (lignes du classeur), dans la devise de l'entité. */
  readonly details = computed(() => {
    const c = this.current();
    if (!c) return [];
    const lang = this.translate.currentLang();
    const money = (v: number | null) => formatNativeAmount(v, c.currency, lang);
    return [
      { key: 'RECEIVABLES',    value: money(c.receivables) },
      { key: 'IC_RECEIVABLES', value: money(c.intercompanyReceivables) },
      { key: 'WIP',            value: money(c.wip) },
      { key: 'IC_WIP',         value: money(c.intercompanyWip) },
      { key: 'MISSING_CASH',   value: money(c.missingCash) },
      { key: 'AVG_GR1',        value: money(c.avgGr1) },
      { key: 'RATIO',          value: formatRatio(c.ratio, lang) },
      { key: 'RATIO_SPEC',     value: formatRatio(c.ratioSpec, lang) },
      { key: 'PL_MONTH',       value: c.plReferenceMonth ? periodLabel(c.plReferenceMonth, lang) : '—' },
    ];
  });

  // ── Tendance ──────────────────────────────────────────────────────────────

  readonly granularityOptions = computed<ChipOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'DAILY',  label: this.t('RECOUVREMENT.MCR.TREND.DAILY') },
      { value: 'WEEKLY', label: this.t('RECOUVREMENT.MCR.TREND.WEEKLY') },
    ];
  });

  readonly bars = computed(() =>
    mcrTrendBars(this.points(), this.overview()?.driftThreshold ?? null, this.granularity(), this.translate.currentLang(),
      (k, p) => this.t(k, p)));

  readonly chartOptions = computed<BarChartOptions>(() => {
    const lang = this.translate.currentLang();
    const threshold = this.overview()?.driftThreshold ?? null;
    const bars = this.bars();
    const variant = mcrChartVariant(bars);
    const legend: BarChartLegendItem[] = variant === 'danger'
      ? [{ label: this.t('RECOUVREMENT.MCR.LEGEND.ABOVE'), variant: 'danger' },
         { label: this.t('RECOUVREMENT.MCR.LEGEND.BELOW'), variant: 'neutral' }]
      : [{ label: this.t('RECOUVREMENT.MCR.LEGEND.RATIO'), variant: 'teal' }];
    if (threshold != null) {
      legend.push({ label: this.t('RECOUVREMENT.MCR.LEGEND.THRESHOLD', { value: formatRatio(threshold, lang) }), variant: 'neutral', line: true });
    }
    const { from, to } = this.range();
    return {
      height: '160px',
      variant,
      ...(threshold != null
        ? { target: threshold, targetLabel: this.t('RECOUVREMENT.MCR.LEGEND.THRESHOLD', { value: formatRatio(threshold, lang) }) }
        : {}),
      yAxis: { ticks: 4, format: (v: number) => formatRatioTick(v, lang) },
      legend,
      emptyMessage: this.t('RECOUVREMENT.MCR.TREND.EMPTY'),
      ariaLabel: this.t('RECOUVREMENT.MCR.TREND.ARIA', { from: formatDate(from, lang), to: formatDate(to, lang), n: bars.length }),
    };
  });

  onRange(which: 'from' | 'to', value: unknown): void {
    this.range.update(r => ({ ...r, [which]: typeof value === 'string' ? value : '' }));
    if (!this.rangeError()) this.loadTrend();
  }

  onGranularity(values: string[]): void {
    const g: McrGranularity = values[values.length - 1] === 'WEEKLY' ? 'WEEKLY' : 'DAILY';
    if (g === this.granularity()) return;
    this.granularity.set(g);
    this.loadTrend();
  }

  resetRange(): void {
    this.range.set(defaultTrendRange(new Date()));
    this.loadTrend();
  }

  // ── Calcul à la demande ───────────────────────────────────────────────────

  /** `POST /mcr/run` après confirmation : il peut déclencher une alerte de dérive. */
  confirmRun(): void {
    const a = this.actions();
    if (this.running() || !(a.computeNow || a.recompute)) return;
    const first = !this.current();
    this.modals.open({
      title: this.t(first ? 'RECOUVREMENT.MCR.RUN_FIRST' : 'RECOUVREMENT.MCR.RUN'),
      icon: 'calculate',
      body: this.t('RECOUVREMENT.MCR.RUN_TEXT', { entity: this.entityLabel() || '—' }),
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: this.t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: m => m.close() },
        { label: this.t(first ? 'RECOUVREMENT.MCR.RUN_FIRST' : 'RECOUVREMENT.MCR.RUN'), variant: 'primary', icon: 'calculate',
          action: m => { m.close(); this.run(); } },
      ],
    });
  }

  private run(): void {
    const paysId = this.overview()?.paysId ?? this.effectivePaysId();
    this.running.set(true);
    this.svc.run(paysId).subscribe({
      next: () => {
        this.running.set(false);
        this.toast.success(this.t('RECOUVREMENT.MCR.RUN_DONE'));
        this.load();
      },
      error: err => {
        this.running.set(false);
        this.toast.error(serverMessage(err, this.t('RECOUVREMENT.MCR.RUN_ERROR')));
      },
    });
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
