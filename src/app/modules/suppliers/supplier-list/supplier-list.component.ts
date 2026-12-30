import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { CountryPickerService } from '../../../core/country-picker.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  selectSelectedCountryId,
  ButtonComponent, FieldMessageComponent, MetricCardComponent, MetricCardOptions,
  MetricDelta, PageComponent, PageHeaderComponent, PaginationComponent,
  SearchToolbarComponent, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import type {
  FilterField, FilterResult, SearchToolbarFilterConfig,
} from '@khalilrebhiitec/daf360';
import { SupplierService } from '../supplier.service';
import { ClientService } from '../../clients/client.service';
import {
  SupplierDto, SupplierExtraFilter, SupplierStatsDto, SupplierStatusFilter,
} from '../supplier.model';
import { FactListService } from '../../../core/fact-list.service';
import { ExportService } from '../../../core/export.service';
import { ListValueDto } from '../../cost/cost.model';
import { PermissionDirective } from '../../../shared/permission.directive';
import { TableSort, sortParam } from '../../../shared/table-tools';
import { SuppliersCardsSectionComponent } from './suppliers-cards-section.component';
import { SuppliersTableSectionComponent } from './suppliers-table-section.component';
import { SupplierListStateService } from './supplier-list-state.service';
import { HeaderPaysService } from '../../../core/header-pays.service';

type ViewMode = 'grid' | 'list';

/** Présence d'une donnée (IBAN, n° TVA) — mapped to the backend `hasIban` / `hasTva` flags. */
type PresenceFilter = '' | 'with' | 'without';

function presenceToFlag(v: PresenceFilter): boolean | null {
  return v === 'with' ? true : v === 'without' ? false : null;
}

function toPresence(raw: unknown): PresenceFilter {
  return raw === 'with' || raw === 'without' ? raw : '';
}

/** Valeurs cochées d'un filtre à choix multiple (chaîne d'un ancien état, ou tableau) → `string[]` propre. */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '');
  return typeof v === 'string' && v !== '' ? [v] : [];
}

/**
 * Liste des fournisseurs, refondue sur le squelette des autres listes finance.
 *
 * Ce qui a disparu :
 * - le **panneau scindé** (table à gauche, fiche à droite). Une fiche coincée dans un
 *   tiers de page ne pouvait ni respirer ni s'ouvrir en propre : elle vit maintenant à
 *   `/finance/suppliers/:id`, comme les fiches facture, client et recouvrement.
 * - la **liste mobile dupliquée** (`.mob-list` / `.mob-row`), qui redessinait chaque
 *   fournisseur dans un second balisage sous 640 px, avec ses propres couleurs de
 *   statut — la vue cartes remplit ce rôle à toutes les largeurs.
 * - la **barre d'outils mobile maison** (`matchMedia`, `mobileSearchOpen`, trois
 *   boutons icône) : `daf-search-toolbar` est déjà responsive.
 * - la **modale de création en ligne** (`createTpl` et ses sept signaux `create*`),
 *   morte depuis que `openCreateModal()` navigue vers l'assistant `/new`.
 * - les 244 lignes de SCSS et l'en-tête maison à icône (`daf-page-header` n'en prend
 *   pas, par principe — cf. 4.11.0).
 *
 * Ce qui reste ici : la requête, la recherche et la pagination. Les deux vues sont des
 * composants sans état (UI-PLAYBOOK §8b).
 */
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.SUPPLIERS.${key}_TITLE`, textKey: `GUIDE.SUPPLIERS.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'storefront'),
  step('NEW', 'add', 'suppliers-new'),
  step('KPIS', 'monitoring', 'suppliers-kpis'),
  step('TOOLBAR', 'search', 'suppliers-toolbar'),
  step('STATUS', 'filter_list', 'suppliers-toolbar'),
  step('LIST', 'grid_view', 'suppliers-list'),
  step('END', 'help'),
];

