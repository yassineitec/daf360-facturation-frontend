import { Component, DestroyRef, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin, skip } from 'rxjs';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, MetricCardComponent, ModalService,
  PageComponent, PageHeaderComponent, PaginationComponent, SectionCardComponent, SelectComponent, TabsComponent,
  tabParam,
} from '@khalilrebhiitec/daf360';
import type { MetricCardOptions, SelectOption, TabItem, TableColumn, TableConfig, TableRow } from '@khalilrebhiitec/daf360';

import { ProvisionService } from './provision.service';
import type { ProvisionBucketTotal, ProvisionLine, ProvisionRunDto, ProvisionSnapshotDto } from './provision.model';
import {
  PROVISION_LINE_BUCKETS, SPECIAL_PROVISION_BUCKETS, lineAgeBucket, periodLabel, periodOptions, periodToReview,
  pickEntity, provisionBucketLabel, provisionLinkFromParams, provisionReviewActions, provisionRunStatusView, scopedEntities,
} from './provision.logic';
import { ProvisionRatesComponent } from './provision-rates.component';
import { TEXT_MAX, receivableLabelKey } from '../recouvrement-approvals/recouvrement-case.logic';
import { pageCount } from '../recouvrement-approvals/recouvrement-approvals.logic';
import { formatDate } from '../payments-display';
import { formatNativeAmount, formatPercent, serverMessage } from '../recouvrement-format';
import { AffaireService } from '../../affaires/affaire.service';
import type { PaysRefDto } from '../../affaires/affaire.model';
import { ClientService } from '../../clients/client.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { injectFlagEntity } from '../../../core/flag-entity';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';
import { ExportService } from '../../../core/export.service';
import { tableTools } from '../../../shared/table-tools';
import { RecouvrementReportsService } from '../recouvrement-kpi/recouvrement-reports.service';
import { EXPORT_PERMISSION, exportFileName, exportParams } from '../recouvrement-kpi/kpi.logic';

/** Ouvrir la fiche de recouvrement d'une facture (route `:id`, payments.routes.ts). */
const DETAIL_PERMISSIONS = [
  'FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE',
  'FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD', 'FACT_APPROVE_WRITE_OFF',
];

const PAGE_SIZES = [20, 50, 100, 200];

/**
 * Provisions des créances — `/finance/recouvrement/provisions` (F.06 phase 2, WP2F.2).
 *
 * Onglet « Revue » : la proposition mensuelle d'une entité et d'une période (`AAAA-MM`) — en-tête
 * (statut PROPOSED / REVIEWED, date de calcul, revue par / le / note), totaux par tranche (les 7
 * tranches d'âge puis contentieux et pertes) et lignes par créance, paginées par le serveur.
 * « Recalculer » et « Valider la revue » : FACT_REVIEW_PROVISION. La revue porte sur la période
 * ENTIÈRE (le backend n'offre pas d'ajustement ligne par ligne) : les lignes sont en lecture seule.
 *
 * Onglet « Taux » : l'éditeur partagé {@link ProvisionRatesComponent}.
 *
 * Entité : une seule à la fois — celle du drapeau de la barre (règle `injectFlagEntity`), ou le
 * sélecteur pour qui en a plusieurs. `?paysId=&period=` (lien d'une notification PROVISION_REVIEW_DUE,
 * F.06 WP2F.8) ouvre cette entité et cette période. Export (FACT_EXPORT_ACCOUNTING) : l'export comptable des
 * provisions de la période choisie (`GET /recouvrement/exports/provisions.xlsx`, F.06 WP2F.6).
 */
@Component({
  selector: 'app-recouvrement-provisions',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, SelectComponent, SectionCardComponent,
    TabsComponent, DataTableComponent, DafCellDirective, PaginationComponent, FormFieldComponent,
    MetricCardComponent, ProvisionRatesComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-provisions.component.html',
})
export class RecouvrementProvisionsComponent implements OnInit {
  private readonly svc        = inject(ProvisionService);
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

  // ── Entité ────────────────────────────────────────────────────────────────
  private readonly arx       = signal<PaysRefDto[]>([]);
  private readonly ownPaysId = signal(0);
  /** L'entité des drapeaux (un coché → lui ; aucun → celle de l'utilisateur ; plusieurs → la sienne ou la 1re). */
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

