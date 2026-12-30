import { Component, DestroyRef, OnInit, inject, signal, computed, effect, untracked, viewChild } from '@angular/core';
import { CountryPickerService } from '../../../core/country-picker.service';
import { Router, ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  selectSelectedCountryId,
  ButtonComponent, FieldMessageComponent, FilterField, FilterResult, MetricCardComponent,
  MetricCardOptions,
  MetricDelta, PageComponent, PageHeaderComponent, PaginationComponent,
  SearchToolbarComponent, SearchToolbarFilterConfig, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { ClientService } from '../client.service';
import { UserStore } from '../../../core/user.store';
import { ClientFilter, ClientListItemDto, ClientListSummaryDto, ClientType } from '../client.model';
import { ClientsCardsSectionComponent } from './clients-cards-section.component';
import { ClientsTableSectionComponent } from './clients-table-section.component';
import { PermissionDirective } from '../../../shared/permission.directive';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { PaysRefDto, paysLabel } from '../../affaires/affaire.model';
import { TableSort, sortParam } from '../../../shared/table-tools';
import { FactListService } from '../../../core/fact-list.service';
import { ExportService } from '../../../core/export.service';
import { ListValueDto, localizedLabel } from '../../cost/cost.model';
import { switchMap } from 'rxjs';
import { ClientListStateService } from './client-list-state.service';
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';

/** Guide de la page — chaque `target` est un `data-guide` du gabarit. */
const GUIDE_STEPS: GuideStep[] = [
  { icon: 'groups',     titleKey: 'GUIDE.CLIENTS.INTRO_TITLE',   textKey: 'GUIDE.CLIENTS.INTRO_TEXT' },
  { icon: 'add',        titleKey: 'GUIDE.CLIENTS.NEW_TITLE',     textKey: 'GUIDE.CLIENTS.NEW_TEXT',     target: 'clients-new' },
  { icon: 'monitoring', titleKey: 'GUIDE.CLIENTS.KPIS_TITLE',    textKey: 'GUIDE.CLIENTS.KPIS_TEXT',    target: 'clients-kpis' },
  { icon: 'search',     titleKey: 'GUIDE.CLIENTS.TOOLBAR_TITLE', textKey: 'GUIDE.CLIENTS.TOOLBAR_TEXT', target: 'clients-toolbar' },
  { icon: 'grid_view',  titleKey: 'GUIDE.CLIENTS.LIST_TITLE',    textKey: 'GUIDE.CLIENTS.LIST_TEXT',    target: 'clients-list' },
  { icon: 'verified',   titleKey: 'GUIDE.CLIENTS.STATE_TITLE',   textKey: 'GUIDE.CLIENTS.STATE_TEXT',   target: 'clients-list' },
  { icon: 'help',       titleKey: 'GUIDE.CLIENTS.END_TITLE',     textKey: 'GUIDE.CLIENTS.END_TEXT' },
];

/** Activity states the status filter can express, mapped to the backend `isActive` flag. */
type StatusFilter = '' | 'active' | 'inactive';

/** KYC states the KYC filter can express, mapped to the backend `isKycDone` flag. */
type KycFilter = '' | 'done' | 'pending';

/** Affaires en cours — mapped to the backend `hasActiveAffaires` flag. */
type AffairesFilter = '' | 'with' | 'without';

/** Valeurs cochées d'un filtre à choix multiple (chaîne d'un ancien état, ou tableau) → `string[]` propre. */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '');
  return typeof v === 'string' && v !== '' ? [v] : [];
}

/** Same fixed list as the client form's « Devise par défaut » select. */
const CURRENCY_CODES = ['TND', 'EGP', 'EUR', 'USD'];

/** Meme bascule que la liste des affaires : cartes ou tableau. */
type ViewMode = 'grid' | 'list';

