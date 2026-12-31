import { Component, DestroyRef, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, ModalService,
  PageComponent, PageHeaderComponent, PaginationComponent, SectionCardComponent, SelectComponent,
} from '@khalilrebhiitec/daf360';
import type { SelectOption, TableColumn, TableConfig, TableRow } from '@khalilrebhiitec/daf360';

import { FxRevaluationService } from './fx-revaluation.service';
import type { FxRevaluationLinesDto, FxRevaluationRunDto } from './fx-revaluation.model';
import {
  FX_NOTE_MAX, checkCloseNote, defaultFxPeriod, fxActions, fxLineView, fxMonthRows, fxPairTotalViews, fxRefusal,
  fxRunFacts, fxRunOutcomeView, fxRunStatusView, justEndedPeriod,
} from './fx-revaluation.logic';
import type { FxRefusal } from './fx-revaluation.logic';
import {
  periodLabel, pickEntity, provisionLinkFromParams, scopedEntities,
} from '../recouvrement-provisions/provision.logic';
import { receivableLabelKey } from '../recouvrement-approvals/recouvrement-case.logic';
import { pageCount } from '../recouvrement-approvals/recouvrement-approvals.logic';
import { serverMessage } from '../recouvrement-format';
import { AffaireService } from '../../affaires/affaire.service';
import type { PaysRefDto } from '../../affaires/affaire.model';
import { ClientService } from '../../clients/client.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { injectFlagEntity } from '../../../core/flag-entity';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';
import { tableTools } from '../../../shared/table-tools';

/** Ouvrir la fiche de recouvrement d'une facture (route `:id`) — même liste que l'écran des provisions. */
const DETAIL_PERMISSIONS = [
  'FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE',
  'FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD', 'FACT_APPROVE_WRITE_OFF',
];

const PAGE_SIZES = [20, 50, 100, 200];

/**
 * Réévaluation de change des créances — `/finance/recouvrement/fx-revaluation` (F.06 phase 3, WP3.5 ;
 * instantanés WP3.3 / REC-10). Lecture FACT_VIEW_FX_SNAPSHOT (garde de la route).
 *
 * - Entité : une seule à la fois — celle des drapeaux (règle `injectFlagEntity`), ou le sélecteur parmi les
 *   entités ARX accessibles (`scopedEntities`, comme les écrans de la phase 2). `?paysId=&period=` ouvre une
 *   entité et un mois.
 * - Mois : la liste des instantanés (`GET …/runs`) — statut OPEN / LOCKED, calcul, verrou (le, par, raison),
 *   créances, lignes, taux manquants ; le mois qui vient de se terminer apparaît « non calculé » tant que le
 *   passage mensuel n'a pas tourné.
 * - Mois choisi (`GET …/lines`) : en-tête, totaux par paire de devises (origine vs réévalué), lignes paginées
 *   (devise de reporting facultative). Une ligne sans taux est marquée « taux manquant », sans valeur.
 * - Gestes FACT_MANAGE_RECOUVREMENT_SETTINGS : « Calculer / Recalculer » (désactivé sur un instantané verrouillé
 *   ou un autre mois que celui qui vient de se terminer ; 409 du serveur affiché) et « Clôturer le mois »
 *   (confirmation ; note obligatoire s'il manque des taux ; `detail` du serveur affiché).
 *
 * Les montants d'origine des factures et des créances ne sont jamais modifiés : l'écran le dit en tête.
 */
