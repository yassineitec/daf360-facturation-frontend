import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { CountryPickerService } from '../../../core/country-picker.service';
import { Router, ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  selectCurrentUser, selectSelectedCountryId,
  ButtonComponent, FilterField, FilterResult, MetricCardComponent, MetricCardOptions,
  MetricDelta, PageComponent, PageHeaderComponent, PaginationComponent,
  SearchToolbarComponent, SearchToolbarFilterConfig, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { PaymentService } from '../payment.service';
import { AgingDistribution, AgingFilter, AgingRow, PaymentsDashboardStats } from '../payment.model';
import { AgingDistributionSectionComponent } from './aging-distribution-section.component';
import { asReceivableFilter, receivableFilterOptions, trancheOptions } from './aging-distribution.logic';
import { PermissionDirective } from '../../../shared/permission.directive';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { TableSort, sortParam } from '../../../shared/table-tools';
import { AgingCardsSectionComponent } from './aging-cards-section.component';
import { AgingTableSectionComponent } from './aging-table-section.component';
import { PaymentsDashboardStateService } from './payments-dashboard-state.service';
import { ExportService } from '../../../core/export.service';
import { AffaireService } from '../../affaires/affaire.service';
import { AffaireListItem, ClientDto, PaysRefDto, paysLabel } from '../../affaires/affaire.model';
import { INVOICE_STATUT_CONFIG } from '../../invoicing/invoice.model';
import { ReminderRuleService } from '../reminder-rule.service';
import { ReminderRule } from '../reminder-rule.model';
import { McrCardComponent } from '../recouvrement-mcr/mcr-card.component';
import { mcrFocusFromParams } from '../recouvrement-mcr/mcr.logic';

/** Statuts listés par la balance âgée (factures ouvertes). */
const AGING_STATUTS = ['EMITTED', 'SENT', 'PARTIALLY_PAID'] as const;
/** Valeur du filtre « Dernière relance » pour une facture jamais relancée (côté serveur aussi). */
const REMINDER_NONE = '__NONE__';

type ViewMode = 'grid' | 'list';

import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';

/** Guide de la page — chaque `target` est un `data-guide` du gabarit. */
const GUIDE_STEPS: GuideStep[] = [
  { icon: 'request_quote', titleKey: 'GUIDE.COLLECTIONS.INTRO_TITLE', textKey: 'GUIDE.COLLECTIONS.INTRO_TEXT' },
  { icon: 'monitoring', titleKey: 'GUIDE.COLLECTIONS.KPIS_TITLE', textKey: 'GUIDE.COLLECTIONS.KPIS_TEXT', target: 'collections-kpis' },
  { icon: 'search', titleKey: 'GUIDE.COLLECTIONS.TOOLBAR_TITLE', textKey: 'GUIDE.COLLECTIONS.TOOLBAR_TEXT', target: 'collections-toolbar' },
  { icon: 'grid_view', titleKey: 'GUIDE.COLLECTIONS.LIST_TITLE', textKey: 'GUIDE.COLLECTIONS.LIST_TEXT', target: 'collections-list' },
  { icon: 'notifications', titleKey: 'GUIDE.COLLECTIONS.REMINDER_TITLE', textKey: 'GUIDE.COLLECTIONS.REMINDER_TEXT', target: 'collections-list' },
  { icon: 'account_balance', titleKey: 'GUIDE.COLLECTIONS.RECON_TITLE', textKey: 'GUIDE.COLLECTIONS.RECON_TEXT' },
  { icon: 'help', titleKey: 'GUIDE.COLLECTIONS.END_TITLE', textKey: 'GUIDE.COLLECTIONS.END_TEXT' },
];

@Component({
  selector: 'app-payments-dashboard',
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, PermissionDirective, PageComponent, PageHeaderComponent, ButtonComponent,
    MetricCardComponent, SearchToolbarComponent, PaginationComponent, DisplayCurrencyPipe,
    AgingCardsSectionComponent, AgingTableSectionComponent, PageGuideComponent,
    AgingDistributionSectionComponent, McrCardComponent,
  ],
  host: { class: 'block' },
  // Conversion du P&L : TTC au taux moyen du mois d'émission, reste dû au taux de fin du mois en
  // cours (voir MonthlyCurrencyRateService) ; les tuiles sont converties par le serveur.
  providers: [{ provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './payments-dashboard.component.html',
})
export class PaymentsDashboardComponent implements OnInit {
  /** Sélecteur de pays : seulement les pays qui ont des factures émises (liste complète rendue en quittant la page). */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    picker.restrictWhileAlive(this, picker.usedPays('recouvrement'), inject(DestroyRef));
  })();

  readonly guideSteps = GUIDE_STEPS;

  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(AgingTableSectionComponent);

  private readonly svc       = inject(PaymentService);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);
  private readonly reminderRuleSvc = inject(ReminderRuleService);

  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  // ── Pays : le drapeau de la navbar (store partagé avec le shell) ───────────
  private readonly ngrx        = inject(Store);
  private readonly affaireSvc  = inject(AffaireService);
  private readonly currentUser = toSignal(this.ngrx.select(selectCurrentUser));
  /** Ids FINANCE de tous les drapeaux cochés (`178,63`) ; undefined = « Tous les pays ». */
  private readonly headerPaysList = inject(HeaderPaysService).paysList;

  /**
   * Les pays de la BALANCE ÂGÉE (liste et export) : tous les drapeaux cochés ; null = tout
   * le périmètre du rôle. Chaque ligne porte sa devise, la liste peut donc mélanger les pays.
   */
  readonly rowsPays = computed<string | null>(() => this.headerPaysList() ?? null);

  /**
   * Le pays des KPI (tuiles de montants) : UN pays — la devise de la barre ne convertit pas,
   * des TND et des EGP ne s'additionnent pas. Un drapeau → ce pays ; aucun → null (le
   * serveur prend le pays de l'utilisateur) ; plusieurs → le pays de l'utilisateur s'il est
   * coché, sinon le premier coché. La mention « Montants : … » sous les tuiles le dit.
   */
  readonly paysId = computed<number | null>(() => {
    const ids = (this.rowsPays() ?? '').split(',').map(Number).filter(id => Number.isInteger(id) && id > 0);
    if (ids.length <= 1) return ids[0] ?? null;
    const iso = (this.currentUser()?.isoCode ?? '').toUpperCase();
    const own = this.paysList().find(p => (p.isoCode ?? '').toUpperCase() === iso)?.id;
    return own != null && ids.includes(own) ? own : ids[0];
  });
  private loadedPaysKey: string | undefined = undefined;
  /** Drapeaux + pays des KPI : recharger dès que l'un des deux change. */
  private readonly paysKey = computed(() => `${this.rowsPays() ?? ''}|${this.paysId() ?? ''}`);
  private readonly paysList = signal<PaysRefDto[]>([]);

  /**
   * Carte MCR (F.06 phase 2, WP2F.1) : l'entité des tuiles, sauf lien d'une alerte MCR_DRIFT
   * (`?mcr=AAAA-MM-JJ&mcrPaysId=…`) qui désigne l'entité et le jour à montrer.
   */
  private readonly queryParams = toSignal(this.route.queryParamMap);
  readonly mcrFocus = computed(() => {
    const q = this.queryParams();
    return mcrFocusFromParams(q?.get('mcr'), q?.get('mcrPaysId'));
  });
  readonly mcrPaysId = computed<number | null>(() => this.mcrFocus()?.paysId ?? this.paysId());

  /** « Montants : Tunisie (EUR) » sous les KPI — dit de quel pays sont les chiffres. */
  readonly kpiScopeLabel = computed<string | null>(() => {
    this.translate.currentLang();
    const s = this.stats();
    if (!s) return null;
    // Drapeau : id FINANCE (déjà traduit). « Tous les pays » : le pays de l'utilisateur, cherché
    // par code ISO — l'id du jeton est un id RH, qui ne désigne pas le même pays en finance.
    const id   = this.paysId();
    const iso  = (this.currentUser()?.isoCode ?? '').toUpperCase();
    const pays = id != null
      ? this.paysList().find(p => p.id === id)
      : this.paysList().find(p => (p.isoCode ?? '').toUpperCase() === iso);
    if (!pays) return null;
    return this.translate.instant('HOME.KPI.SCOPE', {
      country:  paysLabel(pays, this.translate.currentLang()),
      currency: s.devise ?? '',
    });
  });

  /** Changement de drapeau : KPI et balance rechargés, page 0 (premier passage après ngOnInit). */
  private readonly followHeaderCountry = effect(() => {
    const key = this.paysKey();
    untracked(() => {
      if (key === this.loadedPaysKey) return;
      this.loadedPaysKey = key;
      this.currentPage.set(0);
      this.loadStats();
      this.loadRows();
      this.loadAffaireOptions();
    });
  });

  stats  = signal<PaymentsDashboardStats | null>(null);
  /** Distribution par tranche de l'entité des tuiles (F.06 WP1F.5) ; null = indisponible. */
  readonly agingDistribution = signal<AgingDistribution | null>(null);
  readonly agingLoading      = signal(false);
  error  = signal<string | null>(null);

  totalElements = signal(0);
  totalPages    = signal(0);
  currentPage   = signal(0);
  /** Tri serveur choisi dans l'en-tête du tableau (clé de colonne), `null` = ordre par défaut. */
  readonly sort = signal<TableSort | null>(null);
  pageSize      = signal(20);

  /** `firstLoad` drives the whole-page skeleton, `loadingRows` only the section (§5). */
  firstLoad   = signal(true);
  loadingRows = signal(false);

  readonly rows = signal<AgingRow[]>([]);

  searchText      = signal('');
  filterAffaireId = signal('');
  filterClientId  = signal('');
  filterDateRange = signal<Date[] | null>(null);
  filterOverdueOnly = signal(false);
  /** Statut ouvert (EMITTED, SENT, PARTIALLY_PAID) ; '' = tous. */
  filterStatut     = signal('');
  /** THIRD_PARTY / INTER_COMPANY ; '' = tous. */
  filterClientType = signal('');
  /** Tranche de retard : code de l'entité (NOT_DUE, 1-30…, 361+) ou ancien code ; '' = toutes. */
  filterTranche    = signal('');
  /** Dernière relance envoyée : `__NONE__` = jamais relancée, sinon code du palier ; '' = toutes. */
  filterReminder   = signal('');
  /** Statut de la créance (OPEN, PARTIALLY_PAID, DISPUTED, CONTENTIOUS, WRITTEN_OFF) ; '' = tous. */
  filterReceivableStatus = signal('');
  viewMode        = signal<ViewMode>('grid');

  private readonly listState = inject(PaymentsDashboardStateService);

  /**
   * Chaque changement de filtre, de tri, de page ou de vue est mémorisé, pour que le
   * retour depuis une fiche (fil d'Ariane) retrouve la liste telle qu'on l'a quittée.
   * Le premier passage a lieu après `ngOnInit`, donc après la restauration : il réécrit
   * l'état restauré, sans l'écraser par des valeurs vides.
   */
  private readonly persistState = effect(() => {
    this.listState.save({
      searchText:  this.searchText(),
      affaireId:   this.filterAffaireId(),
      clientId:    this.filterClientId(),
      dateRange:   this.filterDateRange(),
      overdueOnly: this.filterOverdueOnly(),
      statut:      this.filterStatut(),
      clientType:  this.filterClientType(),
      tranche:     this.filterTranche(),
      reminder:    this.filterReminder(),
      receivableStatus: this.filterReceivableStatus(),
      sort:        this.sort(),
      page:        this.currentPage(),
      pageSize:    this.pageSize(),
      viewMode:    this.viewMode(),
    });
  });

  /**
   * Avant le premier rendu : `daf-filter` ne lit `initialValues` qu'une fois, le panneau
   * doit donc naître avec les valeurs restaurées.
   */
  private restoreState(): void {
    const s = this.listState.restore();
    if (!s) return;
    this.searchText.set(s.searchText);
    this.filterAffaireId.set(s.affaireId);
    this.filterClientId.set(s.clientId);
    this.filterDateRange.set(s.dateRange);
    this.filterOverdueOnly.set(s.overdueOnly);
    this.filterStatut.set(s.statut ?? '');
    this.filterClientType.set(s.clientType ?? '');
    this.filterTranche.set(s.tranche ?? '');
    this.filterReminder.set(s.reminder ?? '');
    this.filterReceivableStatus.set(s.receivableStatus ?? '');
    this.sort.set(s.sort);
    this.currentPage.set(s.page);
    this.pageSize.set(s.pageSize);
    this.viewMode.set(s.viewMode);
  }

  /**
   * Complete literal Tailwind classes on lib tokens (UI-PLAYBOOK §3/§4).
   *
   * These four tiles previously passed **raw hex** (`iconColor: '#1d2b3e'`,
   * `valueColor: '#DC2626'`, `iconBg: '#e8ecf2'`, …). The component interpolates those
   * straight into a `class` attribute, where a hex is not a valid class name — so every
   * icon, background and value colour on this page rendered uncoloured. This is the
   * page the playbook flagged for exactly that.
   */
  readonly kpiPending = computed<MetricCardOptions>(() => ({
    icon: 'hourglass_empty', iconColor: 'text-primary', iconBg: 'bg-primary/10',
    deltaColor: 'text-on-surface-variant',
    ...this.help('PENDING'),
  }));
  readonly kpiOverdue = computed<MetricCardOptions>(() => ({
    icon: 'warning', iconColor: 'text-warning', iconBg: 'bg-warning/10',
    valueColor: 'text-warning', deltaColor: 'text-on-surface-variant',
    ...this.help('OVERDUE'),
  }));
  readonly kpiCollected = computed<MetricCardOptions>(() => ({
    icon: 'payments', iconColor: 'text-teal', iconBg: 'bg-teal/10',
    ...this.help('COLLECTED_MONTH'),
  }));
  /**
   * La tranche la plus ancienne. Rouge quand elle n'est pas vide, neutre sinon : une
   * balance âgée sans créance à plus de 90 jours est une bonne nouvelle, pas une alerte
   * à zéro. Classes Tailwind littérales et complètes (UI-PLAYBOOK §3).
   */
  readonly kpiPlus90 = computed<MetricCardOptions>(() => ({
    icon: 'hourglass_bottom',
    ...((this.stats()?.plus90Count ?? 0) > 0
      ? { iconColor: 'text-danger', iconBg: 'bg-danger/10',
          valueColor: 'text-danger', deltaColor: 'text-danger' }
      : { iconColor: 'text-secondary', iconBg: 'bg-secondary/10',
          deltaColor: 'text-on-surface-variant' }),
    ...this.help('PLUS_90'),
  }));

  /**
   * Ce que la tuile mesure, révélé au survol. Ces quatre chiffres sont **nets des
   * règlements reçus** et la nuance ne se lit nulle part sur l'écran : « en attente »
   * pourrait tout aussi bien vouloir dire « total facturé non soldé ». Le texte le dit.
   *
   * Le popover est une **annotation** (voir `MetricCardOptions.help`) : il ne porte
   * jamais une valeur dont l'utilisateur a besoin — un écran tactile ne le verra pas.
   */
  private help(kpi: string): Pick<MetricCardOptions, 'help' | 'helpTitle'> {
    this.translate.currentLang();
    return {
      helpTitle: this.translate.instant(`PAYMENTS.DASHBOARD.KPI.${kpi}`),
      help:      this.translate.instant(`PAYMENTS.DASHBOARD.KPI.${kpi}_HELP`),
    };
  }

  /**
   * Les quatre tuiles portent maintenant toutes un **montant** comme valeur, et le
   * décompte de factures en second plan. C'était l'inverse pour « en retard » : un
   * nombre de factures au milieu de trois montants, qui se comparait à la mauvaise
   * chose. Le montant est ce sur quoi porte la décision de relancer ; le nombre dit
   * seulement sur combien de dossiers il se répartit.
   *
   * ⚠️ `direction` est volontairement absent. Il ne sert qu'à choisir une couleur par
   * défaut (`deltaColorClass`), et l'ancien `direction: 'down'` peignait donc le montant
   * en retard de la couleur d'une baisse — sur un chiffre qui n'est pas une variation :
   * rien ici ne compare deux périodes. `deltaColor` dit la couleur voulue, sans prétendre
   * à un sens de variation.
   */
  readonly overdueDelta = computed<MetricDelta | null>(() => {
    const s = this.stats();
    if (!s) return null;
    this.translate.currentLang();
    return { value: this.translate.instant('PAYMENTS.DASHBOARD.KPI.INVOICE_COUNT', { n: s.enRetardCount }) };
  });

  readonly plus90Delta = computed<MetricDelta | null>(() => {
    const s = this.stats();
    if (!s) return null;
    this.translate.currentLang();
    return { value: this.translate.instant('PAYMENTS.DASHBOARD.KPI.INVOICE_COUNT', { n: s.plus90Count }) };
  });

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('PAYMENTS.DASHBOARD.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('PAYMENTS.DASHBOARD.VIEW_LIST') },
    ];
  });

  /**
   * Listes de choix des filtres Affaire et Client : on choisit par nom / référence, la
   * valeur envoyée reste l'id attendu par GET /payments/aging. Les affaires suivent les
   * drapeaux de la barre (toutes sur « Tous les pays »).
   */
  private readonly clients  = signal<ClientDto[]>([]);
  private readonly affaires = signal<AffaireListItem[]>([]);

  private readonly clientOptions = computed(() =>
    this.clients()
      .map(c => ({ value: String(c.id), label: c.clientName }))
      .sort((a, b) => a.label.localeCompare(b.label)));

  private readonly affaireOptions = computed(() =>
    this.affaires()
      .map(a => ({ value: String(a.id), label: a.intitule ? `${a.reference} — ${a.intitule}` : a.reference }))
      .sort((a, b) => a.label.localeCompare(b.label)));

  private loadAffaireOptions(): void {
    const paysId = this.rowsPays();
    this.affaireSvc.getAffaires({ size: 200, paysId }).subscribe({
      next:  page => { if (paysId === this.rowsPays()) this.affaires.set(page.content); },
      error: () => this.affaires.set([]),
    });
  }

  /**
   * Paliers de relance (règles configurables, libellés en base) : un code peut exister au
   * niveau du groupe ET d'une entité — une seule option par code. « Jamais relancée » en tête.
   */
  private readonly reminderRules = signal<ReminderRule[]>([]);
  private readonly reminderOptions = computed(() => {
    const lang = this.translate.currentLang();
    const byCode = new Map<string, string>();
    for (const r of this.reminderRules()) {
      if (!byCode.has(r.code)) byCode.set(r.code, (lang === 'en' ? r.labelEn : r.labelFr) || r.code);
    }
    return [
      { value: REMINDER_NONE, label: this.translate.instant('PAYMENTS.DASHBOARD.FILTER.REMINDER_NONE') },
      ...[...byCode].map(([value, label]) => ({ value, label })),
    ];
  });

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const all = t('PAYMENTS.DASHBOARD.FILTER.ALL');
    return [
      // Tranches de l'entité (GET /recouvrement/aging, F.06 WP1F.5) ; anciennes tant qu'elles
      // ne sont pas connues — le serveur accepte les deux.
      { name: 'tranche',     label: t('PAYMENTS.DASHBOARD.FILTER.TRANCHE'), type: 'select', placeholder: all,
        options: trancheOptions(this.agingDistribution(), this.translate.currentLang(),
          code => t(`PAYMENTS.DASHBOARD.FILTER.TRANCHE_${code}`), untracked(() => this.filterTranche())) },
      { name: 'reminder',    label: t('PAYMENTS.DASHBOARD.FILTER.REMINDER'), type: 'select', placeholder: all,
        options: this.reminderOptions() },
      { name: 'receivableStatus', label: t('RECOUVREMENT.CASE.RECEIVABLE_STATUS'), type: 'select', placeholder: all,
        options: receivableFilterOptions(t) },
      { name: 'statut',      label: t('PAYMENTS.DASHBOARD.FILTER.STATUT'), type: 'select', placeholder: all,
        options: AGING_STATUTS.map(s => ({ value: s, label: t(INVOICE_STATUT_CONFIG[s].label) })) },
      { name: 'clientType',  label: t('CLIENTS.FORM.CLIENT_TYPE_LABEL'), type: 'select', placeholder: all,
        options: [
          { value: 'THIRD_PARTY',   label: t('CLIENTS.FORM.CLIENT_TYPE_THIRD_PARTY') },
          { value: 'INTER_COMPANY', label: t('CLIENTS.FORM.CLIENT_TYPE_INTER_COMPANY') },
        ] },
      { name: 'affaireId',   label: t('PAYMENTS.DASHBOARD.FILTER.AFFAIRE'), type: 'select', searchable: true,
        placeholder: all, options: this.affaireOptions() },
      { name: 'clientId',    label: t('PAYMENTS.DASHBOARD.FILTER.CLIENT'),  type: 'select', searchable: true,
        placeholder: all, options: this.clientOptions() },
      { name: 'dates',       label: t('PAYMENTS.DASHBOARD.FILTER.PERIOD'),  type: 'daterange', placeholder: t('PAYMENTS.DASHBOARD.FILTER.DATE_PH')    },
      { name: 'overdueOnly', label: t('PAYMENTS.DASHBOARD.FILTER.OVERDUE_ONLY'), type: 'checkbox' },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('PAYMENTS.DASHBOARD.FILTER.PANEL_TITLE'),
      applyLabel:   t('PAYMENTS.DASHBOARD.FILTER.APPLY'),
      cancelLabel:  t('PAYMENTS.COMMON.CANCEL'),
      resetLabel:   t('PAYMENTS.DASHBOARD.FILTER.RESET'),
      triggerLabel: t('PAYMENTS.DASHBOARD.FILTER.FILTERS'),
      // Seeded once, in the panel's internal shape (§10b).
      initialValues: {
        affaireId:   this.filterAffaireId(),
        clientId:    this.filterClientId(),
        dates:       this.filterDateRange(),
        overdueOnly: this.filterOverdueOnly(),
        tranche:     this.filterTranche(),
        reminder:    this.filterReminder(),
        statut:      this.filterStatut(),
        clientType:  this.filterClientType(),
        receivableStatus: this.filterReceivableStatus(),
      },
    };
  });

  ngOnInit(): void {
    this.restoreState();
    this.affaireSvc.getPays().subscribe(list => this.paysList.set(list));
    this.affaireSvc.getClients().subscribe(list => this.clients.set(list));
    this.reminderRuleSvc.list().subscribe({
      next:  list => this.reminderRules.set(list),
      error: () => this.reminderRules.set([]),   // « Jamais relancée » reste proposé
    });
    this.loadAffaireOptions();
    this.loadedPaysKey = this.paysKey();
    this.loadStats();
    this.loadRows();
  }

  private readonly displayCurrency = inject(CurrencyDisplayService);
  private statsCurrencyAsked: string | null = null;
  /** Tuiles converties côté serveur : changer de devise les redemande. */
  private readonly reloadStatsOnCurrency = effect(() => {
    const cur = this.displayCurrency.selectedCurrency();
    if (this.statsCurrencyAsked === null || cur === this.statsCurrencyAsked) return;
    untracked(() => this.loadStats());
  });

  /** Bumped à chaque demande de tuiles : seule la réponse aux derniers critères est gardée. */
  private statsSeq = 0;

  loadStats(): void {
    const seq = ++this.statsSeq;
    const paysId = this.paysId();
    const currency = this.displayCurrency.selectedCurrency();
    this.statsCurrencyAsked = currency;
    // Mêmes critères que la liste : les tuiles suivent la recherche et les filtres.
    this.svc.getStats(paysId, currency, this.criteria()).subscribe({
      next:  s  => { if (seq === this.statsSeq) this.stats.set(s); },
      // The tiles fall back to "—" on their own; a stats failure must not blank the list.
      error: () => { if (seq === this.statsSeq) this.stats.set(null); },
    });
    this.loadAgingDistribution(paysId, currency);
  }

  /** Même pays et même devise que les tuiles : rechargée avec elles. */
  private loadAgingDistribution(paysId: number | null, currency: string): void {
    this.agingLoading.set(true);
    this.svc.getAgingDistribution(paysId, currency).subscribe({
      next: d => {
        if (paysId !== this.paysId() || currency !== this.statsCurrencyAsked) return;
        this.agingDistribution.set(d);
        this.agingLoading.set(false);
      },
      // Section seule en « indisponible » : la liste et les tuiles restent.
      error: () => { this.agingDistribution.set(null); this.agingLoading.set(false); },
    });
  }

  /** Critères de la balance âgée, communs à la liste et aux tuiles. */
  private criteria(): Pick<AgingFilter, 'affaireId' | 'clientId' | 'from' | 'to' | 'overdueOnly' | 'search'> {
    const range = this.filterDateRange() ?? [];
    return {
      affaireId:   toId(this.filterAffaireId()),
      clientId:    toId(this.filterClientId()),
      from:        toIsoDate(range[0]),
      // Un seul jour choisi = ce jour-là (from = to), comme la liste des factures.
      to:          toIsoDate(range[1] ?? range[0]),
      overdueOnly: this.filterOverdueOnly() || undefined,
      search:      this.searchText().trim() || null,
    };
  }

  loadRows(): void {
    this.loadingRows.set(true);
    this.error.set(null);
    const filter: AgingFilter = {
      paysId:      this.rowsPays(),
      page:        this.currentPage(),
      size:        this.pageSize(),
      ...this.criteria(),
      sort:        sortParam(this.sort()),
      ...this.extraFilters(),
    };
    this.svc.getAgingRows(filter).subscribe({
      next: res => {
        // Page restaurée devenue hors limites (factures soldées entre-temps) :
        // on retombe sur la première plutôt que d'afficher une liste vide.
        if (res.content.length === 0 && this.currentPage() > 0) {
          this.currentPage.set(0);
          this.loadRows();
          return;
        }
        this.rows.set(res.content);
        this.totalElements.set(res.totalElements);
        this.totalPages.set(res.totalPages);
        this.loadingRows.set(false);
        this.firstLoad.set(false);
      },
      error: () => {
        this.error.set(this.translate.instant('PAYMENTS.DASHBOARD.ERROR_LOAD'));
        this.loadingRows.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  /** Nouveau tri d'en-tête → retour à la première page, triée par le serveur. */
  onSortChange(sort: TableSort | null): void {
    this.sort.set(sort);
    this.currentPage.set(0);
    this.loadRows();
  }

  /**
   * Recherche **serveur**, sur tout l'encours de l'entité — plus seulement sur la page
   * affichée. La toolbar débounce déjà à 300 ms, donc la frappe ne déclenche pas un appel
   * par caractère. Retour à la première page : les résultats d'une nouvelle recherche
   * n'ont rien à voir avec la page où l'on se trouvait.
   */
  onSearchTextChange(value: string): void {
    this.searchText.set(value);
    this.currentPage.set(0);
    this.loadRows();
    this.loadStats();
  }

  applyFilters(result: FilterResult): void {
    this.filterAffaireId.set((result['affaireId'] as string | null) ?? '');
    this.filterClientId.set((result['clientId'] as string | null) ?? '');
    const dates = result['dates'];
    this.filterDateRange.set(Array.isArray(dates) ? (dates as Date[]) : null);
    this.filterOverdueOnly.set(result['overdueOnly'] === true);
    this.filterTranche.set((result['tranche'] as string | null) ?? '');
    this.filterReminder.set((result['reminder'] as string | null) ?? '');
    this.filterStatut.set((result['statut'] as string | null) ?? '');
    this.filterClientType.set((result['clientType'] as string | null) ?? '');
    this.filterReceivableStatus.set((result['receivableStatus'] as string | null) ?? '');
    this.currentPage.set(0);
    this.loadRows();
    this.loadStats();
  }

  /** Statut, type de client, tranche, relance — mêmes valeurs pour la liste et l'export. */
  /** Filtres du panneau, envoyés à l'identique à la liste et à l'export Excel. */
  private extraFilters(): {
    statut: string | null; clientType: string | null; tranche: string | null; reminder: string | null;
    receivableStatus: string | null;
  } {
    return {
      statut:     this.filterStatut() || null,
      clientType: this.filterClientType() || null,
      tranche:    this.filterTranche() || null,
      reminder:   this.filterReminder() || null,
      receivableStatus: asReceivableFilter(this.filterReceivableStatus()),
    };
  }

  goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages()) return;
    this.currentPage.set(page);
    this.loadRows();
  }

  /** `pageSizeChange` fires alone — the page decides to go back to the first page (§7). */
  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.currentPage.set(0);
    this.loadRows();
  }

  /**
   * Export Excel de la balance âgée : mêmes filtres, recherche et tri que la liste, rejoués
   * par le serveur sans pagination (toutes les créances, pas seulement la page affichée).
   */
  exportExcel(): void {
    if (!this.totalElements()) return;
    const range = this.filterDateRange() ?? [];
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    this.exportSvc.download(
      this.exportSvc.aging({
        paysId:      this.rowsPays(),
        statsPaysId: this.paysId(),
        affaireId:   toId(this.filterAffaireId()),
        clientId:    toId(this.filterClientId()),
        from:        toIsoDate(range[0]),
        to:          toIsoDate(range[1] ?? range[0]),
        overdueOnly: this.filterOverdueOnly(),
        search:      this.searchText().trim() || null,
        sort:        sortParam(this.sort()),
        ...this.extraFilters(),
      }),
      `${this.translate.instant('PAYMENTS.DASHBOARD.TITLE')}_${day}.xlsx`, this.exporting);
  }

  /**
   * Ouvre la **fiche de recouvrement** de la facture, pas sa fiche de facturation.
   * Les deux existent et ne répondent pas à la même question : `/finance/invoicing/:id`
   * raconte le document (lignes, TVA, cycle de vie), `/finance/payments/:id` raconte
   * l'encaissement (retard, relances envoyées, règlements reçus, reste dû).
   */
  navigateToInvoice(id: number): void {
    this.router.navigate([id], { relativeTo: this.route });
  }

  private currencyLabel(value: number, devise: string): string {
    try {
      return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: devise }).format(value);
    } catch {
      return `${value.toLocaleString('fr-FR')} ${devise}`;
    }
  }
}

/**
 * `Date` → `YYYY-MM-DD` (jour LOCAL), la forme attendue par `AgingFilter.from` / `.to`.
 * Jamais `toISOString()` : il passe en UTC et, en Tunisie (UTC+1), le minuit local choisi
 * dans le calendrier devenait la veille — la période envoyée était décalée d'un jour.
 */
function toIsoDate(d: unknown): string | null {
  if (!(d instanceof Date)) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Free-text id field → a positive number, or null when blank/invalid. */
function toId(value: string): number | null {
  const n = Number(value);
  return value.trim() && Number.isFinite(n) && n > 0 ? n : null;
}