@Component({
  selector: 'app-client-list',
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, MetricCardComponent,
    SearchToolbarComponent, PaginationComponent, DisplayCurrencyPipe, FieldMessageComponent,
    ClientsCardsSectionComponent, ClientsTableSectionComponent, PermissionDirective,
    PageGuideComponent,
  ],
  host: { class: 'block' },
  templateUrl: './client-list.component.html',
})
export class ClientListComponent implements OnInit {
  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(ClientsTableSectionComponent);

  private readonly svc            = inject(ClientService);
  private readonly router         = inject(Router);
  private readonly userStore      = inject(UserStore);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly translate      = inject(TranslateService);
  private readonly listSvc        = inject(FactListService);
  private readonly exportSvc      = inject(ExportService);
  private readonly countryPicker  = inject(CountryPickerService);
  private readonly destroyRef     = inject(DestroyRef);

  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  readonly guideSteps = GUIDE_STEPS;

  clients      = signal<ClientListItemDto[]>([]);
  error         = signal<string | null>(null);
  totalElements = signal(0);
  totalPages    = signal(0);
  currentPage   = signal(0);
  pageSize      = signal(20);
  /** Liste CLIENT_SECTOR de l'entité de l'utilisateur — options du filtre « Secteur ». */
  sectors       = signal<ListValueDto[]>([]);
  /** Référentiel `/ref/pays` — options du filtre « Pays d'origine » et libellés des entités. */
  paysList      = signal<PaysRefDto[]>([]);

  /** `firstLoad` drives the whole-page skeleton, `loading` only the card grid (§5). */
  firstLoad = signal(true);
  loading   = signal(false);

  /** Tri serveur choisi dans l'en-tête du tableau (clé de colonne), `null` = ordre par défaut. */
  readonly sort = signal<TableSort | null>(null);
  searchText   = signal('');
  /** Code CLIENT_SECTOR — sent as `sectorCode`. */
  filterSector = signal<string[]>([]);
  filterStatus = signal<StatusFilter>('');
  /** KYC validé / en attente — sent as `isKycDone`, independent from the activity status. */
  filterKyc    = signal<KycFilter>('');
  /**
   * Pays d'ORIGINE du client (adresse : `countryId`, id `pays_ref` en chaîne) — un champ du
   * panneau « Filtres ». '' = tous. À ne pas confondre avec l'entité ci-dessous.
   */
  readonly filterCountry = signal<string[]>([]);
  /** Pays d'adresse présents chez les clients du périmètre — seules options du filtre
   *  « Localisation du client ». null = pas encore chargés (toute la liste en attendant). */
  private readonly clientCountryIds = signal<Set<number> | null>(null);

  /**
   * ENTITÉ ITEC qui facture le client (`clients.pays_id`) : les drapeaux de la barre, en
   * ids FINANCE (`178,63`) ; null = « Tous les pays » (le serveur applique le périmètre du
   * rôle). Même notion que le pays d'une affaire ou d'une facture.
   */
  readonly filterEntity = computed<string | null>(() => this.headerPaysList() ?? null);
  private readonly headerPaysList = inject(HeaderPaysService).paysList;
  /** Entités des données affichées — pour ne recharger que sur un VRAI changement de drapeau. */
  private loadedEntity: string | null | undefined;

  /** Changement de drapeau = nouveau jeu : page 0, liste rechargée (premier passage après ngOnInit). */
  private readonly followHeaderCountry = effect(() => {
    const entity = this.filterEntity();
    untracked(() => {
      if (entity === this.loadedEntity) return;
      this.loadedEntity = entity;
      this.currentPage.set(0);
      this.load();
      this.loadClientCountries();
    });
  });
  /** Devise par défaut du client — sent as `currency`. */
  filterCurrency = signal<string[]>([]);
  /** Avec / sans affaire EN_COURS — sent as `hasActiveAffaires`. */
  filterAffaires = signal<AffairesFilter>('');
  /** Inter-company / third party — sent as `clientType`. */
  filterClientType = signal<string[]>([]);
  viewMode     = signal<ViewMode>('grid');

  private readonly listState = inject(ClientListStateService);