  // ── Période ───────────────────────────────────────────────────────────────
  readonly periods = signal<ProvisionRunDto[]>([]);
  readonly period  = signal('');

  readonly periodSelectOptions = computed<SelectOption[]>(() => {
    const lang = this.translate.currentLang();
    const byPeriod = new Map(this.periods().map(r => [r.period, r] as const));
    return periodOptions(this.periods(), new Date()).map(p => {
      const st = provisionRunStatusView(byPeriod.get(p)?.status);
      const status = st.key ? this.translate.instant(st.key) : this.translate.instant('RECOUVREMENT.PROVISIONS.STATUS.NONE');
      return { value: p, label: `${periodLabel(p, lang)} · ${status}` };
    });
  });

  // ── Proposition ───────────────────────────────────────────────────────────
  readonly snapshot        = signal<ProvisionSnapshotDto | null>(null);
  readonly snapshotMissing = signal(false);
  readonly snapshotLoading = signal(false);
  readonly snapshotError   = signal<string | null>(null);
  /** Filtre de tranche des lignes ; '' = toutes. */
  readonly bucket   = signal('');
  readonly page     = signal(0);
  readonly size     = signal(50);
  readonly pageSizes = PAGE_SIZES;
  readonly busy     = signal(false);

  readonly activeTab = tabParam<string>(['review', 'rates'], 'review');

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'review', label: this.translate.instant('RECOUVREMENT.PROVISIONS.TABS.REVIEW'), icon: 'fact_check' },
      { id: 'rates',  label: this.translate.instant('RECOUVREMENT.PROVISIONS.TABS.RATES'),  icon: 'percent' },
    ];
  });

  readonly actions = computed(() => {
    this.userStore.permissions();
    return provisionReviewActions(this.snapshot()?.run, c => this.userStore.hasPermission(c));
  });

  readonly canOpenDetail = computed(() => {
    this.userStore.permissions();
    return DETAIL_PERMISSIONS.some(p => this.userStore.hasPermission(p));
  });

  // ── Export comptable (F.06 phase 2, WP2F.6) ───────────────────────────────
  private readonly reportsSvc = inject(RecouvrementReportsService);
  private readonly exportSvc  = inject(ExportService);
  readonly exporting = signal(false);
  readonly canExport = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission(EXPORT_PERMISSION);
  });

  /** La période affichée, en .xlsx (feuilles Propositions, Totaux par tranche, Lignes), langue de l'écran. */
  exportProvisions(): void {
    const paysId = this.paysId();
    const period = this.period();
    if (paysId == null || !period) return;
    const lang = this.translate.currentLang() === 'en' ? 'en' : 'fr';
    const day = `${period}-01`;
    const iso = this.arx().find(p => p.id === paysId)?.isoCode ?? null;
    this.exportSvc.download(
      this.reportsSvc.exportFile('provisions', exportParams('provisions', { paysId, from: day, to: day, lang })),
      exportFileName('provisions', lang, iso, day, day),
      this.exporting);
  }

  /** Période demandée par un lien, appliquée au prochain chargement des propositions. */
  private pendingPeriod: string | null = null;

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const link = provisionLinkFromParams(q.get('paysId'), q.get('period'));
    forkJoin({ arx: this.affaireSvc.getArxEntities(), me: this.clientSvc.getMyPays() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ arx, me }) => {
        this.arx.set(arx ?? []);
        this.ownPaysId.set(me ?? 0);
        const ids = this.entities().map(e => e.id);
        const linked = link?.paysId != null && ids.includes(link.paysId) ? link.paysId : null;
        const pick = pickEntity(ids, linked ?? (this.flagEntity() || me));
        if (pick == null) {
          this.firstLoad.set(false);
          this.error.set(this.translate.instant('RECOUVREMENT.PROVISIONS.NO_ENTITY'));
          return;
        }
        this.paysId.set(pick);
        this.pendingPeriod = link?.period && (link.paysId == null || link.paysId === pick) ? link.period : null;
        this.loadPeriods(true);
        this.followLinks();
      });
  }

  /** Une notification ouverte alors que l'écran est déjà affiché : même composant, nouveaux paramètres. */
  private followLinks(): void {
    this.route.queryParamMap.pipe(skip(1), takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const link = provisionLinkFromParams(params.get('paysId'), params.get('period'));
      if (!link) return;
      const ids = this.entities().map(e => e.id);
      const target = link.paysId != null && ids.includes(link.paysId) ? link.paysId : this.paysId();
      if (target == null) return;
      if (target !== this.paysId()) {
        this.pendingPeriod = link.period;
        this.selectEntity(target);
      } else if (link.period && link.period !== this.period()) {
        this.onPeriodChange([link.period]);
      }
    });
  }

  onEntityChange(values: string[]): void {
    const id = Number(values[values.length - 1]);
    if (Number.isInteger(id) && id > 0 && id !== this.paysId()) this.selectEntity(id);
  }

  private selectEntity(id: number): void {
    this.paysId.set(id);
    this.snapshot.set(null);
    this.loadPeriods(true);
  }

  onPeriodChange(values: string[]): void {
    const p = values[values.length - 1];
    if (!p || p === this.period()) return;
    this.period.set(p);
    this.bucket.set('');
    this.page.set(0);
    this.loadSnapshot();
  }

  /** Propositions de l'entité ; `choose` : ouvre la période à revoir (sinon garde la période courante). */
  loadPeriods(choose: boolean): void {
    const paysId = this.paysId();
    if (paysId == null) return;
    this.error.set(null);
    this.svc.periods(paysId).subscribe({
      next: runs => {
        if (paysId !== this.paysId()) return;
        this.periods.set(runs ?? []);
        if (choose || !this.period()) {
          this.period.set(this.pendingPeriod ?? periodToReview(runs ?? [], new Date()));
          this.pendingPeriod = null;
          this.bucket.set('');
          this.page.set(0);
        }
        this.firstLoad.set(false);
        this.loadSnapshot();
      },
      error: err => {
        if (paysId !== this.paysId()) return;
        this.periods.set([]);
        this.snapshot.set(null);
        this.firstLoad.set(false);
        this.error.set(err instanceof HttpErrorResponse && err.status === 403
          ? this.translate.instant('RECOUVREMENT.PROVISIONS.FORBIDDEN_ENTITY')
          : serverMessage(err, this.translate.instant('RECOUVREMENT.PROVISIONS.LOAD_ERROR')));
      },
    });
  }

  loadSnapshot(): void {
    const paysId = this.paysId();
    const period = this.period();
    if (paysId == null || !period) return;
    this.snapshotLoading.set(true);
    this.snapshotError.set(null);
    this.svc.snapshot({ paysId, period, bucket: this.bucket() || null, page: this.page(), size: this.size() }).subscribe({
      next: s => {
        if (paysId !== this.paysId() || period !== this.period()) return;
        this.snapshot.set(s);
        this.snapshotMissing.set(false);
        this.snapshotLoading.set(false);
      },
      error: err => {
        if (paysId !== this.paysId() || period !== this.period()) return;
        const status = err instanceof HttpErrorResponse ? err.status : 0;
        this.snapshot.set(null);
        this.snapshotMissing.set(status === 404);
        this.snapshotError.set(status === 404 ? null
          : serverMessage(err, this.translate.instant('RECOUVREMENT.PROVISIONS.LOAD_ERROR')));
        this.snapshotLoading.set(false);
      },
    });
  }

  refresh(): void {
    this.loadPeriods(false);
  }

  // ── En-tête ───────────────────────────────────────────────────────────────

  readonly statusView = computed(() => provisionRunStatusView(this.snapshot()?.run.status));

  readonly runPeriodLabel = computed(() => {
    const run = this.snapshot()?.run;
    return run ? periodLabel(run.period, this.translate.currentLang()) : '';
  });

  readonly headerFacts = computed(() => {
    const run = this.snapshot()?.run;
    const lang = this.translate.currentLang();
    if (!run) return null;
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    return {
      computed: t('RECOUVREMENT.PROVISIONS.COMPUTED_AS_OF', {
        asOf: formatDate(run.asOfDate, lang), at: formatDate(run.computedAt, lang) }),
      reviewed: run.reviewedAt
        ? t('RECOUVREMENT.PROVISIONS.REVIEWED_BY_AT', {
            by: run.reviewedByName ?? (run.reviewedBy != null ? `#${run.reviewedBy}` : '—'), at: formatDate(run.reviewedAt, lang) })
        : '',
      note: run.reviewNote ?? '',
      approximate: run.approximate,
      pendingValidation: run.pendingAccountantValidation,
      currency: run.currency ?? '',
    };
  });

  readonly kpis = computed<{ label: string; value: string; options: MetricCardOptions }[]>(() => {
    const run = this.snapshot()?.run;
    const lang = this.translate.currentLang();
    if (!run) return [];
    const base = run.totalBaseEntity ?? 0;
    const provision = run.totalProvisionEntity ?? 0;
    const approx = run.approximate ? '≈ ' : '';
    return [
      { label: 'RECOUVREMENT.PROVISIONS.KPI.BASE', value: approx + formatNativeAmount(base, run.currency, lang),
        options: { icon: 'account_balance_wallet', iconColor: 'text-primary', iconBg: 'bg-primary/10' } },
      { label: 'RECOUVREMENT.PROVISIONS.KPI.PROVISION', value: approx + formatNativeAmount(provision, run.currency, lang),
        options: { icon: 'savings', iconColor: 'text-warning', iconBg: 'bg-warning/10', valueColor: provision > 0 ? 'text-warning' : undefined } },
      { label: 'RECOUVREMENT.PROVISIONS.KPI.RATE', value: base > 0 ? formatPercent(Math.round((provision / base) * 10000) / 100, lang) : '—',
        options: { icon: 'percent', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' } },
      { label: 'RECOUVREMENT.PROVISIONS.KPI.LINES', value: String(run.lineCount ?? 0),
        options: { icon: 'receipt_long', iconColor: 'text-teal', iconBg: 'bg-teal/10' } },
    ];
  });

  // ── Totaux par tranche ────────────────────────────────────────────────────

  bucketText(code: string): string {
    const l = provisionBucketLabel(code);
    return this.translate.instant(l.key, l.params);
  }

  readonly totalColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'bucket',    label: t('RECOUVREMENT.PROVISIONS.COL.BUCKET'),    type: 'custom' },
      { key: 'rate',      label: t('RECOUVREMENT.PROVISIONS.COL.RATE'),      type: 'text', align: 'right' },
      { key: 'count',     label: t('RECOUVREMENT.PROVISIONS.COL.COUNT'),     type: 'text', align: 'right' },
      { key: 'base',      label: t('RECOUVREMENT.PROVISIONS.COL.BASE'),      type: 'text', align: 'right' },
      { key: 'provision', label: t('RECOUVREMENT.PROVISIONS.COL.PROVISION'), type: 'text', align: 'right' },
    ];
  });

  readonly totalRows = computed<TableRow[]>(() => {
    const s = this.snapshot();
    const lang = this.translate.currentLang();
    if (!s) return [];
    const byCode = new Map(s.totals.map(t => [t.bucketCode, t] as const));
    // Toutes les tranches, dans l'ordre, même absentes de la réponse (zéros).
    return PROVISION_LINE_BUCKETS.map(code => {
      const t: ProvisionBucketTotal = byCode.get(code)
        ?? { bucketCode: code, rate: null, lineCount: 0, baseAmountEntity: 0, provisionAmountEntity: 0 };
      const special = SPECIAL_PROVISION_BUCKETS.has(code);
      return {
        id: code,
        _label: this.bucketText(code),
        _special: special,
        _selected: this.bucket() === code,
        rate: special ? this.translate.instant('RECOUVREMENT.PROVISIONS.RATE_OF_AGE') : formatPercent(t.rate, lang),
        count: String(t.lineCount ?? 0),
        base: formatNativeAmount(t.baseAmountEntity, s.run.currency, lang),
        provision: formatNativeAmount(t.provisionAmountEntity, s.run.currency, lang),
      };
    });
  });

  readonly totalConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: true,
      emptyMessage: this.translate.instant('RECOUVREMENT.PROVISIONS.EMPTY_LINES'),
      rowId: (row: TableRow) => row['id'] as string,
    };
  });

  /** Un clic sur une tranche filtre les lignes ; un second clic retire le filtre. */
  onTotalClick(row: TableRow): void {
    const code = row['id'] as string;
    this.bucket.set(this.bucket() === code ? '' : code);
    this.page.set(0);
    this.loadSnapshot();
  }

  readonly bucketFilterOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: '', label: this.translate.instant('RECOUVREMENT.PROVISIONS.ALL_BUCKETS') },
      ...PROVISION_LINE_BUCKETS.map(code => ({ value: code, label: this.bucketText(code) })),
    ];
  });

  onBucketFilter(values: string[]): void {
    const v = values[values.length - 1] ?? '';
    if (v === this.bucket()) return;
    this.bucket.set(v);
    this.page.set(0);
    this.loadSnapshot();
  }

  // ── Lignes ────────────────────────────────────────────────────────────────

  readonly lineColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'invoice',   label: t('RECOUVREMENT.PROVISIONS.COL.INVOICE'),   type: 'custom' },
      { key: 'status',    label: t('RECOUVREMENT.PROVISIONS.COL.STATUS'),    type: 'text' },
      { key: 'bucket',    label: t('RECOUVREMENT.PROVISIONS.COL.BUCKET'),    type: 'custom' },
      { key: 'days',      label: t('RECOUVREMENT.PROVISIONS.COL.DAYS'),      type: 'text', align: 'right' },
      { key: 'base',      label: t('RECOUVREMENT.PROVISIONS.COL.BASE'),      type: 'text', align: 'right' },
      { key: 'rate',      label: t('RECOUVREMENT.PROVISIONS.COL.RATE'),      type: 'text', align: 'right' },
      { key: 'provision', label: t('RECOUVREMENT.PROVISIONS.COL.PROVISION'), type: 'custom', align: 'right' },
    ];
  });

  readonly lineRows = computed<TableRow[]>(() => {
    const s = this.snapshot();
    const lang = this.translate.currentLang();
    if (!s) return [];
    const entityCurrency = (s.run.currency ?? '').toUpperCase();
    return s.lines.map((l: ProvisionLine) => {
      const age = lineAgeBucket(l);
      const native = (l.currency ?? '').toUpperCase();
      return {
        id: l.id,
        _invoiceId: l.invoiceId,
        invoice: l.invoiceNumber ?? `#${l.invoiceId}`,
        status: l.receivableStatus ? this.translate.instant(receivableLabelKey(l.receivableStatus)) : '—',
        _bucket: this.bucketText(l.bucketCode),
        _age: age ? this.translate.instant('RECOUVREMENT.PROVISIONS.AGE_HINT', { bucket: this.bucketText(age) }) : '',
        days: l.daysPastDue > 0 ? this.translate.instant('PAYMENTS.DASHBOARD.DAYS', { n: l.daysPastDue })
          : this.translate.instant('RECOUVREMENT.PROVISIONS.NOT_DUE'),
        base: formatNativeAmount(l.baseAmount, l.currency, lang),
        rate: formatPercent(l.rate, lang),
        _provision: formatNativeAmount(l.provisionAmount, l.currency, lang),
        _provisionEntity: native && native !== entityCurrency
          ? (l.provisionAmountEntity != null ? formatNativeAmount(l.provisionAmountEntity, s.run.currency, lang)
                                             : this.translate.instant('RECOUVREMENT.PROVISIONS.NO_FX'))
          : '',
      };
    });
  });

  readonly lineConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: false,
      loading: this.snapshotLoading(),
      emptyMessage: this.translate.instant('RECOUVREMENT.PROVISIONS.EMPTY_LINES'),
      ...tableTools(this.translate),
    };
  });

  readonly totalLines = computed(() => this.snapshot()?.totalLines ?? 0);
  readonly totalPages = computed(() => pageCount(this.totalLines(), this.size()));

  onPage(page: number): void {
    if (page < 0 || page >= this.totalPages()) return;
    this.page.set(page);
    this.loadSnapshot();
  }

  onPageSize(size: number): void {
    this.size.set(size);
    this.page.set(0);
    this.loadSnapshot();
  }

  openInvoice(invoiceId: number): void {
    this.router.navigate(['..', invoiceId], { relativeTo: this.route });
  }

  // ── Gestes ────────────────────────────────────────────────────────────────

  /** Calcul (période sans proposition) ou recalcul (lignes remplacées), après confirmation. */
  confirmRun(): void {
    const paysId = this.paysId();
    const period = this.period();
    if (paysId == null || !period || this.busy()) return;
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const first = this.snapshotMissing();
    const label = periodLabel(period, this.translate.currentLang());
    this.modals.open({
      title: t(first ? 'RECOUVREMENT.PROVISIONS.RUN_FIRST_TITLE' : 'RECOUVREMENT.PROVISIONS.RUN_TITLE', { period: label }),
      icon: 'calculate',
      body: t(first ? 'RECOUVREMENT.PROVISIONS.RUN_FIRST_TEXT' : 'RECOUVREMENT.PROVISIONS.RUN_TEXT', { period: label }),
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: m => m.close() },
        { label: t(first ? 'RECOUVREMENT.PROVISIONS.RUN_FIRST' : 'RECOUVREMENT.PROVISIONS.RUN'), variant: 'primary',
          icon: 'calculate', action: m => { m.close(); this.run(paysId, period); } },
      ],
    });
  }

  private run(paysId: number, period: string): void {
    this.busy.set(true);
    this.svc.run(paysId, period).subscribe({
      next: res => {
        this.busy.set(false);
        this.toast.success(this.translate.instant('RECOUVREMENT.PROVISIONS.RUN_DONE', { n: res?.run?.lineCount ?? 0 }));
        this.loadPeriods(false);
      },
      error: err => {
        this.busy.set(false);
        // 409 : la période a été revue entre-temps — figée, le message du serveur le dit.
        if (err instanceof HttpErrorResponse && err.status === 409) {
          this.toast.warning(serverMessage(err, this.translate.instant('RECOUVREMENT.PROVISIONS.FROZEN')));
          this.loadPeriods(false);
          return;
        }
        this.toast.error(serverMessage(err, this.translate.instant('RECOUVREMENT.PROVISIONS.RUN_ERROR')));
      },
    });
  }

  // ── Revue de la période ───────────────────────────────────────────────────

  private readonly reviewTpl = viewChild.required<TemplateRef<unknown>>('reviewTpl');
  readonly reviewNote  = signal('');
  readonly reviewError = signal<string | null>(null);
  readonly textMax = TEXT_MAX;

  openReview(): void {
    const period = this.period();
    if (!period || !this.actions().canReview) return;
    this.reviewNote.set('');
    this.reviewError.set(null);
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    this.modals.open({
      title: t('RECOUVREMENT.PROVISIONS.REVIEW_TITLE', { period: periodLabel(period, this.translate.currentLang()) }),
      icon: 'verified',
      size: 'md',
      body: this.reviewTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: m => m.close() },
        { label: t('RECOUVREMENT.PROVISIONS.REVIEW'), variant: 'primary', icon: 'verified',
          action: m => this.submitReview(() => m.close()) },
      ],
    });
  }

  private submitReview(close: () => void): void {
    const paysId = this.paysId();
    const period = this.period();
    if (paysId == null || !period || this.busy()) return;
    const note = this.reviewNote().trim();
    if (note.length > TEXT_MAX) {
      this.reviewError.set(this.translate.instant('RECOUVREMENT.CASE.ERRORS.TEXT_MAX', { max: TEXT_MAX }));
      return;
    }
    this.busy.set(true);
    this.svc.review(paysId, period, note || null).subscribe({
      next: () => {
        this.busy.set(false);
        close();
        this.toast.success(this.translate.instant('RECOUVREMENT.PROVISIONS.REVIEW_DONE'));
        this.loadPeriods(false);
      },
      error: err => {
        this.busy.set(false);
        this.reviewError.set(serverMessage(err, this.translate.instant('RECOUVREMENT.PROVISIONS.REVIEW_ERROR')));
      },
    });
  }
}
