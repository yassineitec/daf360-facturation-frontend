import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, ButtonComponent, DafCellDirective, DataTableComponent, DrawerComponent,
  FilterField, FilterResult, FormFieldComponent, ModalService, PageComponent,
  PageHeaderComponent, PaginationComponent, SearchToolbarComponent, SearchToolbarFilterConfig,
  SelectComponent,
} from '@khalilrebhiitec/daf360';
import type { DrawerConfig, SelectOption, TableColumn, TableConfig, TableRow } from '@khalilrebhiitec/daf360';

import { RecouvrementDunningService } from './recouvrement-dunning.service';
import {
  DUNNING_LOG_ACTIONS, DunningActionResult, DunningEventDetail, DunningLang, DunningLogAction,
  DunningQueueRow, OverrideEligibilityDto,
} from './recouvrement-dunning.model';
import {
  agingBucketLabel, agingBucketRank, canSend, decrementCount, isContentiousStep,
  mailModeBannerKey, sendOutcomeKind, stepLabel, stepRank, withoutEvent,
} from './recouvrement-queue.logic';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';
import { PermissionDirective } from '../../../shared/permission.directive';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { TableSort, searchTableRows, sortTableRows, tableTools, toTableSort, delegatedSort } from '../../../shared/table-tools';
import { formatDate, retardVariant } from '../payments-display';
import { RecouvrementBellComponent } from '../recouvrement-notifications/recouvrement-bell.component';
import { ownerRolesLabel } from '../role-tokens';
import {
  OVERRIDE_REF_MAX, overrideEligibilityView, overrideFormError, overrideRequestActions, tierView,
} from '../recouvrement-escalation/escalation.logic';
import { RATIONALE_MIN, TEXT_MAX } from '../recouvrement-approvals/recouvrement-case.logic';
import { serverMessage } from '../recouvrement-format';

/**
 * La file entière tient en une requête : le serveur la construit de toute façon en mémoire
 * (filtre de visibilité par palier) et ne trie pas. Tri, recherche et pagination se font donc
 * ici, sur toutes les lignes — trier une seule page serveur ne réordonnerait que la page.
 */
const QUEUE_FETCH_SIZE = 1000;

/** Permissions qui ouvrent la fiche de recouvrement d'une facture (route `:id`). */
const DETAIL_PERMISSIONS = ['FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE'];

/**
 * « Ma file de relance » — `/finance/recouvrement/queue` (F.06 WP1F.1).
 *
 * Les propositions PROPOSED de l'utilisateur connecté (ses rôles, ses entités), avec un
 * compteur par palier. Une ligne ouvre un panneau latéral : brouillon rendu dans la langue du
 * client, modifiable, puis « Envoyer » (clic humain, confirmé) ou « Consigner une action »
 * (appel, réunion, courrier). Le mode de courriel vient de l'API : hors LIVE, le panneau le dit.
 */
@Component({
  selector: 'app-recouvrement-queue',
  imports: [
    TranslatePipe, PermissionDirective, PageComponent, PageHeaderComponent, ButtonComponent,
    DataTableComponent, DafCellDirective, PaginationComponent, SearchToolbarComponent,
    DrawerComponent, FormFieldComponent, SelectComponent, RecouvrementBellComponent,
  ],
  host: { class: 'block' },
  providers: [
    DisplayCurrencyPipe,
    { provide: CurrencyRateService, useClass: MonthlyCurrencyRateService },
  ],
  templateUrl: './recouvrement-queue.component.html',
})
export class RecouvrementQueueComponent implements OnInit {
  private readonly svc        = inject(RecouvrementDunningService);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly translate  = inject(TranslateService);
  private readonly toast      = inject(ToastService);
  private readonly modal      = inject(ModalService);
  private readonly userStore  = inject(UserStore);
  private readonly currency   = inject(DisplayCurrencyPipe);
  private readonly displaySvc = inject(CurrencyDisplayService);
  private readonly destroyRef = inject(DestroyRef);

  /** Ids FINANCE des drapeaux cochés (`178,63`) ; undefined = « Tous les pays » (périmètre du rôle). */
  private readonly headerPaysList = inject(HeaderPaysService).paysList;
  private loadedPaysKey: string | undefined;

