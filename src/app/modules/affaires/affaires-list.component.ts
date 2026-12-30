import { Component, DestroyRef, OnInit, inject, signal, computed, viewChild, effect, untracked } from '@angular/core';
import { CountryPickerService } from '../../core/country-picker.service';
import { DatePipe } from '@angular/common';
import { Router, ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  selectSelectedCountryId,
  ButtonComponent, FilterField, FilterResult, MetricCardOptions, MetricDelta, ModalService, PageComponent,
  PageHeaderComponent, PaginationComponent, SearchToolbarComponent, SearchToolbarFilterConfig,
  MetricCardComponent, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { UserStore } from '../../core/user.store';
import { CurrencyContextService } from '../../core/currency-context.service';
import { ToastService } from '../../core/toast.service';
import { AffaireService } from './affaire.service';
import { AffaireFilter, AffaireListItem, DeletedAffaireItem, AffairesSummary, PaysRefDto, STATUT_LABELS, paysLabel } from './affaire.model';
import { distinctResponsables } from './affaire-display';
import { AffairesCardsSectionComponent } from './components/affaires-cards-section.component';
import { AffaireSort, AffairesTableSectionComponent } from './components/affaires-table-section.component';
import { DisplayCurrencyPipe } from '../../shared/display-currency.pipe';
import { CurrencyRateService } from '../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../core/monthly-currency-rate.service';
import { EmployeeAvatarService } from '../../core/employee-avatar.service';
import { ClientService } from '../clients/client.service';
import { BILLING_MODES } from './affaire-wizard.model';
import { enumLabel } from '../../shared/enum-labels';
import { AffairesListStateService } from './affaires-list-state.service';
import { ExportService } from '../../core/export.service';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';
import { HeaderPaysService } from '../../core/header-pays.service';
import { ExcelExportButtonComponent } from '../../shared/excel-export-button.component';

type ViewMode = 'grid' | 'list';

/** Guide de la page — chaque `target` est un `data-guide` du gabarit. */
const GUIDE_STEPS: GuideStep[] = [
  { icon: 'work',      titleKey: 'GUIDE.AFFAIRES.INTRO_TITLE',   textKey: 'GUIDE.AFFAIRES.INTRO_TEXT' },
  { icon: 'add',       titleKey: 'GUIDE.AFFAIRES.NEW_TITLE',     textKey: 'GUIDE.AFFAIRES.NEW_TEXT',     target: 'affaires-new' },
  { icon: 'monitoring', titleKey: 'GUIDE.AFFAIRES.KPIS_TITLE',   textKey: 'GUIDE.AFFAIRES.KPIS_TEXT',    target: 'affaires-kpis' },
  { icon: 'search',    titleKey: 'GUIDE.AFFAIRES.TOOLBAR_TITLE', textKey: 'GUIDE.AFFAIRES.TOOLBAR_TEXT', target: 'affaires-toolbar' },
  { icon: 'grid_view', titleKey: 'GUIDE.AFFAIRES.LIST_TITLE',    textKey: 'GUIDE.AFFAIRES.LIST_TEXT',    target: 'affaires-list' },
];

@Component({
  selector: 'app-affaires-list',
  imports: [ExcelExportButtonComponent, DatePipe, 
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, MetricCardComponent,
    SearchToolbarComponent, PaginationComponent, DisplayCurrencyPipe,
    AffairesCardsSectionComponent, AffairesTableSectionComponent, PageGuideComponent,
  ],
  // The deleted SCSS carried `:host { display: contents }` so `.affaires-page` could
  // own the flex chain; `daf-page` owns the rhythm now, so the host just needs to be
  // a block box for it to lay out against.
  host: { class: 'block' },
  // Même source de taux que la fiche affaire (taux mensuels, soldes au taux de fin de mois) :
  // un même montant affiche le même chiffre sur la liste et sur la fiche.
  providers: [{ provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './affaires-list.component.html',
})
export class AffairesListComponent implements OnInit {
  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(AffairesTableSectionComponent);

  private readonly svc            = inject(AffaireService);
  private readonly router         = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly translate      = inject(TranslateService);
  private readonly avatarSvc      = inject(EmployeeAvatarService);
  private readonly clientSvc      = inject(ClientService);
  private readonly listState      = inject(AffairesListStateService);
  private readonly store          = inject(UserStore);
  private readonly modals         = inject(ModalService);
  private readonly toast          = inject(ToastService);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly exportSvc      = inject(ExportService);
  private readonly countryPicker  = inject(CountryPickerService);
  private readonly destroyRef     = inject(DestroyRef);

  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  readonly guideSteps = GUIDE_STEPS;

  /** Même code que `DELETE /affaires/{id}` côté serveur. */
  readonly canDelete = computed(() => this.store.hasPermission('FACT_MANAGE_AFFAIRE'));

  /**
   * Chaque changement de filtre, de tri, de page ou de vue est mémorisé, pour que le
   * retour depuis le détail (fil d'Ariane « Affaires ») retrouve la liste telle
   * qu'on l'a quittée. Le premier passage a lieu après `ngOnInit`, donc après la
   * restauration : il réécrit l'état restauré, sans l'écraser par des valeurs vides.
   */
  private readonly persistState = effect(() => {
    this.listState.save({
      searchText:    this.searchText(),
      statut:        this.filterStatut(),
      clientId:      this.filterClientIds(),
      clientName:    this.clientName(),
      paysId:        this.filterPaysId(),
      responsableId: this.filterResponsableIds(),
      billingMode:   this.filterBillingMode(),
      clientType:    this.filterClientType(),
      dateDebut:     this.filterDateDebut(),
      wipPeriode:    this.filterWipPeriode(),
      sort:          this.sort(),
      sortParam:     this.sortParam(),
      page:          this.currentPage(),
      pageSize:      this.pageSize(),
      viewMode:      this.viewMode(),
    });
  });

  /** Photos RH des responsables de la page courante, par `userId`. */
  readonly avatarUrls = signal<Map<number, string>>(new Map());

  /**
   * Libellés des pays par id. Le endpoint de liste ne renvoie que `paysId` ; le
   * référentiel est petit, immuable et mémorisé pour la session par `AffaireService`,
   * donc une seule requête sert la liste entière, les deux vues et les changements de page.
   */
  private readonly paysList = signal<PaysRefDto[]>([]);
  /** id → nom du pays dans la langue de l'interface (recalculé au changement de langue). */
  readonly paysLabels = computed(() => {
    const lang = this.translate.currentLang();
    return new Map(this.paysList().map(p => [p.id, paysLabel(p, lang)]));
  });

  affaires      = signal<AffaireListItem[]>([]);
  error         = signal<string | null>(null);
  totalElements = signal(0);
  totalPages    = signal(0);
  currentPage   = signal(0);
  pageSize      = signal(20);

  /**
   * Two distinct states (UI-PLAYBOOK §5): `firstLoad` drives `daf-page [loading]`
   * (whole-page skeleton), `loading` drives the section's own skeleton so a search,
   * a filter or a page change never blanks the header and the KPI row.
   */
  firstLoad = signal(true);
  loading   = signal(false);

  searchText   = signal('');
  /** Statuts cochés (`statut` répété, filtre serveur) — vide = tous. */
  filterStatut = signal<string[]>([]);
  /**
   * Pays / entité de l'affaire (`paysId`, filtre serveur) — null = tous. C'est le drapeau de
   * la navbar (store partagé avec le shell) : le panneau de filtres n'a plus de champ Pays.
   */
  readonly filterPaysId = computed<string | null>(() => this.headerPaysList() ?? null);
  /** Multi-pays : ids FINANCE de tous les drapeaux cochés (`178,63`), traduits depuis les ids RH. */
  private readonly headerPaysList = inject(HeaderPaysService).paysList;
  /** Pays des données affichées — pour ne recharger que sur un VRAI changement de drapeau. */
  private loadedPaysId: string | null | undefined = undefined;

  /**
   * Changement de drapeau = nouveau jeu : page 0, liste et tuiles rechargées. Le premier
   * passage arrive après `ngOnInit`, qui a déjà chargé ce pays.
   */
  private readonly followHeaderCountry = effect(() => {
    const paysId = this.filterPaysId();
    untracked(() => {
      if (paysId === this.loadedPaysId) return;
      this.loadedPaysId = paysId;
      this.currentPage.set(0);
      this.load();
      this.loadSummary();
      this.loadDeleted();
    });
  });
  /** Managers cochés (`responsableId` répété, filtre serveur) — vide = tous. */
  filterResponsableIds = signal<string[]>([]);
  /** Modes de facturation cochés (`billingMode` répété, filtre serveur) — vide = tous. */
  filterBillingMode   = signal<string[]>([]);
  /** Types du client de l'affaire cochés (`clientType` répété, filtre serveur) : THIRD_PARTY (3rd) |
   *  INTER_COMPANY (Interco) — vide = tous. */
  filterClientType    = signal<string[]>([]);
  /** Période de début de l'affaire (`dateDebutFrom`/`dateDebutTo`, bornes incluses) — null = toutes. */
  filterDateDebut     = signal<Date[] | null>(null);
  /**
   * Période WIP (`wipFrom`/`wipTo`) : affaires qui ont au moins une saisie WIP (avancement
   * forfait ou TS, ligne de WIP livrable / régie / TS) sur ces dates — ex. novembre = toutes
   * les affaires avec un WIP de novembre. null = sans filtre.
   */
  filterWipPeriode    = signal<Date[] | null>(null);
  viewMode     = signal<ViewMode>('grid');
  /**
   * Tri serveur choisi dans l'en-tête du tableau : `sort` tel qu'affiché (graine de la
   * flèche), `sortParam` tel qu'envoyé à l'API. Il porte sur la LISTE seulement — les
   * tuiles (`/summary`) ne dépendent pas de l'ordre. Conservé entre cartes et liste.
   */
  readonly sort      = signal<AffaireSort | null>(null);
  private readonly sortParam = signal<string | null>(null);

  /**
   * Restriction à un client (`clientId`, filtre serveur). Elle arrive soit par
   * `?clientId=` — « Voir les affaires » depuis une fiche client —, soit par le panneau
   * de filtres. Dans les deux cas le bandeau de contexte la rappelle, avec son bouton
   * pour revenir à la liste complète.
   */
  filterClientIds = signal<string[]>([]);
  /** Le client du bandeau de contexte — seulement quand UN seul client est filtré. */
  readonly filterClientId = computed<number | null>(() => {
    const ids = this.filterClientIds();
    return ids.length === 1 ? Number(ids[0]) || null : null;
  });
  clientName     = signal<string | null>(null);

  /**
   * Clients actifs proposés dans le panneau (`GET /clients/dropdown`, déjà trié par nom
   * côté serveur). Vide si l'appel échoue — le filtre reste alors sans option.
   */
  private readonly clientOptions = signal<{ value: string; label: string }[]>([]);

  /** Utilisateurs proposés comme manager (`GET /ref/users`), triés par nom. Vide si l'appel échoue. */
  private readonly managerOptions = signal<{ value: string; label: string }[]>([]);

  /**
   * Agrégats des tuiles, renvoyés par `GET /affaires/summary` sur l'ENSEMBLE du jeu
   * filtré. Ils étaient auparavant sommés sur `affaires()`, c'est-à-dire sur les 20
   * lignes affichées : « Budget total » changeait donc à chaque page tournée et ne
   * comptait jamais le reste du portefeuille.
   */
  readonly summary = signal<AffairesSummary | null>(null);
  /** Un total du résumé repose sur un taux provisoire côté serveur : tuiles « ≈ ». */
  readonly summaryFxApprox = computed(() => this.summary()?.fxApproximate ?? false);

  /**
   * Devise des montants renvoyés — 'EUR', converti côté serveur. Elle était codée en
   * dur à 'TND' dans le gabarit : le pipe reconvertissait donc des euros comme s'ils
   * étaient des dinars et affichait un budget divisé par plus de trois.
   */
  readonly summaryCurrency = computed(() => this.summary()?.devise ?? this.currencyContext.defaultCurrency() ?? 'EUR');

  readonly statsActives     = computed(() => this.summary()?.actives     ?? 0);
  readonly statsSuspendu    = computed(() => this.summary()?.suspendues  ?? 0);
  readonly statsRafTotal    = computed(() => this.summary()?.rafTotal    ?? 0);
  readonly statsBudgetTotal = computed(() => this.summary()?.budgetTotal ?? 0);

  /**
   * Complete literal Tailwind classes on lib tokens (UI-PLAYBOOK §3/§4) — the tiles
   * used to be `app-affaire-kpi-card`, which pushed raw `rgba()` / `#ba1a1a` values
   * through `[style]` bindings and carried its own 50 lines of card SCSS.
   */
  readonly kpiActive  : MetricCardOptions = { icon: 'work',                    iconColor: 'text-primary',   iconBg: 'bg-primary/10'   };

  /**
   * Les cinq tuiles de la fiche affaire (/finance/affaires/:id?tab=overview) — mêmes
   * libellés, icônes, couleurs et bulles d'aide — sommées sur tout le jeu filtré par
   * `GET /affaires/summary`. Les pourcentages suivent ceux de la fiche : Backlog et
   * Encaissé sur le budget prévisionnel, Facturé sur budget + TS.
   */
  readonly overviewKpis = computed(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const s = this.summary();
    const budget = s?.budgetTotal ?? 0;
    const envelope = budget + (s?.tsTotal ?? 0);
    const pct = (v: number | undefined, base: number): MetricDelta | null =>
      s && base > 0 ? { value: `${Math.round(((v ?? 0) / base) * 100)}%`, direction: 'neutral' } : null;
    return [
      { label: 'AFFAIRES.DETAIL.KPI.BACKLOG', value: s?.backlogTotal ?? 0, delta: pct(s?.backlogTotal, budget),
        options: { icon: 'inventory_2', iconColor: 'text-teal', iconBg: 'bg-teal/10', valueColor: 'text-primary',
                   help: t('AFFAIRES.DETAIL.KPI.BACKLOG_HELP') } as MetricCardOptions },
      { label: 'AFFAIRES.DETAIL.KPI.INVOICED', value: s?.factureTotal ?? 0, delta: pct(s?.factureTotal, envelope),
        options: { icon: 'receipt_long', iconColor: 'text-primary', iconBg: 'bg-primary/10',
                   help: t('AFFAIRES.DETAIL.KPI.INVOICED_HELP') } as MetricCardOptions },
      { label: 'AFFAIRES.DETAIL.KPI.CA', value: s?.encaisseTotal ?? 0, delta: pct(s?.encaisseTotal, budget),
        options: { icon: 'account_balance_wallet', iconColor: 'text-secondary', iconBg: 'bg-secondary/10',
                   valueColor: 'text-secondary', help: t('AFFAIRES.DETAIL.KPI.CA_HELP') } as MetricCardOptions },
      // WIP restant = WIP non facturé (règle du 2026-11-23), comme la tuile de la fiche.
      { label: 'AFFAIRES.DETAIL.KPI.WIP_RESTANT', value: s?.wipRestantTotal ?? 0, delta: null,
        options: { icon: 'pending_actions', iconColor: 'text-warning', iconBg: 'bg-warning/10',
                   help: t('AFFAIRES.DETAIL.KPI.WIP_RESTANT_HELP') } as MetricCardOptions },
      { label: 'AFFAIRES.WIP.KPI_TS', value: s?.tsTotal ?? 0, delta: null,
        options: { icon: 'schedule', iconColor: 'text-secondary', iconBg: 'bg-secondary/10',
                   help: t('AFFAIRES.WIP.KPI_TS_HELP') } as MetricCardOptions },
      // Revenue = WIP non facturé et non validé + Total facturé (règle du 2026-11-23).
      { label: 'AFFAIRES.DETAIL.KPI.REVENUE', value: s?.revenueTotal ?? 0, delta: null,
        options: { icon: 'trending_up', iconColor: 'text-primary', iconBg: 'bg-primary/10',
                   help: t('AFFAIRES.DETAIL.KPI.REVENUE_HELP') } as MetricCardOptions },
    ];
  });

  /** Un filtre est-il actif ? Décide seulement de la légende des tuiles. */
  readonly hasActiveFilter = computed(() =>
    !!this.searchText().trim() || this.filterStatut().length > 0 || this.filterClientIds().length > 0
    || this.filterPaysId() !== null || this.filterResponsableIds().length > 0
    || this.filterBillingMode().length > 0 || this.filterClientType().length > 0 || !!this.filterDateDebut()?.length
    || !!this.filterWipPeriode()?.length);

  /**
   * Même légende sur les quatre tuiles. Elle dit sur quoi porte le chiffre — tout le
   * portefeuille, ou la sélection en cours — pour qu'un total qui baisse après un
   * filtre se lise comme un filtre et non comme une perte de données.
   */
  readonly kpiDelta = computed<MetricDelta>(() => {
    this.translate.currentLang();
    const key = this.hasActiveFilter() ? 'AFFAIRES.LIST.KPI.FILTERED' : 'AFFAIRES.LIST.KPI.ALL';
    return { value: this.translate.instant(key), direction: 'neutral' };
  });

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('AFFAIRES.LIST.TABLE.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('AFFAIRES.LIST.TABLE.VIEW_LIST') },
    ];
  });

  /** Statut lives *inside* the filter panel — never as a loose select next to the search (§1). */
  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      {
        name: 'statut',
        label: t('AFFAIRES.LIST.TABLE.HEADERS.STATUS'),
        type: 'multiselect',
        placeholder: t('AFFAIRES.LIST.FILTER_ALL'),
        options: Object.keys(STATUT_LABELS).map(k => ({ value: k, label: t(STATUT_LABELS[k]) })),
      },
      // Juste sous le statut, comme la période du panneau des lignes de coûts.
      {
        name: 'dateDebut',
        label: t('AFFAIRES.LIST.FILTER_DATE_DEBUT'),
        type: 'daterange',
      },
      {
        name: 'client',
        label: t('AFFAIRES.LIST.TABLE.HEADERS.CLIENT'),
        type: 'multiselect',
        placeholder: t('AFFAIRES.LIST.FILTER_ALL_CLIENTS'),
        searchable: true,
        options: this.clientOptions(),
      },
      {
        name: 'clientType',
        label: t('CLIENTS.FORM.CLIENT_TYPE_LABEL'),
        type: 'multiselect',
        placeholder: t('AFFAIRES.LIST.FILTER_ALL'),
        options: [
          { value: 'THIRD_PARTY',   label: t('CLIENTS.FORM.CLIENT_TYPE_THIRD_PARTY') },
          { value: 'INTER_COMPANY', label: t('CLIENTS.FORM.CLIENT_TYPE_INTER_COMPANY') },
        ],
      },
      // Pas de champ Pays : le pays est le drapeau de la navbar.
      {
        name: 'manager',
        label: t('AFFAIRES.LIST.TABLE.HEADERS.MANAGER'),
        type: 'multiselect',
        placeholder: t('AFFAIRES.LIST.FILTER_ALL_MANAGERS'),
        searchable: true,
        options: this.managerOptions(),
      },
      {
        name: 'billingMode',
        label: t('AFFAIRES.DETAIL.INFO.BILLING_MODE'),
        type: 'multiselect',
        placeholder: t('AFFAIRES.LIST.FILTER_ALL'),
        options: BILLING_MODES.map(m => ({ value: m.code, label: enumLabel(this.translate, 'BILLING_MODE', m.code) })),
      },
      { name: 'showDeleted', label: t('AFFAIRES.LIST.FILTER_SHOW_DELETED'), type: 'checkbox' },
      // Période WIP : en bas de la liste.
      {
        name: 'wipPeriode',
        label: t('AFFAIRES.LIST.FILTER_WIP_PERIODE'),
        type: 'daterange',
      },
    ];
  });

  /**
   * `daf-filter` **seeds** `initialValues` once, and in the panel's internal shape —
   * a `select` is a `string[]` there and only normalises to a scalar on emit (§10b).
   * A bare string reads back as empty and shows a blank control.
   */
  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('AFFAIRES.LIST.TABLE.FILTER_TITLE'),
      applyLabel:   t('AFFAIRES.LIST.TABLE.FILTER_APPLY'),
      cancelLabel:  t('AFFAIRES.LIST.TABLE.FILTER_CANCEL'),
      resetLabel:   t('AFFAIRES.LIST.FILTER_RESET'),
      triggerLabel: t('AFFAIRES.LIST.TABLE.FILTERS'),
      initialValues: {
        statut:      this.filterStatut(),
        client:      this.filterClientIds(),
        manager:     this.filterResponsableIds(),
        billingMode: this.filterBillingMode(),
        clientType:  this.filterClientType(),
        dateDebut:   this.filterDateDebut(),
        wipPeriode:  this.filterWipPeriode(),
        showDeleted: this.showDeleted(),
      },
    };
  });

  ngOnInit(): void {
    // Honor a ?statut= filter passed in (e.g. "Reprendre un brouillon" → statut=DRAFT).
    const statut = this.activatedRoute.snapshot.queryParamMap.get('statut');
    if (statut) this.filterStatut.set([statut]);

    // ?clientId= — arrivée depuis une fiche client. Le nom affiché dans le bandeau vient
    // du paramètre `client`, pour ne pas déclencher un appel de plus juste pour un libellé.
    const clientId = Number(this.activatedRoute.snapshot.queryParamMap.get('clientId'));
    const hasClientParam = Number.isFinite(clientId) && clientId > 0;
    if (hasClientParam) {
      this.filterClientIds.set([String(clientId)]);
      this.clientName.set(this.activatedRoute.snapshot.queryParamMap.get('client'));
    }

    // Sans paramètre d'arrivée, on reprend la liste telle qu'on l'a laissée (retour du
    // détail). Un lien qui porte son propre filtre est une intention explicite : il
    // repart d'une liste propre plutôt que de s'empiler sur l'ancien filtre.
    if (!statut && !hasClientParam) this.restoreState();

    this.svc.getPays().subscribe(list => this.paysList.set(list));
    // Le sélecteur de pays ne propose que les pays qui ont des affaires ; restriction
    // retirée en quittant la page (les autres pages retrouvent la liste complète).
    this.svc.getUsedPaysIsoCodes().subscribe({
      next: isos => this.countryPicker.restrictTo(this, isos),
      error: () => this.countryPicker.clearRestriction(this),
    });
    this.destroyRef.onDestroy(() => this.countryPicker.clearRestriction(this));
    // `pays=0` : tous les clients actifs, toutes entités confondues (comme l'assistant).
    this.clientSvc.getDropdown(0).subscribe(list =>
      this.clientOptions.set(list.map(c => ({ value: String(c.id), label: c.clientName }))));
    this.svc.getUsers().subscribe(list =>
      this.managerOptions.set(list
        .filter(u => !!u.fullName)
        .map(u => ({ value: String(u.id), label: u.fullName }))
        .sort((a, b) => a.label.localeCompare(b.label))));
    this.loadedPaysId = this.filterPaysId();
    this.load();
    this.loadSummary();
  }

  /**
   * Les photos des responsables de la page affichée, en **un seul appel groupé** : ids
   * dédupliqués (le même manager revient sur plusieurs affaires) et service qui mémorise
   * en session, donc changer de page ou revenir ne redemande que ce qui manque.
   *
   * Sans `error` : le service ne rejette jamais, et une photo absente se dégrade en
   * initiales — il n'y a rien à signaler à l'utilisateur.
   */
  private loadResponsableAvatars(rows: AffaireListItem[]): void {
    // Le premier responsable de `affaire_responsables`, et non `responsableUserId` : la
    // colonne de compatibilité peut avoir divergé du principal de la table de jointure
    // (l'assistant réécrit la liste, la colonne ne suit qu'au dernier enregistrement),
    // et la cellule affiche justement ce premier-là — sinon elle demandait la photo de
    // quelqu'un d'autre et retombait sur les initiales.
    const ids = [...new Set(
      rows.flatMap(a => {
        const lead = distinctResponsables(a)[0];
        return lead ? [lead.userId] : (a.responsableUserId ? [a.responsableUserId] : []);
      }).filter((id): id is number => !!id && id > 0),
    )];
    if (ids.length === 0) { this.avatarUrls.set(new Map()); return; }

    this.avatarSvc.resolve(ids).subscribe({
      next: avatars => {
        const urls = new Map<number, string>();
        for (const a of avatars) {
          const url = this.avatarSvc.photoUrl(a);
          if (url) urls.set(a.userId, url);
        }
        this.avatarUrls.set(urls);
      },
    });
  }

  /**
   * Avant le premier rendu : `daf-filter` ne lit `initialValues` qu'une fois, le panneau
   * doit donc naître avec les valeurs restaurées.
   */
  private restoreState(): void {
    const s = this.listState.restore();
    if (!s) return;
    this.searchText.set(s.searchText);
    // Un état sauvé avant le choix multiple porte des valeurs simples : normalisées ici.
    this.filterStatut.set(many(s.statut));
    this.filterClientIds.set(many(s.clientId));
    this.clientName.set(this.filterClientIds().length === 1 ? s.clientName : null);
    // `s.paysId` n'est plus restauré : le pays vient du drapeau de la navbar.
    this.filterResponsableIds.set(many(s.responsableId));
    this.filterBillingMode.set(many(s.billingMode));
    this.filterClientType.set(many(s.clientType));
    this.filterDateDebut.set(s.dateDebut);
    this.filterWipPeriode.set(s.wipPeriode ?? null);
    this.sort.set(s.sort);
    this.sortParam.set(s.sortParam);
    this.currentPage.set(s.page);
    this.pageSize.set(s.pageSize);
    this.viewMode.set(s.viewMode);
  }

  /** Le jeu décrit par les filtres courants, sans la pagination. */
  private currentFilter(): AffaireFilter {
    const range = this.filterDateDebut();
    const wip = this.filterWipPeriode();
    return {
      search:   this.searchText().trim() || null,
      statut:   this.filterStatut(),
      clientId: ids(this.filterClientIds()),
      paysId:   this.filterPaysId(),
      responsableId: ids(this.filterResponsableIds()),
      billingMode:   this.filterBillingMode(),
      clientType:    this.filterClientType(),
      // Un seul jour choisi = une période d'un jour.
      dateDebutFrom: range?.length ? toIsoDay(range[0]) : null,
      dateDebutTo:   range?.length ? toIsoDay(range[range.length - 1]) : null,
      wipFrom:       wip?.length ? toIsoDay(wip[0]) : null,
      wipTo:         wip?.length ? toIsoDay(wip[wip.length - 1]) : null,
    };
  }

  /**
   * Les tuiles ne dépendent que des filtres, jamais de la page : elles ne sont donc
   * PAS rechargées depuis `goToPage` / `onPageSize`, sous peine d'un appel de plus
   * par page tournée pour un résultat identique.
   *
   * Sans `error` visible : l'échec laisse le dernier total affiché, et l'erreur de la
   * liste (même filtre, même requête) porte déjà le message.
   */
  private loadSummary(): void {
    this.svc.getAffairesSummary(this.currentFilter()).subscribe({
      next: s => this.summary.set(s),
    });
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const filter: AffaireFilter = {
      ...this.currentFilter(),
      sort: this.sortParam(),
      page: this.currentPage(),
      size: this.pageSize(),
    };
    this.svc.getAffaires(filter).subscribe({
      next: res => {
        // Page restaurée devenue hors limites (affaires supprimées entre-temps) :
        // on retombe sur la première plutôt que d'afficher une liste vide.
        if (res.content.length === 0 && this.currentPage() > 0) {
          this.currentPage.set(0);
          this.load();
          return;
        }
        this.affaires.set(res.content);
        this.totalElements.set(res.totalElements);
        this.totalPages.set(res.totalPages);
        this.loading.set(false);
        this.firstLoad.set(false);
        this.loadResponsableAvatars(res.content);
      },
      error: () => {
        this.error.set(this.translate.instant('AFFAIRES.LIST.LOAD_ERROR'));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  onSearchTextChange(value: string): void {
    this.searchText.set(value);
    this.currentPage.set(0);
    this.load();
    this.loadSummary();
  }

  applyFilters(result: FilterResult): void {
    this.filterStatut.set(many(result['statut']));
    this.filterResponsableIds.set(many(result['manager']).filter(v => Number(v) > 0));
    this.filterBillingMode.set(many(result['billingMode']));
    this.filterClientType.set(many(result['clientType']));

    const dateDebut = result['dateDebut'];
    this.filterDateDebut.set(Array.isArray(dateDebut) && dateDebut.length ? dateDebut as Date[] : null);

    const wipPeriode = result['wipPeriode'];
    this.filterWipPeriode.set(Array.isArray(wipPeriode) && wipPeriode.length ? wipPeriode as Date[] : null);

    this.showDeleted.set(result['showDeleted'] === true);
    this.loadDeleted();

    const clients = many(result['client']).filter(v => Number(v) > 0);
    if (clients.join('|') !== this.filterClientIds().join('|')) {
      this.filterClientIds.set(clients);
      // Le bandeau ne nomme qu'un client seul ; plusieurs cochés = pas de bandeau.
      this.clientName.set(clients.length !== 1 ? null
        : this.clientOptions().find(o => o.value === clients[0])?.label ?? null);
      // Le client choisi dans le panneau remplace celui du lien d'arrivée : on retire
      // `?clientId=` de l'URL, sinon un rechargement ramènerait l'ancien.
      this.router.navigate([], {
        relativeTo: this.activatedRoute,
        queryParams: { clientId: null, client: null },
        queryParamsHandling: 'merge',
      });
    }

    this.currentPage.set(0);
    this.load();
    this.loadSummary();
  }

  /** Un nouvel ordre est un nouveau jeu : retour à la première page (les tuiles ne bougent pas). */
  onSortChange(change: { sort: AffaireSort | null; param: string | null }): void {
    this.sort.set(change.sort);
    this.sortParam.set(change.param);
    this.currentPage.set(0);
    this.load();
  }

  goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages()) return;
    this.currentPage.set(page);
    this.load();
  }

  /** `pageSizeChange` fires alone — the page decides to go back to the first page (§7). */
  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.currentPage.set(0);
    this.load();
  }

  /** Retire la restriction client et recharge la liste complète. */
  clearClientFilter(): void {
    this.filterClientIds.set([]);
    this.clientName.set(null);
    this.currentPage.set(0);
    // L'URL est nettoyée aussi : un rechargement de page ne doit pas ramener le filtre.
    this.router.navigate([], {
      relativeTo: this.activatedRoute,
      queryParams: { clientId: null, client: null },
      queryParamsHandling: 'merge',
    });
    this.load();
    this.loadSummary();
  }

  // ── Brouillons supprimés (archive + restauration) ────────────────────
  readonly showDeleted     = signal(false);
  readonly deletedAffaires = signal<DeletedAffaireItem[]>([]);

  /** Recharge l'archive seulement quand elle est affichée. */
  loadDeleted(): void {
    if (!this.showDeleted()) { this.deletedAffaires.set([]); return; }
    this.svc.getDeletedAffaires(this.filterPaysId()).subscribe({
      next: list => this.deletedAffaires.set(list),
      error: () => this.deletedAffaires.set([]),
    });
  }

  /** Restauration d'un élément supprimé (2026-12-10) : permission dédiée. */
  canRestoreDeleted(): boolean {
    return this.store.hasPermission('FACT_RESTORE_DELETED');
  }

  confirmRestore(a: DeletedAffaireItem): void {
    const t = (key: string) => this.translate.instant(key, { reference: a.reference, intitule: a.intitule });
    this.modals.open({
      title: t('AFFAIRES.LIST.RESTORE.TITLE'),
      icon:  'restore_from_trash',
      size:  'sm',
      body:  t('AFFAIRES.LIST.RESTORE.BODY'),
      buttons: [
        { label: t('AFFAIRES.LIST.DELETE.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label:   t('AFFAIRES.LIST.RESTORE.CONFIRM'),
          variant: 'primary',
          icon:    'restore_from_trash',
          action:  r => {
            r.close();
            this.svc.restoreAffaire(a.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.LIST.RESTORE.SUCCESS'));
                this.load();
                this.loadSummary();
                this.loadDeleted();
              },
              error: err => this.toast.error(err?.error?.message ?? t('AFFAIRES.LIST.RESTORE.ERROR')),
            });
          },
        },
      ],
    });
  }

  navigateToDetail(id: number): void {
    this.router.navigate([id], { relativeTo: this.activatedRoute });
  }

  /**
   * Suppression d'un brouillon, après confirmation. Logique côté serveur : l'affaire
   * disparaît de la liste et des tuiles, sa référence reste prise.
   */
  confirmDelete(a: AffaireListItem): void {
    const t = (key: string) => this.translate.instant(key, { reference: a.reference, intitule: a.intitule });
    this.modals.open({
      title: t('AFFAIRES.LIST.DELETE.TITLE'),
      icon:  'delete',
      size:  'sm',
      body:  t('AFFAIRES.LIST.DELETE.BODY'),
      buttons: [
        { label: t('AFFAIRES.LIST.DELETE.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label:   t('AFFAIRES.LIST.DELETE.CONFIRM'),
          variant: 'primary',
          icon:    'delete',
          action:  r => {
            r.close();
            this.svc.deleteAffaire(a.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.LIST.DELETE.SUCCESS'));
                this.load();
                this.loadSummary();
                this.loadDeleted();
              },
              error: err => this.toast.error(err?.error?.message ?? t('AFFAIRES.LIST.DELETE.ERROR')),
            });
          },
        },
      ],
    });
  }

  /** Export généré par le backend (AffaireListExportController) : toutes les affaires qui
   * répondent à la recherche, aux filtres et au tri de l'écran — pagination ignorée, un
   * export est un extrait complet. Deux feuilles : Affaires et Synthèse (les tuiles). */
  exportExcel(): void {
    if (!this.totalElements()) return;
    const f = this.currentFilter();
    this.exportSvc.download(
      this.exportSvc.affaires({
        paysId:         f.paysId ?? null,
        search:         f.search ?? null,
        statuts:        this.filterStatut(),
        clientIds:      ids(this.filterClientIds()),
        responsableIds: ids(this.filterResponsableIds()),
        billingModes:   this.filterBillingMode(),
        clientTypes:    this.filterClientType(),
        dateDebutFrom: f.dateDebutFrom ?? null,
        dateDebutTo:   f.dateDebutTo ?? null,
        wipFrom:       f.wipFrom ?? null,
        wipTo:         f.wipTo ?? null,
        sort:          this.sortParam() ?? null,
      }),
      `Affaires_${toIsoDay(new Date())}.xlsx`, this.exporting);
  }

  openNewForm(): void {
    this.router.navigate(['new'], { relativeTo: this.activatedRoute });
  }
}

/** Jour local `yyyy-MM-dd` — jamais `toISOString()`, qui recule d'un jour à l'est d'UTC. */
function toIsoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Valeur(s) d'un filtre à choix multiple → `string[]` propre (sans vide). Accepte aussi la
 *  valeur simple d'un ancien état sauvegardé (chaîne ou nombre). */
function many(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [v];
  return list
    .map(x => typeof x === 'number' && Number.isFinite(x) ? String(x) : x)
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
    .map(x => x.trim());
}

/** Ids cochés (`string[]` du panneau) → nombres positifs. */
function ids(values: string[]): number[] {
  return values.map(Number).filter(n => Number.isFinite(n) && n > 0);
}