@Component({
  selector: 'app-recouvrement-fx',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, SelectComponent, SectionCardComponent,
    DataTableComponent, DafCellDirective, PaginationComponent, FormFieldComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-fx.component.html',
})
export class RecouvrementFxComponent implements OnInit {
  private readonly svc        = inject(FxRevaluationService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly clientSvc  = inject(ClientService);
  private readonly header     = inject(HeaderPaysService);
  private readonly translate  = inject(TranslateService);
  private readonly toast      = inject(ToastService);
  private readonly modals     = inject(ModalService);
  private readonly userStore  = inject(UserStore);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly firstLoad = signal(true);
  readonly error     = signal<string | null>(null);
  /** Jour de référence des règles de mois (le serveur juge avec le sien). */
  readonly today     = signal(new Date());

  // ── Entité ────────────────────────────────────────────────────────────────
  private readonly arx       = signal<PaysRefDto[]>([]);
  private readonly ownPaysId = signal(0);
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  readonly paysId = signal<number | null>(null);

  readonly entities = computed(() => scopedEntities(this.arx(), this.header.headerPaysIds()));

  readonly entityOptions = computed<SelectOption[]>(() => {
    const en = this.translate.currentLang() === 'en';
    return this.entities().map(p => ({
      value: String(p.id), label: `${(en && p.englishLabel) || p.frenchLabel} (${p.isoCode})`,
    }));
  });

  /** Drapeaux changés : on passe à la nouvelle entité si elle est proposée. */
  private readonly followFlags = effect(() => {
    const preferred = this.flagEntity();
    untracked(() => {
      if (this.firstLoad() || preferred <= 0) return;
      const next = pickEntity(this.entities().map(e => e.id), preferred);
      if (next != null && next !== this.paysId() && next === preferred) this.selectEntity(next);
    });
  });

  // ── Mois ──────────────────────────────────────────────────────────────────
  readonly runs        = signal<FxRevaluationRunDto[]>([]);
  readonly runsLoading = signal(false);
  readonly period      = signal('');
  /** Mois demandé par un lien, appliqué au prochain chargement des instantanés. */
  private pendingPeriod: string | null = null;
  /** Réponses tardives ignorées (entité, mois, filtre ou page changés entre-temps). */
  private runsSeq = 0;
  private detailSeq = 0;

  readonly monthRows = computed(() => fxMonthRows(this.runs(), this.today()));

  // ── Mois choisi ───────────────────────────────────────────────────────────
  readonly detail        = signal<FxRevaluationLinesDto | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError   = signal<string | null>(null);
  readonly reportingCurrency = signal('');
  readonly page      = signal(0);
  readonly size      = signal(50);
  readonly pageSizes = PAGE_SIZES;
  readonly busy      = signal(false);

  /** L'en-tête du mois choisi : celui des lignes (le plus frais), sinon celui de la liste. */
  readonly selectedRun = computed<FxRevaluationRunDto | null>(() => {
    const p = this.period();
    const d = this.detail();
    if (d?.run && d.run.period === p) return d.run;
    return this.runs().find(r => r.period === p) ?? null;
  });

  readonly actions = computed(() => {
    this.userStore.permissions();
    return fxActions(this.selectedRun(), this.period(), c => this.userStore.hasPermission(c), this.today());
  });

  readonly canOpenDetail = computed(() => {
    this.userStore.permissions();
    return DETAIL_PERMISSIONS.some(p => this.userStore.hasPermission(p));
  });

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const link = provisionLinkFromParams(q.get('paysId'), q.get('period'));
    forkJoin({ arx: this.affaireSvc.getArxEntities(), me: this.clientSvc.getMyPays() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ arx, me }) => {
          this.arx.set(arx ?? []);
          this.ownPaysId.set(me ?? 0);
          const ids = this.entities().map(e => e.id);
          const linked = link?.paysId != null && ids.includes(link.paysId) ? link.paysId : null;
          const pick = pickEntity(ids, linked ?? (this.flagEntity() || me));
          if (pick == null) {
            this.firstLoad.set(false);
            this.error.set(this.t('RECOUVREMENT.FX.NO_ENTITY'));
            return;
          }
          this.paysId.set(pick);
          this.pendingPeriod = link?.period && (link.paysId == null || link.paysId === pick) ? link.period : null;
          this.loadRuns(true);
        },
        error: err => {
          this.firstLoad.set(false);
          this.error.set(serverMessage(err, this.t('RECOUVREMENT.FX.LOAD_ERROR')));
        },
      });
  }

  onEntityChange(values: string[]): void {
    const id = Number(values[values.length - 1]);
    if (Number.isInteger(id) && id > 0 && id !== this.paysId()) this.selectEntity(id);
  }

  private selectEntity(id: number): void {
    this.paysId.set(id);
    this.runs.set([]);
    this.detail.set(null);
    this.loadRuns(true);
  }

  /** Instantanés de l'entité ; `choose` : ouvre le mois par défaut (sinon garde le mois courant). */
  loadRuns(choose: boolean): void {
    const paysId = this.paysId();
    if (paysId == null) return;
    const key = ++this.runsSeq;
    this.today.set(new Date());
    this.error.set(null);
    this.runsLoading.set(true);
    this.svc.runs(paysId).subscribe({
      next: runs => {
        if (key !== this.runsSeq || paysId !== this.paysId()) return;
        this.runs.set(runs ?? []);
        this.runsLoading.set(false);
        // L'en-tête affiché suit tout de suite la liste fraîche (verrou posé entre-temps), sans attendre les lignes.
        const shown = this.detail()?.run?.period;
        const fresh = shown ? (runs ?? []).find(r => r.period === shown) : undefined;
        if (fresh) this.detail.update(d => (d ? { ...d, run: fresh } : d));
        if (choose || !this.period()) {
          this.period.set(defaultFxPeriod(runs ?? [], this.today(), this.pendingPeriod));
          this.pendingPeriod = null;
          this.reportingCurrency.set('');
          this.page.set(0);
        }
        this.firstLoad.set(false);
        this.loadDetail();
      },
      error: err => {
        if (key !== this.runsSeq || paysId !== this.paysId()) return;
        this.runs.set([]);
        this.detail.set(null);
        this.runsLoading.set(false);
        this.firstLoad.set(false);
        this.error.set(err instanceof HttpErrorResponse && err.status === 403
          ? this.t('RECOUVREMENT.FX.FORBIDDEN_ENTITY')
          : serverMessage(err, this.t('RECOUVREMENT.FX.LOAD_ERROR')));
      },
    });
  }

  selectMonth(period: string): void {
    if (!period || period === this.period()) return;
    this.period.set(period);
    this.reportingCurrency.set('');
    this.page.set(0);
    this.loadDetail();
  }

  /** Le mois choisi : sans instantané dans la liste, pas d'appel (état « non calculé »). */
  loadDetail(): void {
    const paysId = this.paysId();
    const period = this.period();
    const key = ++this.detailSeq;
    this.detailError.set(null);
    if (paysId == null || !period || !this.runs().some(r => r.period === period)) {
      this.detail.set(null);
      this.detailLoading.set(false);
      return;
    }
    this.detailLoading.set(true);
    this.svc.lines({
      paysId, period, reportingCurrency: this.reportingCurrency() || null, page: this.page(), size: this.size(),
    }).subscribe({
      next: d => {
        if (key !== this.detailSeq) return;
        this.detail.set(d);
        this.detailLoading.set(false);
      },
      error: err => {
        if (key !== this.detailSeq) return;
        this.detail.set(null);
        this.detailLoading.set(false);
        this.detailError.set(serverMessage(err, this.t('RECOUVREMENT.FX.LOAD_ERROR')));
      },
    });
  }

  refresh(): void {
    this.loadRuns(false);
  }

  // ── Liste des mois ────────────────────────────────────────────────────────

  readonly monthColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.t(k);
    return [
      { key: 'month',       label: t('RECOUVREMENT.FX.COL.MONTH'),       type: 'custom' },
      { key: 'status',      label: t('RECOUVREMENT.FX.COL.STATUS'),      type: 'custom' },
      { key: 'receivables', label: t('RECOUVREMENT.FX.COL.RECEIVABLES'), type: 'text', align: 'right' },
      { key: 'lines',       label: t('RECOUVREMENT.FX.COL.LINES'),       type: 'text', align: 'right' },
      { key: 'missing',     label: t('RECOUVREMENT.FX.COL.MISSING'),     type: 'custom', align: 'right' },
      { key: 'computed',    label: t('RECOUVREMENT.FX.COL.COMPUTED'),    type: 'custom' },
      { key: 'locked',      label: t('RECOUVREMENT.FX.COL.LOCKED'),      type: 'custom' },
    ];
  });

  readonly monthTableRows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();
    const selected = this.period();
    const t = (k: string, p?: Record<string, unknown>) => this.t(k, p);
    return this.monthRows().map(({ period, run }) => {
      const facts = run ? fxRunFacts(run, lang, t) : null;
      return {
        id: period,
        _label: periodLabel(period, lang),
        _selected: period === selected,
        _status: fxRunStatusView(run?.status),
        _statusRaw: run?.status ?? '',
        receivables: run ? String(run.receivableCount ?? 0) : '—',
        lines: run ? String(run.lineCount ?? 0) : '—',
        _missing: run ? run.missingRateCount ?? 0 : null,
        _computed: facts?.computed || (run ? '' : this.t('RECOUVREMENT.FX.NOT_COMPUTED_HINT')),
        _locked: facts?.locked ?? '',
        _note: facts?.note ?? '',
      };
    });
  });

  readonly monthConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: true,
      loading: this.runsLoading() && !this.runs().length,
      emptyMessage: this.t('RECOUVREMENT.FX.MONTHS_EMPTY'),
      rowId: (row: TableRow) => row['id'] as string,
    };
  });

  onMonthClick(row: TableRow): void {
    this.selectMonth(row['id'] as string);
  }

  // ── En-tête du mois choisi ────────────────────────────────────────────────

  readonly periodText = computed(() => periodLabel(this.period(), this.translate.currentLang()));
  readonly statusView = computed(() => fxRunStatusView(this.selectedRun()?.status));

  readonly facts = computed(() => {
    const run = this.selectedRun();
    return run ? fxRunFacts(run, this.translate.currentLang(), (k, p) => this.t(k, p)) : null;
  });

  readonly runBlockedText = computed(() => {
    const key = this.actions().runBlockedKey;
    return key ? this.t(key, { month: periodLabel(justEndedPeriod(this.today()), this.translate.currentLang()) }) : '';
  });

  /** Mois sans instantané : calculable seulement s'il vient de se terminer. */
  readonly missingIsComputable = computed(() => this.period() === justEndedPeriod(this.today()));

  // ── Totaux par paire ──────────────────────────────────────────────────────

  readonly pairViews = computed(() => fxPairTotalViews(this.detail()?.totals, this.translate.currentLang()));

  readonly totalColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.t(k);
    return [
      { key: 'pair',           label: t('RECOUVREMENT.FX.COL.PAIR'),            type: 'custom' },
      { key: 'lines',          label: t('RECOUVREMENT.FX.COL.LINES'),           type: 'custom', align: 'right' },
      { key: 'original',       label: t('RECOUVREMENT.FX.COL.ORIGINAL_TOTAL'),  type: 'text',   align: 'right' },
      { key: 'originalValued', label: t('RECOUVREMENT.FX.COL.ORIGINAL_VALUED'), type: 'custom', align: 'right' },
      { key: 'revalued',       label: t('RECOUVREMENT.FX.COL.REVALUED_TOTAL'),  type: 'custom', align: 'right' },
      { key: 'rate',           label: t('RECOUVREMENT.FX.COL.RATE'),            type: 'custom', align: 'right' },
    ];
  });

  readonly totalRows = computed<TableRow[]>(() => {
    const period = this.period();
    return this.pairViews().map(v => ({
      id: v.key,
      _v: v,
      _pair: this.t('RECOUVREMENT.FX.PAIR', { from: v.from, to: v.to }),
      _lines: v.missingCount > 0
        ? this.t('RECOUVREMENT.FX.PAIR_LINES_MISSING', { n: v.lineCount, missing: v.missingCount })
        : this.t('RECOUVREMENT.FX.PAIR_LINES', { n: v.lineCount }),
      original: v.original,
      _rateTitle: v.rate ? this.t('RECOUVREMENT.FX.RATE_TITLE', { from: v.from, rate: v.rate, to: v.to, month: periodLabel(period, this.translate.currentLang()) }) : '',
      _partly: v.partlyMissing ? this.t('RECOUVREMENT.FX.PARTLY_MISSING', { n: v.missingCount }) : '',
    }));
  });

  readonly totalConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: false,
      loading: this.detailLoading() && !this.detail(),
      emptyMessage: this.t('RECOUVREMENT.FX.TOTALS_EMPTY'),
      rowId: (row: TableRow) => row['id'] as string,
    };
  });

  // ── Lignes ────────────────────────────────────────────────────────────────

  readonly reportingOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    const list = this.selectedRun()?.reportingCurrencies ?? [];
    return [
      { value: '', label: this.t('RECOUVREMENT.FX.ALL_CURRENCIES') },
      ...list.map(c => ({ value: c, label: c })),
    ];
  });

  readonly lineColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.t(k);
    return [
      { key: 'invoice',   label: t('RECOUVREMENT.FX.COL.INVOICE'),           type: 'custom' },
      { key: 'status',    label: t('RECOUVREMENT.FX.COL.RECEIVABLE_STATUS'), type: 'text' },
      { key: 'original',  label: t('RECOUVREMENT.FX.COL.ORIGINAL'),          type: 'custom', align: 'right' },
      { key: 'reporting', label: t('RECOUVREMENT.FX.COL.REPORTING'),         type: 'text' },
      { key: 'rate',      label: t('RECOUVREMENT.FX.COL.RATE_USED'),         type: 'custom', align: 'right' },
      { key: 'revalued',  label: t('RECOUVREMENT.FX.COL.REVALUED'),          type: 'custom', align: 'right' },
    ];
  });

  readonly lineRows = computed<TableRow[]>(() => {
    const d = this.detail();
    const lang = this.translate.currentLang();
    if (!d) return [];
    const month = periodLabel(d.run?.period ?? this.period(), lang);
    return (d.lines ?? []).map(l => {
      const v = fxLineView(l, lang);
      return {
        id: v.id,
        _v: v,
        status: v.receivableStatus ? this.t(receivableLabelKey(v.receivableStatus)) : '—',
        reporting: v.reportingCurrency,
        _rateTitle: v.rate ? this.t('RECOUVREMENT.FX.RATE_TITLE', { from: v.originalCurrency, rate: v.rate, to: v.reportingCurrency, month }) : '',
        _missingTitle: v.missing
          ? (v.missingPairs.length
            ? this.t('RECOUVREMENT.FX.MISSING_RATE_TITLE', { pairs: v.missingPairs.join(', '), month })
            : this.t('RECOUVREMENT.FX.MISSING_RATE_TITLE_UNKNOWN', { month }))
          : '',
      };
    });
  });

  readonly lineConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: false,
      loading: this.detailLoading(),
      emptyMessage: this.t('RECOUVREMENT.FX.LINES_EMPTY'),
      ...tableTools(this.translate),
    };
  });

  readonly totalLines = computed(() => this.detail()?.totalElements ?? 0);
  readonly totalPages = computed(() => pageCount(this.totalLines(), this.size()));

  onReportingFilter(values: string[]): void {
    const v = values[values.length - 1] ?? '';
    if (v === this.reportingCurrency()) return;
    this.reportingCurrency.set(v);
    this.page.set(0);
    this.loadDetail();
  }

  onPage(page: number): void {
    if (page < 0 || page >= this.totalPages()) return;
    this.page.set(page);
    this.loadDetail();
  }

  onPageSize(size: number): void {
    this.size.set(size);
    this.page.set(0);
    this.loadDetail();
  }

  openInvoice(invoiceId: number): void {
    this.router.navigate(['..', invoiceId], { relativeTo: this.route });
  }

  // ── Calcul / recalcul ─────────────────────────────────────────────────────

  /** Après confirmation ; désactivé côté écran sur un instantané verrouillé ou un mois non calculable. */
  confirmRun(): void {
    const paysId = this.paysId();
    const period = this.period();
    const a = this.actions();
    if (paysId == null || !period || this.busy() || !a.showRun || a.runDisabled) return;
    const month = periodLabel(period, this.translate.currentLang());
    const run = this.selectedRun();
    const plClosed = !!run?.plPeriodClosed;
    const body = [
      this.t(a.firstRun ? 'RECOUVREMENT.FX.RUN_FIRST_TEXT' : 'RECOUVREMENT.FX.RUN_TEXT', { month }),
      plClosed ? this.t(a.firstRun ? 'RECOUVREMENT.FX.RUN_FIRST_PL_CLOSED_TEXT' : 'RECOUVREMENT.FX.RUN_PL_CLOSED_TEXT', { month }) : '',
    ].filter(Boolean).join(' ');
    this.modals.open({
      title: this.t(a.firstRun ? 'RECOUVREMENT.FX.RUN_FIRST_TITLE' : 'RECOUVREMENT.FX.RUN_TITLE', { month }),
      icon: 'calculate',
      body,
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: this.t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: m => m.close() },
        { label: this.t(a.firstRun ? 'RECOUVREMENT.FX.RUN_FIRST' : 'RECOUVREMENT.FX.RUN'), variant: 'primary',
          icon: 'calculate', action: m => { m.close(); this.run(paysId, period); } },
      ],
    });
  }

  private run(paysId: number, period: string): void {
    this.busy.set(true);
    this.svc.run(paysId, period).subscribe({
      next: res => {
        this.busy.set(false);
        const view = fxRunOutcomeView(res?.outcome);
        const known = view.key !== 'RECOUVREMENT.FX.OUTCOME.OTHER';
        const text = known || !res?.message
          ? this.t(view.key, { lines: res?.run?.lineCount ?? 0, missing: res?.run?.missingRateCount ?? 0 })
          : res.message;
        if (view.tone === 'success') this.toast.success(text);
        else this.toast.info(text);
        if (paysId === this.paysId()) this.loadRuns(false);
      },
      error: err => {
        this.busy.set(false);
        const r = fxRefusal(err, this.t('RECOUVREMENT.FX.RUN_ERROR'));
        // 409 : verrouillé entre-temps (ou verrouillé tel quel, période P&L clôturée) — le texte du serveur le dit.
        if (r.refresh) this.toast.warning(r.detail, this.t(r.titleKey));
        else this.toast.error(r.detail, this.t(r.titleKey));
        if (r.refresh && paysId === this.paysId()) this.loadRuns(false);
      },
    });
  }

  // ── Clôture du mois ───────────────────────────────────────────────────────

  private readonly closeTpl = viewChild.required<TemplateRef<unknown>>('closeTpl');
  readonly closeNote    = signal('');
  readonly closeError   = signal<FxRefusal | null>(null);
  readonly closeMissing = signal(0);
  readonly noteMax      = FX_NOTE_MAX;

  openClose(): void {
    const run = this.selectedRun();
    if (!run || !this.actions().showClose || this.busy()) return;
    this.closeNote.set('');
    this.closeError.set(null);
    this.closeMissing.set(run.missingRateCount ?? 0);
    const month = periodLabel(run.period, this.translate.currentLang());
    this.modals.open({
      title: this.t('RECOUVREMENT.FX.CLOSE.TITLE', { month }),
      icon: 'lock',
      size: 'md',
      body: this.closeTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: this.t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: m => m.close() },
        { label: this.t('RECOUVREMENT.FX.CLOSE.ACTION'), variant: 'primary', icon: 'lock',
          action: m => this.submitClose(run, () => m.close()) },
      ],
    });
  }

  private submitClose(run: FxRevaluationRunDto, close: () => void): void {
    const paysId = this.paysId();
    if (paysId == null || this.busy()) return;
    const check = checkCloseNote(this.closeNote(), run.missingRateCount);
    if (check.errorKey) {
      this.closeError.set({ titleKey: check.errorKey, detail: '', refresh: false });
      return;
    }
    this.busy.set(true);
    this.closeError.set(null);
    this.svc.close(paysId, run.period, check.note).subscribe({
      next: () => {
        this.busy.set(false);
        close();
        this.toast.success(this.t('RECOUVREMENT.FX.CLOSE.DONE', { month: periodLabel(run.period, this.translate.currentLang()) }));
        if (paysId === this.paysId()) this.loadRuns(false);
      },
      error: err => {
        this.busy.set(false);
        const r = fxRefusal(err, this.t('RECOUVREMENT.FX.CLOSE.ERROR'));
        if (r.refresh) {
          // Déjà verrouillé (409) ou disparu (404) : la fenêtre se ferme, la vue se recharge.
          close();
          this.toast.warning(r.detail, this.t(r.titleKey));
          if (paysId === this.paysId()) this.loadRuns(false);
          return;
        }
        this.closeError.set(r);
      },
    });
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