@Component({
  selector: 'app-supplier-list',
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, PermissionDirective,
    PageComponent, PageHeaderComponent, ButtonComponent, MetricCardComponent,
    SearchToolbarComponent, PaginationComponent, FieldMessageComponent,
    SuppliersCardsSectionComponent, SuppliersTableSectionComponent,
    PageGuideComponent,
  ],
  host: { class: 'block' },
  templateUrl: './supplier-list.component.html',
})
export class SupplierListComponent implements OnInit {
  /** Sélecteur de pays : seulement les pays qui ont des fournisseurs (liste complète rendue en quittant la page). */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    picker.restrictWhileAlive(this, picker.usedPays('suppliers'), inject(DestroyRef));
  })();

  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(SuppliersTableSectionComponent);

  readonly guideSteps = GUIDE_STEPS;

  private readonly svc        = inject(SupplierService);
  private readonly clientSvc  = inject(ClientService);
  private readonly factListSvc = inject(FactListService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly translate  = inject(TranslateService);
  private readonly exportSvc  = inject(ExportService);

  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  /** Le pays de l'utilisateur (`/ref/me`) — 0 tant qu'il n'est pas connu. */
  private readonly ownPaysId = signal(0);
  private readonly headerPaysList = inject(HeaderPaysService).paysList;

  /**
   * Les entités des fournisseurs : ids FINANCE de tous les drapeaux cochés (`178,63`) ;
   * null = « Tous les pays » (le serveur applique alors le périmètre du rôle).
   */
  readonly paysId = computed<string | null>(() => this.headerPaysList() ?? null);
  private loadedPaysId: string | null | undefined = undefined;

  /**
   * Le pays des CATÉGORIES (liste SUPPLIER_CATEGORY, paramétrée par pays) : un seul pays
   * à la fois — le drapeau s'il n'y en a qu'un ; sinon le pays de l'utilisateur s'il est
   * coché (ou si rien n'est coché), sinon le premier coché. 0 = pas encore connu.
   */
  readonly categoryPaysId = computed<number>(() => {
    const ids = (this.paysId() ?? '').split(',').map(Number).filter(id => Number.isInteger(id) && id > 0);
    const own = this.ownPaysId();
    if (ids.length === 1) return ids[0];
    if (!ids.length || ids.includes(own)) return own;
    return ids[0];
  });
  private loadedCategoryPaysId = 0;

  /** Changement de drapeaux : liste (page 0) et tuiles rechargées. */
  private readonly followPays = effect(() => {
    const paysId = this.paysId();
    untracked(() => {
      if (paysId === this.loadedPaysId) return;
      const first = this.loadedPaysId === undefined;
      this.loadedPaysId = paysId;
      if (!first) this.currentPage.set(0);
      this.loadSuppliers();
      this.loadStats();
    });
  });

  /** Catégories du pays retenu, comme dans l'administration (paramétrage par pays). */
  private readonly followCategoryPays = effect(() => {
    const paysId = this.categoryPaysId();
    untracked(() => {
      if (!paysId || paysId === this.loadedCategoryPaysId) return;
      this.loadedCategoryPaysId = paysId;
      this.factListSvc.getListValues('SUPPLIER_CATEGORY', paysId)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(list => { if (paysId === this.categoryPaysId()) this.supplierTypes.set(list); });
    });
  });

  suppliers = signal<SupplierDto[]>([]);
  stats     = signal<SupplierStatsDto>({ total: 0, withIban: 0, withTva: 0, countries: 0 });
  error     = signal<string | null>(null);

  totalElements = signal(0);
  totalPages    = signal(0);
  currentPage   = signal(0);
  /** Tri serveur choisi dans l'en-tête du tableau (clé de colonne), `null` = ordre par défaut. */
  readonly sort = signal<TableSort | null>(null);
  pageSize      = signal(20);

  /** `firstLoad` pilote le squelette de page entière, `loading` seulement la section (§5). */
  firstLoad = signal(true);
  loading   = signal(false);

  searchText = signal('');
  viewMode   = signal<ViewMode>('grid');

  /**
   * Filtre de statut — le seul filtre serveur qui existe pour ce référentiel.
   *
   * Il ouvre le seul angle mort de cette page : un fournisseur désactivé n'était
   * atteignable par AUCUN écran. Ni la liste ni la recherche ne le renvoyaient, aucun
   * endpoint ne le réactive, et son `code` restait pris — la fiche n'était joignable
   * qu'en tapant son identifiant dans l'URL. « Actifs » reste le défaut : c'est le
   * référentiel utilisable, et c'est aussi ce que le serveur renvoie sans paramètre.
   */
  statusFilter = signal<SupplierStatusFilter>('ACTIVE');
  /** Type de fournisseur (id de valeur SUPPLIER_CATEGORY, en chaîne) — sent as `typeId`. */
  typeFilter   = signal<string[]>([]);
  /** IBAN renseigné / manquant — sent as `hasIban`. */
  ibanFilter   = signal<PresenceFilter>('');
  /** N° TVA renseigné / manquant — sent as `hasTva`. */
  tvaFilter    = signal<PresenceFilter>('');
  /** Options du filtre « Type » : la liste configurable SUPPLIER_CATEGORY. */
  supplierTypes = signal<ListValueDto[]>([]);

  private readonly listState = inject(SupplierListStateService);

  /**
   * Chaque changement de filtre, de tri, de page ou de vue est mémorisé, pour que le
   * retour depuis une fiche (fil d'Ariane) retrouve la liste telle qu'on l'a quittée.
   * Le premier passage a lieu après `ngOnInit`, donc après la restauration : il réécrit
   * l'état restauré, sans l'écraser par des valeurs par défaut.
   */
  private readonly persistState = effect(() => {
    this.listState.save({
      searchText:   this.searchText(),
      statusFilter: this.statusFilter(),
      typeFilter:   this.typeFilter(),
      ibanFilter:   this.ibanFilter(),
      tvaFilter:    this.tvaFilter(),
      sort:         this.sort(),
      page:         this.currentPage(),
      pageSize:     this.pageSize(),
      viewMode:     this.viewMode(),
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
    this.statusFilter.set(s.statusFilter);
    this.typeFilter.set(many(s.typeFilter));
    this.ibanFilter.set(s.ibanFilter);
    this.tvaFilter.set(s.tvaFilter);
    this.sort.set(s.sort);
    this.currentPage.set(s.page);
    this.pageSize.set(s.pageSize);
    this.viewMode.set(s.viewMode);
  }

  /** Type / IBAN / TVA, partagés par la liste et les tuiles. */
  private extraFilter(): SupplierExtraFilter {
    return {
      typeId:  this.typeFilter().map(Number).filter(n => Number.isFinite(n)),
      hasIban: presenceToFlag(this.ibanFilter()),
      hasTva:  presenceToFlag(this.tvaFilter()),
    };
  }

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const presence = [
      { value: 'with',    label: t('SUPPLIERS.LIST.FILTER.FILLED')  },
      { value: 'without', label: t('SUPPLIERS.LIST.FILTER.MISSING') },
    ];
    return [
      {
        name:  'status',
        label: t('SUPPLIERS.LIST.FILTER.STATUS'),
        type:  'select',
        options: [
          { value: 'ACTIVE',   label: t('SUPPLIERS.LIST.FILTER.STATUS_ACTIVE') },
          { value: 'INACTIVE', label: t('SUPPLIERS.LIST.FILTER.STATUS_INACTIVE') },
          { value: 'ALL',      label: t('SUPPLIERS.LIST.FILTER.STATUS_ALL') },
        ],
        hint: t('SUPPLIERS.LIST.FILTER.STATUS_HINT'),
      },
      {
        name:  'type',
        label: t('SUPPLIERS.LIST.TABLE.TYPE'),
        type:  'multiselect',
        placeholder: t('SUPPLIERS.LIST.FILTER.STATUS_ALL'),
        options: this.supplierTypes().map(v => ({
          value: String(v.id),
          label: this.translate.currentLang() === 'en' ? (v.labelEn || v.labelFr) : v.labelFr,
        })),
      },
      {
        // « Manquant » est le cas utile : sans IBAN, on ne peut pas payer le fournisseur.
        name:  'iban',
        label: t('SUPPLIERS.LIST.TABLE.IBAN'),
        type:  'select',
        placeholder: t('SUPPLIERS.LIST.FILTER.STATUS_ALL'),
        options: presence,
      },
      {
        name:  'tva',
        label: t('SUPPLIERS.LIST.TABLE.TVA'),
        type:  'select',
        placeholder: t('SUPPLIERS.LIST.FILTER.STATUS_ALL'),
        options: presence,
      },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    return {
      title:        this.translate.instant('SUPPLIERS.LIST.FILTERS'),
      applyLabel:   this.translate.instant('SUPPLIERS.LIST.FILTER_APPLY'),
      cancelLabel:  this.translate.instant('SUPPLIERS.LIST.FILTER_CANCEL'),
      resetLabel:   this.translate.instant('SUPPLIERS.LIST.FILTER_RESET'),
      triggerLabel: this.translate.instant('SUPPLIERS.LIST.FILTERS'),
      // Les valeurs initiales du panneau suivent l'état réel de la page : réouvrir le
      // panneau après un filtrage doit montrer ce qui est appliqué, pas « Actifs ».
      // Forme INTERNE du panneau : un `select` s'y lit en `string[]` — une chaîne nue
      // semait un contrôle qui se relisait vide.
      initialValues: {
        status: [this.statusFilter()],
        type:   this.typeFilter(),
        iban:   this.ibanFilter() ? [this.ibanFilter()] : [],
        tva:    this.tvaFilter()  ? [this.tvaFilter()]  : [],
      },
    };
  });


  // ═══ Indicateurs ══════════════════════════════════════════════════════════

  /**
   * Classes Tailwind littérales et complètes sur des jetons de la lib (UI-PLAYBOOK
   * §3/§4). L'ancienne page passait par `app-affaire-kpi-card` et son `variant="green"` /
   * `"red"`, une échelle de couleurs propre au module affaires que rien d'autre en
   * finance ne parle.
   */
  readonly kpiTotal     : MetricCardOptions = { icon: 'storefront',      iconColor: 'text-primary',   iconBg: 'bg-primary/10'   };
  readonly kpiIban      : MetricCardOptions = { icon: 'account_balance', iconColor: 'text-teal',      iconBg: 'bg-teal/10'      };
  readonly kpiTva       : MetricCardOptions = { icon: 'receipt_long',    iconColor: 'text-secondary', iconBg: 'bg-secondary/10' };
  readonly kpiCountries : MetricCardOptions = { icon: 'public',          iconColor: 'text-tertiary',  iconBg: 'bg-tertiary/10'  };

  /** Part des fournisseurs actifs disposant d'un IBAN — leur seule condition de paiement. */
  readonly ibanPct = computed(() => {
    const s = this.stats();
    return s.total > 0 ? Math.round((s.withIban / s.total) * 100) : 0;
  });

  readonly tvaPct = computed(() => {
    const s = this.stats();
    return s.total > 0 ? Math.round((s.withTva / s.total) * 100) : 0;
  });

  private pctDelta(pct: number): MetricDelta | null {
    this.translate.currentLang();
    if (!this.stats().total) return null;
    return {
      value: this.translate.instant('SUPPLIERS.LIST.KPI.PCT_OF_BASE', { pct }),
      // Une complétude partielle n'est pas une bonne nouvelle : au-dessous de 100 %, il
      // manque quelque chose pour payer ou pour déclarer.
      direction: pct >= 100 ? 'up' : 'down',
    };
  }

  readonly ibanDelta = computed<MetricDelta | null>(() => this.pctDelta(this.ibanPct()));
  readonly tvaDelta  = computed<MetricDelta | null>(() => this.pctDelta(this.tvaPct()));

  /**
   * Les tuiles comptent la liste filtrée (recherche, statut, type / IBAN / TVA), toutes
   * pages. Le delta de la première tuile rappelle le statut retenu, sinon on lit
   * « 42 fournisseurs » comme un total historique.
   */
  readonly scopeDelta = computed<MetricDelta | null>(() => {
    this.translate.currentLang();
    const status = this.statusFilter();
    const key = status === 'INACTIVE' ? 'SCOPE_INACTIVE' : status === 'ALL' ? 'SCOPE_ALL' : 'SCOPE_ACTIVE';
    return { value: this.translate.instant('SUPPLIERS.LIST.KPI.' + key), direction: 'neutral' };
  });

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('SUPPLIERS.LIST.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('SUPPLIERS.LIST.VIEW_LIST') },
    ];
  });

  // ═══ Chargement ═══════════════════════════════════════════════════════════

  ngOnInit(): void {
    this.restoreState();
    // Liste et tuiles : `followPays` (drapeaux). Le pays de l'utilisateur ne sert plus qu'aux
    // catégories (`categoryPaysId`) — sans lui, le serveur borne déjà la liste au périmètre.
    this.clientSvc.getMyPays().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: id => { if (id && id > 0) this.ownPaysId.set(id); },
      error: () => { /* catégories du premier drapeau, ou aucune */ },
    });
  }

  loadSuppliers(): void {
    const paysId = this.paysId();
    this.loading.set(true);
    this.error.set(null);
    this.svc.getSuppliers({
      paysId,
      search: this.searchText().trim() || undefined,
      status: this.statusFilter(),
      ...this.extraFilter(),
      page:   this.currentPage(),
      size:   this.pageSize(),
      sort:   sortParam(this.sort()),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => {
        if (paysId !== this.paysId()) return;   // réponse de l'ancien pays
        // Page restaurée devenue hors limites (fournisseurs désactivés entre-temps) :
        // on retombe sur la première plutôt que d'afficher une liste vide.
        if (r.content.length === 0 && this.currentPage() > 0) {
          this.currentPage.set(0);
          this.loadSuppliers();
          return;
        }
        this.suppliers.set(r.content);
        this.totalElements.set(r.totalElements);
        this.totalPages.set(r.totalPages);
        this.loading.set(false);
        this.firstLoad.set(false);
      },
      error: () => {
        this.error.set(this.translate.instant('SUPPLIERS.LIST.ERROR_LOAD'));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  /** Export généré par le backend (SupplierListExportController) : tous les fournisseurs de
   * l'entité qui répondent à la recherche, aux filtres et au tri — pagination ignorée.
   * Feuilles Fournisseurs + Synthèse. */
  exportExcel(): void {
    const paysId = this.paysId();
    if (!this.totalElements()) return;
    const extra = this.extraFilter();
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    this.exportSvc.download(
      this.exportSvc.suppliers(paysId, {
        search:  this.searchText().trim() || null,
        status:  this.statusFilter(),
        typeId:  extra.typeId ?? null,
        hasIban: extra.hasIban ?? null,
        hasTva:  extra.hasTva ?? null,
        sort:    sortParam(this.sort()),
      }),
      `Fournisseurs_${day}.xlsx`, this.exporting);
  }

  /** Bumped à chaque demande de tuiles : seule la réponse aux derniers critères est gardée. */
  private statsSeq = 0;

  /** Tuiles sur la liste filtrée : mêmes recherche, statut et filtres que le tableau. */
  loadStats(): void {
    const seq = ++this.statsSeq;
    this.svc.getStats(this.paysId(), this.extraFilter(), this.searchText(), this.statusFilter())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(s => { if (seq === this.statsSeq) this.stats.set(s); });
  }

  /**
   * Recherche côté serveur : `GET /suppliers/search` prend `q`. L'anti-rebond est celui
   * de `daf-search-toolbar` — le `Subject` + `debounceTime` + `distinctUntilChanged`
   * qu'on tenait à la main faisait exactement cela.
   */
  /** Nouveau tri d'en-tête → retour à la première page, triée par le serveur. */
  onSortChange(sort: TableSort | null): void {
    this.sort.set(sort);
    this.currentPage.set(0);
    this.loadSuppliers();
  }

  onSearchTextChange(value: string): void {
    this.searchText.set(value);
    this.currentPage.set(0);
    this.loadSuppliers();
    this.loadStats();
  }

  /**
   * Le panneau renvoie tous ses champs à chaque application ; une valeur absente ou
   * inconnue retombe sur « Actifs » plutôt que d'élargir la liste par accident — le
   * serveur refuserait de toute façon un statut hors ACTIVE/INACTIVE/ALL.
   */
  onFilterApply(result: FilterResult): void {
    const raw = result['status'];
    const next: SupplierStatusFilter =
      raw === 'INACTIVE' || raw === 'ALL' ? raw : 'ACTIVE';
    this.statusFilter.set(next);
    this.typeFilter.set(many(result['type']));
    this.ibanFilter.set(toPresence(result['iban']));
    this.tvaFilter.set(toPresence(result['tva']));
    this.currentPage.set(0);
    this.loadSuppliers();
    // Les tuiles suivent tout le panneau, statut compris (le delta de la première le rappelle).
    this.loadStats();
  }

  onFilterReset(): void {
    this.statusFilter.set('ACTIVE');
    this.typeFilter.set([]);
    this.ibanFilter.set('');
    this.tvaFilter.set('');
    this.currentPage.set(0);
    this.loadSuppliers();
    this.loadStats();
  }

  goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages()) return;
    this.currentPage.set(page);
    this.loadSuppliers();
  }

  /** `pageSizeChange` arrive seul — la page décide de revenir à la première (§7). */
  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.currentPage.set(0);
    this.loadSuppliers();
  }

  navigateToDetail(id: number): void {
    this.router.navigate([id], { relativeTo: this.route });
  }

  goToNewSupplier(): void {
    this.router.navigate(['new'], { relativeTo: this.route });
  }
}