  // ── État de la liste ───────────────────────────────────────────────────────
  readonly firstLoad   = signal(true);
  readonly loading     = signal(false);
  readonly error       = signal<string | null>(null);
  readonly allRows     = signal<DunningQueueRow[]>([]);
  readonly counts      = signal<Record<string, number>>({});
  readonly searchText  = signal('');
  /** Palier choisi (puces ou filtre) ; '' = tous. Filtré ici : les compteurs restent visibles. */
  readonly filterStep   = signal('');
  /** Code de tranche ; '' = toutes. Envoyé au serveur (file ET compteurs). */
  readonly filterBucket = signal('');
  readonly sort        = signal<TableSort | null>(null);
  readonly currentPage = signal(0);
  readonly pageSize    = signal(20);

  /** Libellés de palier vus dans les réponses (les compteurs ne portent que le code). */
  private readonly stepLabels = signal<Record<string, Pick<DunningQueueRow, 'stepLabelFr' | 'stepLabelEn'>>>({});
  /** Tranches déjà rencontrées : les bornes varient par entité, la liste se construit des données. */
  private readonly knownBuckets = signal<string[]>([]);

  readonly canOpenDetail = computed(() => DETAIL_PERMISSIONS.some(p => this.userStore.hasPermission(p)));

  /** Changement de drapeau : tout recharger, page 0 (premier passage après ngOnInit). */
  private readonly followHeaderCountry = effect(() => {
    const key = this.headerPaysList() ?? '';
    untracked(() => {
      if (key === this.loadedPaysKey) return;
      this.loadedPaysKey = key;
      this.currentPage.set(0);
      this.load();
    });
  });