  /**
   * Chaque changement de filtre, de tri, de page ou de vue est mémorisé, pour que le
   * retour depuis une fiche (fil d'Ariane) retrouve la liste telle qu'on l'a quittée.
   * Le premier passage a lieu après `ngOnInit`, donc après la restauration : il réécrit
   * l'état restauré, sans l'écraser par des valeurs vides.
   */
  private readonly persistState = effect(() => {
    this.listState.save({
      searchText: this.searchText(),
      sector:     this.filterSector(),
      status:     this.filterStatus(),
      kyc:        this.filterKyc(),
      country:    this.filterCountry(),
      currency:   this.filterCurrency(),
      affaires:   this.filterAffaires(),
      clientType: this.filterClientType(),
      sort:       this.sort(),
      page:       this.currentPage(),
      pageSize:   this.pageSize(),
      viewMode:   this.viewMode(),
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
    this.filterSector.set(many(s.sector));
    this.filterStatus.set(s.status);
    this.filterKyc.set(s.kyc);
    this.filterCountry.set(many(s.country));
    this.filterCurrency.set(many(s.currency));
    this.filterAffaires.set(s.affaires);
    this.filterClientType.set(many(s.clientType));
    this.sort.set(s.sort);
    this.currentPage.set(s.page);
    this.pageSize.set(s.pageSize);
    this.viewMode.set(s.viewMode);
  }

  /**
   * Cartes KPI : GET /clients/summary, sur TOUS les clients qui répondent à la recherche et
   * aux filtres — pas la page affichée. Changer de page, de taille ou de tri ne le redemande pas.
   */
  readonly summary = signal<ClientListSummaryDto | null>(null);
  private summarySeq = 0;

  private loadSummary(filter: ClientFilter): void {
    const seq = ++this.summarySeq;
    this.svc.getClientsSummary(filter).subscribe({
      next: s => { if (seq === this.summarySeq) this.summary.set(s); },
      // Les cartes gardent leurs derniers chiffres ; l'erreur de la liste suffit à l'écran.
      error: () => {},
    });
  }

  /** `totalElements` is the real result-set size, so this tile is not page-scoped. */
  readonly statsTotal   = computed(() => this.totalElements());
  readonly statsActive  = computed(() => this.summary()?.activeCount ?? 0);
  readonly statsKycDone = computed(() => this.summary()?.kycDoneCount ?? 0);
  readonly statsTotalCA = computed(() => this.summary()?.totalCa ?? 0);
  /** Le CA arrive déjà converti par le serveur dans la devise d'affichage (comme le P&L). */
  readonly caCurrency = computed(() => this.summary()?.caCurrency ?? 'EUR');
  readonly caApprox   = computed(() => !!this.summary()?.fxApproximate);

  private readonly displayCurrency = inject(CurrencyDisplayService);
  private caCurrencyAsked: string | null = null;
  /** Le CA est converti côté serveur : changer de devise redemande la page. */
  private readonly reloadOnCurrency = effect(() => {
    const cur = this.displayCurrency.selectedCurrency();
    if (this.caCurrencyAsked === null || cur === this.caCurrencyAsked) return;
    untracked(() => this.load());
  });
  readonly statsKycPct  = computed(() => {
    const total = this.summary()?.total ?? 0;
    return total === 0 ? 0 : Math.round((this.statsKycDone() / total) * 100);
  });

  /** Complete literal Tailwind classes on lib tokens (UI-PLAYBOOK §3/§4). */
  readonly kpiTotal  : MetricCardOptions = { icon: 'group',    iconColor: 'text-primary',   iconBg: 'bg-primary/10'   };
  readonly kpiKyc    : MetricCardOptions = { icon: 'verified', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' };
  readonly kpiCa     : MetricCardOptions = { icon: 'payments', iconColor: 'text-teal',      iconBg: 'bg-teal/10'      };
  readonly kpiActive : MetricCardOptions = { icon: 'bolt',     iconColor: 'text-warning',   iconBg: 'bg-warning/10'   };

  readonly deltaAllCountries = computed<MetricDelta>(() => {
    this.translate.currentLang();
    // Drapeaux cochés : le total est celui de ces entités — on les nomme au lieu de « tous pays ».
    const lang = this.translate.currentLang();
    const ids = (this.filterEntity() ?? '').split(',').filter(Boolean);
    const names = ids
      .map(id => this.paysList().find(p => String(p.id) === id))
      .filter((p): p is PaysRefDto => !!p)
      .map(p => paysLabel(p, lang));
    if (names.length) return { value: names.join(', '), direction: 'neutral' };
    return { value: this.translate.instant('CLIENTS.LIST.KPI.ALL_COUNTRIES'), direction: 'neutral' };
  });

  readonly deltaKyc = computed<MetricDelta>(() => {
    this.translate.currentLang();
    return {
      value: `${this.statsKycDone()} ${this.translate.instant('CLIENTS.LIST.KPI.CLIENTS_SUFFIX')}`,
      direction: 'neutral',
    };
  });


  /**
   * Sector and status live *inside* the filter panel — never as loose selects or a
   * pill row next to the search (§1).
   *
   * Deux pays distincts : les drapeaux de la barre = l'ENTITÉ qui facture (`paysId`), et le
   * champ « Pays d'origine » du panneau = l'ADRESSE du client (`countryId`).
   */
  /** Cartes ou tableau — mêmes icônes et mêmes intitulés que la liste des affaires. */
  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('CLIENTS.LIST.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('CLIENTS.LIST.VIEW_LIST') },
    ];
  });

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      {
        name: 'clientType',
        label: t('CLIENTS.FORM.CLIENT_TYPE_LABEL'),
        type: 'multiselect',
        placeholder: t('CLIENTS.LIST.FILTER.ALL'),
        options: [
          { value: 'THIRD_PARTY',   label: t('CLIENTS.FORM.CLIENT_TYPE_THIRD_PARTY')   },
          { value: 'INTER_COMPANY', label: t('CLIENTS.FORM.CLIENT_TYPE_INTER_COMPANY') },
        ],
      },
      {
        name: 'sector',
        label: t('CLIENTS.LIST.FILTER.SECTOR'),
        type: 'multiselect',
        placeholder: t('CLIENTS.LIST.FILTER.ALL'),
        searchable: true,
        options: this.sectors().map(s => ({
          value: s.code,
          label: localizedLabel(s.labelFr, s.labelEn, this.translate.currentLang()) ?? s.code,
        })),
      },
      {
        name: 'status',
        label: t('CLIENTS.LIST.FILTER.STATUS'),
        type: 'select',
        placeholder: t('CLIENTS.LIST.FILTER.ALL'),
        options: [
          { value: 'active',   label: t('CLIENTS.LIST.FILTER.ACTIVE')   },
          { value: 'inactive', label: t('CLIENTS.LIST.FILTER.INACTIVE') },
        ],
      },
      {
        // Split out of « Statut » : the old single select could only ask for « KYC
        // validé », never « KYC en attente » (the clients still to onboard), nor combine
        // KYC with active/inactive — the backend takes both flags independently.
        name: 'kyc',
        label: t('CLIENTS.LIST.FILTER.KYC_STATUS'),
        type: 'select',
        placeholder: t('CLIENTS.LIST.FILTER.ALL'),
        options: [
          { value: 'done',    label: t('CLIENTS.LIST.CARD.KYC_DONE')    },
          { value: 'pending', label: t('CLIENTS.LIST.CARD.KYC_PENDING') },
        ],
      },
      {
        // Pays de l'ADRESSE du client. L'entité qui le facture, elle, vient des drapeaux.
        // Seuls les pays présents chez les clients du périmètre sont proposés.
        name: 'country',
        label: t('CLIENTS.LIST.FILTER.LOCATION'),
        type: 'multiselect',
        placeholder: t('CLIENTS.LIST.FILTER.ALL'),
        searchable: true,
        options: this.paysList()
          .filter(p => this.clientCountryIds()?.has(p.id) ?? true)
          .map(p => ({ value: String(p.id), label: paysLabel(p, this.translate.currentLang()) })),
      },
      {
        name: 'currency',
        label: t('CLIENTS.FORM.CURRENCY_LABEL'),
        type: 'multiselect',
        placeholder: t('CLIENTS.LIST.FILTER.ALL'),
        options: CURRENCY_CODES.map(code => ({ value: code, label: t(`CLIENTS.FORM.CURRENCY.${code}`) })),
      },
      {
        name: 'affaires',
        label: t('CLIENTS.LIST.CARD.ACTIVE_PROJECTS'),
        type: 'select',
        placeholder: t('CLIENTS.LIST.FILTER.ALL'),
        options: [
          { value: 'with',    label: t('CLIENTS.LIST.FILTER.WITH_ACTIVE_PROJECTS')    },
          { value: 'without', label: t('CLIENTS.LIST.FILTER.WITHOUT_ACTIVE_PROJECTS') },
        ],
      },
    ];
  });

  /**
   * `daf-filter` **seeds** `initialValues` once, in the panel's internal shape — a
   * `select` is a `string[]` there and only normalises to a scalar on emit (§10b).
   */
  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('CLIENTS.LIST.FILTER.PANEL_TITLE'),
      applyLabel:   t('CLIENTS.LIST.FILTER.APPLY'),
      cancelLabel:  t('CLIENTS.LIST.FILTER.CANCEL'),
      resetLabel:   t('CLIENTS.LIST.FILTER.RESET'),
      triggerLabel: t('CLIENTS.LIST.FILTER.FILTERS'),
      initialValues: {
        sector: this.filterSector(),
        status: this.filterStatus() ? [this.filterStatus()] : [],
        kyc:    this.filterKyc()    ? [this.filterKyc()]    : [],
        country: this.filterCountry(),
        currency: this.filterCurrency(),
        affaires: this.filterAffaires() ? [this.filterAffaires()] : [],
        clientType: this.filterClientType(),
      },
    };
  });

  ngOnInit(): void {
    this.restoreState();
    this.loadSectors();
    this.svc.getPays().subscribe(list => this.paysList.set(list));
    // Le sélecteur de pays ne propose que les entités qui ont des clients ; restriction
    // retirée en quittant la page (les autres pages retrouvent la liste complète).
    this.svc.getUsedPaysIsoCodes().subscribe({
      next: isos => this.countryPicker.restrictTo(this, isos),
      error: () => this.countryPicker.clearRestriction(this),
    });
    this.destroyRef.onDestroy(() => this.countryPicker.clearRestriction(this));
    this.loadedEntity = this.filterEntity();
    this.load();
    this.loadClientCountries();
  }

  /** Options du filtre « Localisation du client » : les pays d'adresse des clients des
   *  entités choisies dans la barre. En cas d'erreur, on garde tous les pays. */
  private loadClientCountries(): void {
    this.svc.getClientCountryIds(this.filterEntity()).subscribe({
      next:  ids => this.clientCountryIds.set(new Set(ids)),
      error: ()  => this.clientCountryIds.set(null),
    });
  }

  /** Le jeu décrit par la recherche, les filtres et le tri de l'écran — sans la pagination. */
  private currentFilter() {
    const status = this.filterStatus();
    const kyc    = this.filterKyc();
    const affaires = this.filterAffaires();
    return {
      paysId:    this.filterEntity(),
      search:    this.searchText().trim() || null,
      isActive:  status === 'active' ? true : status === 'inactive' ? false : null,
      isKycDone: kyc === 'done' ? true : kyc === 'pending' ? false : null,
      sectorCode: this.filterSector(),
      countryId: this.filterCountry().map(Number).filter(n => Number.isFinite(n)),
      currency:  this.filterCurrency(),
      hasActiveAffaires: affaires === 'with' ? true : affaires === 'without' ? false : null,
      clientType: this.filterClientType() as ClientType[],
      sort:      sortParam(this.sort()),
    };
  }

  /** Export généré par le backend (ClientExportController) : tous les clients qui répondent
   * à la recherche, aux filtres et au tri — pagination ignorée. Feuilles Clients + Synthèse. */
  exportExcel(): void {
    if (!this.totalElements()) return;
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    this.exportSvc.download(this.exportSvc.clients(this.currentFilter()), `Clients_${day}.xlsx`, this.exporting);
  }

  /**
   * Recharge la page de clients. `withSummary` (par défaut) redemande aussi les cartes KPI ;
   * pagination, taille et tri passent `false` — le résultat filtré, donc les cartes, n'a pas changé.
   */
  load(withSummary = true): void {
    this.loading.set(true);
    this.error.set(null);
    const filter: ClientFilter = {
      ...this.currentFilter(),
      page:      this.currentPage(),
      size:      this.pageSize(),
      displayCurrency: this.displayCurrency.selectedCurrency(),
    };
    this.caCurrencyAsked = filter.displayCurrency ?? null;
    if (withSummary) this.loadSummary(filter);
    this.svc.getClients(filter).subscribe({
      next: res => {
        // Page restaurée devenue hors limites (clients supprimés entre-temps) :
        // on retombe sur la première plutôt que d'afficher une liste vide.
        if (res.content.length === 0 && this.currentPage() > 0) {
          this.currentPage.set(0);
          this.load(false);
          return;
        }
        this.clients.set(res.content);
        this.totalElements.set(res.totalElements);
        this.totalPages.set(res.totalPages);
        this.loading.set(false);
        this.firstLoad.set(false);
      },
      error: () => {
        this.error.set(this.translate.instant('CLIENTS.LIST.LOAD_ERROR'));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  /**
   * La liste n'est pas limitée à une entité : les options viennent de l'entité de
   * l'utilisateur (ses libellés), ou des seules valeurs globales s'il n'en a pas.
   * Le filtre porte sur le CODE, donc il retrouve aussi les clients des autres entités.
   */
  loadSectors(): void {
    this.svc.getMyPays().pipe(
      switchMap(paysId => this.listSvc.getListValues('CLIENT_SECTOR', paysId ?? 0)),
    ).subscribe(s => this.sectors.set(s));
  }

  /** Nouveau tri d'en-tête → retour à la première page, triée par le serveur. */
  onSortChange(sort: TableSort | null): void {
    this.sort.set(sort);
    this.currentPage.set(0);
    this.load(false);
  }

  onSearchTextChange(value: string): void {
    this.searchText.set(value);
    this.currentPage.set(0);
    this.load();
  }

  applyFilters(result: FilterResult): void {
    this.filterSector.set(many(result['sector']));
    this.filterStatus.set(((result['status'] as string | null) ?? '') as StatusFilter);
    this.filterKyc.set(((result['kyc'] as string | null) ?? '') as KycFilter);
    this.filterCountry.set(many(result['country']));
    this.filterCurrency.set(many(result['currency']));
    this.filterAffaires.set(((result['affaires'] as string | null) ?? '') as AffairesFilter);
    this.filterClientType.set(many(result['clientType']));
    this.currentPage.set(0);
    this.load();
  }

  goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages()) return;
    this.currentPage.set(page);
    this.load(false);
  }

  /** `pageSizeChange` fires alone — the page decides to go back to the first page (§7). */
  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.currentPage.set(0);
    this.load(false);
  }

  goToNewClient(): void {
    this.router.navigate(['new'], { relativeTo: this.activatedRoute });
  }

  /** Même permission que le bouton « Modifier » de la fiche client. */
  readonly canEdit = computed(() => this.userStore.hasPermission('FACT_MANAGE_INVOICING'));

  /** « Modifier » du menu ⋮ : l'assistant en mode édition (`clients/:id/edit`). */
  navigateToEdit(id: number): void {
    this.router.navigate([id, 'edit'], { relativeTo: this.activatedRoute });
  }

  navigateToDetail(id: number): void {
    this.router.navigate([id], { relativeTo: this.activatedRoute });
  }
}