  ngOnInit(): void {
    this.loadedPaysKey = this.headerPaysList() ?? '';
    this.load();
    // `?event=` : lien d'une notification (STEP_DUE) ou rechargement de la page panneau ouvert.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const id = Number(params.get('event'));
      if (Number.isInteger(id) && id > 0 && id !== this.detail()?.row.id && id !== this.openingId) {
        this.openEvent(id, false);
      }
    });
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const paysId = this.headerPaysList() ?? null;
    const agingBucket = this.filterBucket() || null;
    this.svc.queue({ paysId, agingBucket, page: 0, size: QUEUE_FETCH_SIZE }).subscribe({
      next: page => {
        this.allRows.set(page.content);
        this.rememberLabels(page.content);
        this.loading.set(false);
        this.firstLoad.set(false);
        if (this.currentPage() > 0 && this.currentPage() >= this.totalPages()) this.currentPage.set(0);
      },
      error: err => {
        this.allRows.set([]);
        this.error.set(serverMessage(err, this.translate.instant('RECOUVREMENT.QUEUE.ERROR_LOAD')));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
    this.svc.counts({ paysId, agingBucket }).subscribe({
      next:  c  => this.counts.set(c ?? {}),
      error: () => this.counts.set({}),
    });
  }

  private rememberLabels(rows: DunningQueueRow[]): void {
    const labels = { ...this.stepLabels() };
    const buckets = new Set(this.knownBuckets());
    for (const r of rows) {
      labels[r.stepCode] ??= { stepLabelFr: r.stepLabelFr, stepLabelEn: r.stepLabelEn };
      if (r.agingBucket) buckets.add(r.agingBucket);
    }
    this.stepLabels.set(labels);
    this.knownBuckets.set([...buckets].sort((a, b) => agingBucketRank(a) - agingBucketRank(b)));
  }

  // ── Compteurs par palier ───────────────────────────────────────────────────

  readonly stepChips = computed(() => {
    const lang = this.translate.currentLang();
    const labels = this.stepLabels();
    return Object.entries(this.counts())
      .filter(([, count]) => (count ?? 0) > 0)
      .sort(([a], [b]) => stepRank(a) - stepRank(b) || a.localeCompare(b))
      .map(([code, count]) => ({
        code, count,
        label: stepLabel({ stepCode: code, stepLabelFr: labels[code]?.stepLabelFr ?? null,
                           stepLabelEn: labels[code]?.stepLabelEn ?? null }, lang),
      }));
  });

  readonly totalCount = computed(() => Object.values(this.counts()).reduce((s, n) => s + (n ?? 0), 0));

  toggleStep(code: string): void {
    this.filterStep.set(this.filterStep() === code ? '' : code);
    this.currentPage.set(0);
  }

  // ── Filtres (panneau de la toolbar) ────────────────────────────────────────

  readonly filterFields = computed<FilterField[]>(() => {
    const lang = this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const all = t('RECOUVREMENT.QUEUE.FILTER.ALL');
    return [
      { name: 'step', label: t('RECOUVREMENT.QUEUE.FILTER.STEP'), type: 'select', placeholder: all,
        options: this.stepChips().map(c => ({ value: c.code, label: c.label })) },
      { name: 'agingBucket', label: t('RECOUVREMENT.QUEUE.FILTER.BUCKET'), type: 'select', placeholder: all,
        options: this.knownBuckets().map(code => ({ value: code, label: agingBucketLabel(code, lang) })) },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('RECOUVREMENT.QUEUE.FILTER.PANEL_TITLE'),
      applyLabel:   t('PAYMENTS.DASHBOARD.FILTER.APPLY'),
      cancelLabel:  t('PAYMENTS.COMMON.CANCEL'),
      resetLabel:   t('PAYMENTS.DASHBOARD.FILTER.RESET'),
      triggerLabel: t('PAYMENTS.DASHBOARD.FILTER.FILTERS'),
      initialValues: { step: untracked(this.filterStep), agingBucket: untracked(this.filterBucket) },
    };
  });

  applyFilters(result: FilterResult): void {
    this.filterStep.set((result['step'] as string | null) ?? '');
    const bucket = (result['agingBucket'] as string | null) ?? '';
    this.currentPage.set(0);
    if (bucket !== this.filterBucket()) {
      this.filterBucket.set(bucket);
      this.load();
    }
  }

  onSearchTextChange(value: string): void {
    this.searchText.set(value);
    this.currentPage.set(0);
  }

  // ── Tableau ────────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'step',     label: t('RECOUVREMENT.QUEUE.TABLE.STEP'),     type: 'badge',  sortable: true,
        sortAccessor: r => stepRank((r['_raw'] as DunningQueueRow).stepCode) },
      { key: 'trigger',  label: t('RECOUVREMENT.QUEUE.TABLE.TRIGGER'),  type: 'text',   sortable: true,
        sortAccessor: r => (r['_raw'] as DunningQueueRow).triggerDate ?? '' },
      { key: 'daysLate', label: t('RECOUVREMENT.QUEUE.TABLE.DAYS_LATE'), type: 'badge', sortable: true,
        sortAccessor: r => (r['_raw'] as DunningQueueRow).daysSinceDue ?? null },
      { key: 'invoice',  label: t('RECOUVREMENT.QUEUE.TABLE.INVOICE'),  type: 'custom', sortable: true,
        sortAccessor: r => (r['_raw'] as DunningQueueRow).invoiceNumber ?? '' },
      { key: 'client',   label: t('RECOUVREMENT.QUEUE.TABLE.CLIENT'),   type: 'text',   sortable: true },
      // F.06 phase 2 (WP2.4) : palier d'escalade du client (A gros encours / B / C petit encours).
      { key: 'tier',     label: t('RECOUVREMENT.QUEUE.TABLE.TIER'),     type: 'badge',  sortable: true,
        sortAccessor: r => tierView((r['_raw'] as DunningQueueRow).tier)?.rank ?? null },
      { key: 'amount',   label: t('RECOUVREMENT.QUEUE.TABLE.AMOUNT'),   type: 'custom', sortable: true,
        sortAccessor: r => (r['_raw'] as DunningQueueRow).amountDue ?? null },
      { key: 'bucket',   label: t('RECOUVREMENT.QUEUE.TABLE.BUCKET'),   type: 'text',   sortable: true,
        sortAccessor: r => agingBucketRank((r['_raw'] as DunningQueueRow).agingBucket ?? '') },
      { key: 'owner',    label: t('RECOUVREMENT.QUEUE.TABLE.OWNER'),    type: 'text',   sortable: true },
    ];
  });

  /** Toutes les lignes visibles (palier + recherche), triées — avant la découpe en pages. */
  private readonly filteredRows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();
    this.displaySvc.selectedCurrency();
    const step = this.filterStep();
    const rows = this.allRows()
      .filter(r => !step || r.stepCode === step)
      .map(r => this.toTableRow(r, lang ?? 'fr'));
    const cols = this.columns();
    return sortTableRows(searchTableRows(rows, cols, this.searchText()), cols, this.sort());
  });

  readonly totalElements = computed(() => this.filteredRows().length);
  readonly totalPages    = computed(() => Math.max(1, Math.ceil(this.totalElements() / this.pageSize())));
  readonly pageRows      = computed(() => {
    const start = this.currentPage() * this.pageSize();
    return this.filteredRows().slice(start, start + this.pageSize());
  });

  private toTableRow(r: DunningQueueRow, lang: string): TableRow {
    const late = r.daysSinceDue ?? 0;
    const target = this.displaySvc.selectedCurrency();
    const native = r.currency ?? '';
    return {
      id: r.id,
      step: {
        label:   stepLabel(r, lang),
        options: { variant: r.stepCode === 'CONTENTIEUX' ? 'danger' : 'info', size: 'sm' },
      } satisfies BadgeCell,
      trigger:  formatDate(r.triggerDate, lang),
      daysLate: {
        label:   late > 0 ? this.translate.instant('PAYMENTS.DASHBOARD.DAYS', { n: late }) : '—',
        options: { variant: late > 0 ? retardVariant(late) : 'neutral', dot: true, size: 'sm' },
      } satisfies BadgeCell,
      invoice:  r.invoiceNumber ?? '—',
      client:   r.clientName || '—',
      tier:     this.tierCell(r.tier),
      _amount:  this.currency.transform(r.amountDue, native || undefined, 'stock'),
      _amountNative: native && native.toUpperCase() !== target.toUpperCase() && r.amountDue != null
        ? `${r.amountDue.toLocaleString(lang === 'en' ? 'en-GB' : 'fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${native}`
        : '',
      bucket:   agingBucketLabel(r.agingBucket, lang),
      owner:    ownerRolesLabel(r.ownerRoles, k => this.translate.instant(k)) || '—',
      _raw: r,
    };
  }

  /** Pastille du palier client ; « — » quand le serveur ne l'a pas calculé. */
  private tierCell(tier: string | null | undefined): BadgeCell {
    const v = tierView(tier);
    return v
      ? { label: this.translate.instant(v.key), options: { variant: v.variant, size: 'sm' } }
      : { label: '—', options: { variant: 'neutral', size: 'sm' } };
  }

  readonly tableConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: Math.min(this.pageSize(), 20),
      emptyMessage: this.translate.instant('RECOUVREMENT.QUEUE.EMPTY'),
      ...tableTools(this.translate),
      ...delegatedSort(untracked(this.sort)),
    };
  });

  onSortChange(event: Parameters<typeof toTableSort>[0]): void {
    this.sort.set(toTableSort(event));
    this.currentPage.set(0);
  }

  goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages()) return;
    this.currentPage.set(page);
  }

  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.currentPage.set(0);
  }

  onRowClick(row: TableRow): void {
    this.openEvent(row['id'] as number, true);
  }

  /** Fiche de recouvrement de la facture (sœur de `queue` sous `/finance/recouvrement`). */
  openInvoice(invoiceId: number, event?: Event): void {
    event?.stopPropagation();
    this.router.navigate(['..', invoiceId], { relativeTo: this.route });
  }

  // ── Panneau latéral ────────────────────────────────────────────────────────

  readonly drawerOpen     = signal(false);
  readonly detail         = signal<DunningEventDetail | null>(null);
  readonly detailLoading  = signal(false);
  readonly detailError    = signal<string | null>(null);
  readonly draftSubject   = signal('');
  readonly draftBody      = signal('');
  readonly draftLang      = signal<DunningLang>('FR');
  readonly previewLoading = signal(false);
  readonly sendNotes      = signal('');
  readonly busy           = signal(false);
  readonly logAction      = signal<DunningLogAction>('CALL_LOGGED');
  readonly logNotes       = signal('');
  readonly logEvidence    = signal('');
  readonly logError       = signal<string | null>(null);
  /** Id en cours d'ouverture — évite qu'un `?event=` posé par nous-mêmes ne rouvre le panneau. */
  private openingId: number | null = null;

  readonly canSend          = computed(() => canSend(this.detail()));
  readonly isContentious    = computed(() => isContentiousStep(this.detail()));
  readonly mailBannerKey    = computed(() => mailModeBannerKey(this.detail()?.mailMode));
  readonly detailStepLabel  = computed(() => {
    const d = this.detail();
    return d ? stepLabel(d.row, this.translate.currentLang()) : '';
  });
  /** Rôles responsables du palier, jetons (`@AFFAIRE_RESPONSABLE…`) traduits. */
  readonly detailOwner = computed(() => {
    const d = this.detail();
    this.translate.currentLang();
    return d ? ownerRolesLabel(d.row.ownerRoles, k => this.translate.instant(k)) : '';
  });
  readonly detailAmount = computed(() => {
    const d = this.detail();
    this.displaySvc.selectedCurrency();
    return d ? this.currency.transform(d.row.amountDue, d.row.currency ?? undefined, 'stock') : '';
  });
  /** Palier client de la proposition ouverte (pastille + explication). */
  readonly detailTier = computed(() => tierView(this.detail()?.row.tier));

  // ── Saut d'étape (F.06 phase 2, WP2F.4) ────────────────────────────────────
  readonly eligibility        = signal<OverrideEligibilityDto | null>(null);
  readonly eligibilityLoading = signal(false);
  readonly eligibilityFailed  = signal(false);
  readonly overrideOpen       = signal(false);
  readonly overrideRationale  = signal('');
  readonly overrideRef        = signal('');
  readonly overrideError      = signal<string | null>(null);
  readonly overrideField      = signal<'rationale' | 'communicationRef' | null>(null);
  readonly overrideBusy       = signal(false);
  readonly rationaleMin = RATIONALE_MIN;
  readonly textMax      = TEXT_MAX;
  readonly refMax       = OVERRIDE_REF_MAX;
  readonly overrideRationaleLength = computed(() => this.overrideRationale().trim().length);

  readonly eligibilityView = computed(() => {
    const lang = this.translate.currentLang();
    return overrideEligibilityView(this.eligibility(), iso => formatDate(iso, lang));
  });

  readonly overrideActions = computed(() => {
    this.userStore.permissions();
    return overrideRequestActions(this.eligibility(), c => this.userStore.hasPermission(c));
  });

  private loadEligibility(eventId: number): void {
    this.eligibilityLoading.set(true);
    this.eligibilityFailed.set(false);
    this.svc.overrideEligibility(eventId).subscribe({
      next: e => {
        if (this.detail()?.row.id !== eventId) return;
        this.eligibility.set(e);
        this.eligibilityLoading.set(false);
      },
      error: () => {
        if (this.detail()?.row.id !== eventId) return;
        this.eligibility.set(null);
        this.eligibilityFailed.set(true);
        this.eligibilityLoading.set(false);
      },
    });
  }

  openOverride(): void {
    if (!this.overrideActions().canRequest) return;
    this.overrideRationale.set('');
    this.overrideRef.set('');
    this.overrideError.set(null);
    this.overrideField.set(null);
    this.overrideOpen.set(true);
  }

  /** Demande de saut d'étape au Country Director ; la proposition reste dans la file jusqu'à sa décision. */
  submitOverride(): void {
    const d = this.detail();
    if (!d || this.overrideBusy()) return;
    const err = overrideFormError(this.overrideRationale(), this.overrideRef());
    if (err) {
      this.overrideField.set(err.field);
      this.overrideError.set(this.translate.instant(err.key, { min: RATIONALE_MIN, max: err.field === 'rationale' ? TEXT_MAX : OVERRIDE_REF_MAX }));
      return;
    }
    this.overrideBusy.set(true);
    this.svc.requestOverride(d.row.id, {
      rationale: this.overrideRationale().trim(), communicationRef: this.overrideRef().trim(),
    }).subscribe({
      next: () => {
        this.overrideBusy.set(false);
        this.overrideOpen.set(false);
        this.toast.success(this.translate.instant('RECOUVREMENT.OVERRIDE.REQUESTED'));
        this.loadEligibility(d.row.id);
      },
      error: e => {
        this.overrideBusy.set(false);
        this.overrideField.set(null);
        this.overrideError.set(serverMessage(e, this.translate.instant('RECOUVREMENT.OVERRIDE.ERRORS.SAVE')));
      },
    });
  }

  readonly drawerConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('RECOUVREMENT.QUEUE.PANEL.TITLE'),
      icon:       'forward_to_inbox',
      side:       'right',
      width:      '640px',
      closeLabel: this.translate.instant('RECOUVREMENT.QUEUE.PANEL.CLOSE'),
      showToggle: false,
    };
  });

  readonly logActionOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return DUNNING_LOG_ACTIONS.map(a => ({ value: a, label: this.translate.instant(`RECOUVREMENT.QUEUE.LOG.ACTION_${a}`) }));
  });

  /** Ouvre le panneau d'un événement ; `syncUrl` pose `?event=` pour qu'un rechargement le rouvre. */
  openEvent(eventId: number, syncUrl: boolean): void {
    this.openingId = eventId;
    this.drawerOpen.set(true);
    this.detail.set(null);
    this.detailError.set(null);
    this.detailLoading.set(true);
    this.sendNotes.set('');
    this.logNotes.set('');
    this.logEvidence.set('');
    this.logError.set(null);
    this.logAction.set('CALL_LOGGED');
    this.eligibility.set(null);
    this.eligibilityFailed.set(false);
    this.overrideOpen.set(false);
    this.overrideError.set(null);
    if (syncUrl) this.setEventParam(eventId);
    this.svc.detail(eventId).subscribe({
      next: d => {
        if (this.openingId !== eventId) return;
        this.detail.set(d);
        this.draftSubject.set(d.draftSubject ?? '');
        this.draftBody.set(d.draftBody ?? '');
        this.draftLang.set((d.language ?? '').toUpperCase() === 'EN' ? 'EN' : 'FR');
        this.detailLoading.set(false);
        this.openingId = null;
        this.loadEligibility(eventId);
      },
      error: err => {
        if (this.openingId !== eventId) return;
        this.detailError.set(serverMessage(err, this.translate.instant('RECOUVREMENT.QUEUE.PANEL.ERROR_LOAD')));
        this.detailLoading.set(false);
        this.openingId = null;
      },
    });
  }

  onDrawerOpenChange(open: boolean): void {
    this.drawerOpen.set(open);
    if (!open) this.closePanel();
  }

  closePanel(): void {
    this.drawerOpen.set(false);
    this.detail.set(null);
    this.openingId = null;
    this.setEventParam(null);
  }

  private setEventParam(eventId: number | null): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { event: eventId },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Autre langue : le serveur rend le modèle de cette langue (le texte saisi est remplacé). */
  changeLanguage(lang: DunningLang): void {
    const d = this.detail();
    if (!d || lang === this.draftLang() || this.previewLoading()) return;
    const previous = this.draftLang();
    this.draftLang.set(lang);
    this.previewLoading.set(true);
    this.svc.preview({ invoiceId: d.row.invoiceId, stepCode: d.row.stepCode, language: lang }).subscribe({
      next: draft => {
        this.previewLoading.set(false);
        if (!draft?.available) {
          this.draftLang.set(previous);
          this.toast.warning(this.translate.instant('RECOUVREMENT.QUEUE.PANEL.NO_TEMPLATE_LANG'));
          return;
        }
        this.draftSubject.set(draft.subject ?? '');
        this.draftBody.set(draft.body ?? '');
        // Le serveur retombe sur l'autre langue quand celle demandée n'a pas de modèle.
        const served = (draft.language ?? lang).toUpperCase() === 'EN' ? 'EN' : 'FR';
        this.draftLang.set(served);
        if (served !== lang) this.toast.warning(this.translate.instant('RECOUVREMENT.QUEUE.PANEL.NO_TEMPLATE_LANG'));
      },
      error: err => {
        this.previewLoading.set(false);
        this.draftLang.set(previous);
        this.toast.error(serverMessage(err, this.translate.instant('RECOUVREMENT.QUEUE.PANEL.ERROR_PREVIEW')));
      },
    });
  }

  readonly sendDisabled = computed(() =>
    this.busy() || this.previewLoading() || !this.draftSubject().trim() || !this.draftBody().trim()
    || !(this.detail()?.recipientsCount));

  /** Confirmation, puis envoi. Le serveur décide (garde-fou) si un courriel part réellement. */
  confirmSend(): void {
    const d = this.detail();
    if (!d || this.sendDisabled()) return;
    const t = (key: string, p?: Record<string, unknown>) => this.translate.instant(key, p);
    const bannerKey = this.mailBannerKey();
    const body = t('RECOUVREMENT.QUEUE.SEND.CONFIRM_BODY', {
      n: d.recipientsCount, invoice: d.row.invoiceNumber ?? '',
    }) + (bannerKey ? ` ${t(bannerKey)}` : '');
    this.modal.open({
      title: t('RECOUVREMENT.QUEUE.SEND.CONFIRM_TITLE'),
      icon: 'send',
      body,
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('RECOUVREMENT.QUEUE.SEND.CONFIRM_OK'), variant: 'primary', icon: 'send',
          action: r => { r.close(); this.send(d); } },
      ],
    });
  }

  private send(d: DunningEventDetail): void {
    this.busy.set(true);
    this.svc.send(d.row.id, {
      subject:  this.draftSubject().trim(),
      body:     this.draftBody(),
      language: this.draftLang(),
      notes:    this.sendNotes().trim() || null,
    }).subscribe({
      next:  res => { this.busy.set(false); this.handleSendResult(d, res); },
      error: err => {
        this.busy.set(false);
        this.toast.error(serverMessage(err, this.translate.instant('RECOUVREMENT.QUEUE.SEND.ERROR')));
      },
    });
  }

  /** SENT / SUNK : succès, la ligne quitte la file. Sinon : avertissement, la ligne reste. */
  private handleSendResult(d: DunningEventDetail, res: DunningActionResult): void {
    if (sendOutcomeKind(res) === 'done') {
      const key = (res.mailOutcome ?? '').toUpperCase() === 'SUNK'
        ? 'RECOUVREMENT.QUEUE.SEND.SUCCESS_SUNK' : 'RECOUVREMENT.QUEUE.SEND.SUCCESS_SENT';
      this.toast.success(res.message || this.translate.instant(key), this.translate.instant(key));
      this.removeHandled(d);
    } else {
      this.toast.warning(res.message || this.translate.instant('RECOUVREMENT.QUEUE.SEND.NOT_SENT'),
        this.translate.instant('RECOUVREMENT.QUEUE.SEND.NOT_SENT'));
    }
  }

  readonly logDisabled = computed(() => this.busy() || !this.logNotes().trim());

  submitLog(): void {
    const d = this.detail();
    if (!d || this.busy()) return;
    if (!this.logNotes().trim()) {
      this.logError.set(this.translate.instant('RECOUVREMENT.QUEUE.LOG.NOTES_REQUIRED'));
      return;
    }
    this.logError.set(null);
    this.busy.set(true);
    this.svc.log(d.row.id, {
      action: this.logAction(),
      notes: this.logNotes().trim(),
      evidenceRef: this.logEvidence().trim() || null,
    }).subscribe({
      next: () => {
        this.busy.set(false);
        this.toast.success(this.translate.instant('RECOUVREMENT.QUEUE.LOG.SUCCESS'));
        this.removeHandled(d);
      },
      error: err => {
        this.busy.set(false);
        this.logError.set(serverMessage(err, this.translate.instant('RECOUVREMENT.QUEUE.LOG.ERROR')));
      },
    });
  }

  onLogActionChange(selected: string[]): void {
    const v = selected[0] as DunningLogAction | undefined;
    if (v && DUNNING_LOG_ACTIONS.includes(v)) this.logAction.set(v);
  }

  /** Palier J+120 : la demande de contentieux se fait sur la fiche (dialogue ouvert par `?action=`). */
  requestContentious(): void {
    const d = this.detail();
    if (!d) return;
    this.router.navigate(['..', d.row.invoiceId], { relativeTo: this.route, queryParams: { action: 'contentious' } });
  }

  private removeHandled(d: DunningEventDetail): void {
    this.allRows.set(withoutEvent(this.allRows(), d.row.id));
    this.counts.set(decrementCount(this.counts(), d.row.stepCode));
    if (this.currentPage() > 0 && this.currentPage() >= this.totalPages()) this.currentPage.set(this.totalPages() - 1);
    this.closePanel();
  }
}
