import { Component, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { rememberPageState } from '../../../core/page-state';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  FieldMessageComponent, FilterField, FilterResult, PaginationComponent, SearchToolbarComponent,
  SearchToolbarFilterConfig, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { SubcontractingService } from '../subcontracting.service';
import { SousTraitantDto, StFiltreIndexDto } from '../subcontracting.model';
import { StCardsSectionComponent } from './st-cards-section.component';
import { StTableSectionComponent } from './st-table-section.component';
import { ExportService } from '../../../core/export.service';

type ViewMode = 'grid' | 'list';
type StatusFilter = 'active' | 'inactive';

/** Jour local 'YYYY-MM-DD' — jamais `toISOString()`, qui décale d'un jour en UTC. */
function toIsoDay(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
@Component({
  selector: 'app-sous-traitants-tab',
  imports: [ExcelExportButtonComponent,
    TranslatePipe, FieldMessageComponent, PaginationComponent,
    SearchToolbarComponent, StCardsSectionComponent, StTableSectionComponent,
  ],
  // Sans boîte : barre, liste et pagination sont des enfants directs du rythme de daf-page.
  host: { style: 'display: contents' },
  templateUrl: './sous-traitants-tab.component.html',
})
export class SousTraitantsTabComponent {
  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(StTableSectionComponent);

  /** Les entités listées : drapeaux cochés (`178,63`) ; null = tout le périmètre du rôle. */
  listPays = input<string | null>(null);

  /**
   * Ids des sous-traitants de la liste filtrée, quand une recherche ou un filtre est actif
   * (`null` sinon) : la page recalcule ses tuiles KPI sur eux, pour qu'elles suivent la liste.
   */
  readonly visibleIdsChange = output<number[] | null>();
  private readonly emitVisibleIds = effect(() => {
    const filtered = !!this.searchText().trim() || this.filterStatuses().length > 0
      || this.filterTypes().length > 0 || this.filterCountries().length > 0
      || this.filterAffaires().length > 0 || !!this.filterInvoiced()?.length
      || !!this.filterCreated()?.length || this.filterNoTaxId();
    const ids = filtered ? this.visibleList().map(st => st.id) : null;
    untracked(() => this.visibleIdsChange.emit(ids));
  });

  private readonly svc       = inject(SubcontractingService);
  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);

  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  /** Export Excel des sous-traitants affichés (recherche + filtres), dans l'ordre de l'écran. */
  exportExcel(): void {
    if (!this.visibleList().length) return;
    const d = new Date();
    this.exportSvc.download(
      this.exportSvc.sousTraitants(this.listPays(), this.visibleList().map(st => st.id)),
      `${this.translate.instant('SUBCONTRACTING.TABS.SUBCONTRACTORS')}_${toIsoDay(d)}.xlsx`, this.exporting);
  }

  list    = signal<SousTraitantDto[]>([]);
  loading = signal(false);
  error   = signal<string | null>(null);

  searchText   = signal('');
  // Filtres multi-sélection : [] = tous.
  /** Actif / inactif. */
  filterStatuses  = signal<StatusFilter[]>([]);
  /** Type (V165) : THIRD_PARTY / INTER_COMPANY. */
  filterTypes     = signal<string[]>([]);
  /** Pays saisi sur la fiche (`country`, texte libre). */
  filterCountries = signal<string[]>([]);
  /** Affaires (ids en chaîne) : sous-traitants ayant une sous-traitance sur l'une d'elles. */
  filterAffaires  = signal<string[]>([]);
  /** Date de facture : sous-traitants ayant au moins une facture dans la plage (incluse). */
  filterInvoiced  = signal<Date[] | null>(null);
  /** Date de création : 1 date = un seul jour, 2 dates = plage incluse. */
  filterCreated = signal<Date[] | null>(null);
  /** Ne garder que les fiches sans n° fiscal — à compléter avant tout ordre ou paiement. */
  filterNoTaxId = signal(false);
  viewMode     = signal<ViewMode>('grid');
  /** Pagination locale (base 0), comme la liste clients : 10 / 20 / 50 / 100. */
  page         = signal(0);
  pageSize     = signal(20);

  /** Affaires et dates de facture par sous-traitant (GET /sous-traitants/filtres). */
  readonly filtreIndex = signal<Map<number, StFiltreIndexDto>>(new Map());

  /** Recherche, filtres et vue gardés en changeant de page Finance. */
  private readonly memory = rememberPageState('subcontracting.sous-traitants', {
    searchText: this.searchText, filterStatuses: this.filterStatuses, filterTypes: this.filterTypes,
    filterCountries: this.filterCountries, filterAffaires: this.filterAffaires, filterInvoiced: this.filterInvoiced,
    filterCreated: this.filterCreated, filterNoTaxId: this.filterNoTaxId, viewMode: this.viewMode,
    pageSize: this.pageSize,
  });

  /**
   * Search and the status filter are client-side projections: the endpoint returns the
   * whole list for an entity in one call, so there is nothing to re-fetch; the page
   * on screen is cut from it (`pagedList`).
   */
  readonly visibleList = computed<SousTraitantDto[]>(() => {
    const q = this.searchText().trim().toLowerCase();
    const statuses  = this.filterStatuses();
    const types     = this.filterTypes();
    const countries = this.filterCountries();
    const affaires  = new Set(this.filterAffaires().map(Number));
    const invoiced  = this.filterInvoiced();
    const invFrom   = invoiced?.length ? toIsoDay(invoiced[0]) : null;
    const invTo     = invoiced?.length ? toIsoDay(invoiced[1] ?? invoiced[0]) : null;
    const index     = this.filtreIndex();
    const created = this.filterCreated();
    const from    = created?.length ? toIsoDay(created[0]) : null;
    const to      = created?.length ? toIsoDay(created[1] ?? created[0]) : null;
    const noTaxId = this.filterNoTaxId();
    return this.list().filter(st => {
      // La liste arrive désactivés compris : sans filtre Statut, seuls les actifs (comme avant) ;
      // les désactivés ne s'affichent que si « Inactif » est coché.
      if (statuses.length ? !statuses.includes(st.isActive ? 'active' : 'inactive') : !st.isActive) return false;
      if (types.length && !types.includes(st.stType ?? 'THIRD_PARTY')) return false;
      if (countries.length && !countries.includes((st.country ?? '').trim())) return false;
      if (affaires.size && !index.get(st.id)?.affaires.some(a => affaires.has(a.affaireId))) return false;
      if (invFrom && invTo
          && !index.get(st.id)?.factureDates.some(d => d >= invFrom && d <= invTo)) return false;
      if (from && to) {
        // `createdAt` est un LocalDateTime sans fuseau : ses 10 premiers caractères
        // sont le jour tel que saisi, comparable en chaîne ISO.
        const day = (st.createdAt ?? '').slice(0, 10);
        if (!day || day < from || day > to) return false;
      }
      if (noTaxId && (st.taxId ?? '').trim()) return false;
      if (!q) return true;
      return [st.name, st.contactName, st.city, st.contactEmail, st.contactPhone, st.taxId, st.country]
        .some(v => (v ?? '').toLowerCase().includes(q));
    });
  });

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.visibleList().length / this.pageSize())));

  /** La page affichée — bornée si la liste filtrée a rétréci sous la page courante. */
  readonly pagedList = computed(() => {
    const size = this.pageSize();
    const p = Math.min(this.page(), this.totalPages() - 1);
    return this.visibleList().slice(p * size, (p + 1) * size);
  });

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('SUBCONTRACTING.ST.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('SUBCONTRACTING.ST.VIEW_LIST') },
    ];
  });

  /** Pays présents dans la liste chargée (texte libre, dédoublonné), triés par libellé. */
  private readonly countryOptions = computed(() =>
    [...new Set(this.list().map(st => (st.country ?? '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b))
      .map(c => ({ value: c, label: c })));

  /** Affaires présentes dans l'index (sous-traitances des sous-traitants listés), par référence. */
  private readonly affaireOptions = computed(() => {
    const byId = new Map<number, { value: string; label: string }>();
    for (const e of this.filtreIndex().values()) {
      for (const a of e.affaires) {
        if (byId.has(a.affaireId)) continue;
        const ref = a.reference ?? `#${a.affaireId}`;
        byId.set(a.affaireId, { value: String(a.affaireId), label: a.intitule ? `${ref} — ${a.intitule}` : ref });
      }
    }
    return [...byId.values()].sort((x, y) => x.label.localeCompare(y.label));
  });

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      {
        name: 'status',
        label: t('SUBCONTRACTING.ST.TABLE.STATUS'),
        type: 'multiselect',
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'),
        options: [
          { value: 'active',   label: t('SUBCONTRACTING.ST.ACTIVE')   },
          { value: 'inactive', label: t('SUBCONTRACTING.ST.INACTIVE') },
        ],
      },
      {
        name: 'type',
        label: t('SUBCONTRACTING.ST.TYPE.FILTER'),
        type: 'multiselect',
        placeholder: t('SUBCONTRACTING.ST.TYPE.ALL'),
        options: [
          { value: 'THIRD_PARTY',   label: t('SUBCONTRACTING.ST.TYPE.THIRD_PARTY') },
          { value: 'INTER_COMPANY', label: t('SUBCONTRACTING.ST.TYPE.INTER_COMPANY') },
        ],
      },
      {
        name: 'country',
        label: t('SUBCONTRACTING.ST.TABLE.COUNTRY'),
        type: 'multiselect',
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'),
        searchable: true,
        options: this.countryOptions(),
      },
      {
        name: 'affaire',
        label: t('SUBCONTRACTING.ST.FILTER_AFFAIRE'),
        type: 'multiselect',
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'),
        searchable: true,
        options: this.affaireOptions(),
      },
      {
        name: 'invoiced',
        label: t('SUBCONTRACTING.ST.FILTER_INVOICE_DATE'),
        type: 'daterange',
        hint: t('SUBCONTRACTING.ST.FILTER_INVOICE_DATE_HINT'),
      },
      {
        name: 'created',
        label: t('SUBCONTRACTING.ST.FILTER_CREATED'),
        type: 'daterange',
      },
      {
        name: 'noTaxId',
        label: t('SUBCONTRACTING.ST.FILTER_NO_TAX_ID'),
        type: 'checkbox',
      },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('SUBCONTRACTING.ST.FILTER_TITLE'),
      applyLabel:   t('SUBCONTRACTING.ST.FILTER_APPLY'),
      cancelLabel:  t('SUBCONTRACTING.ST.MODAL.CANCEL'),
      resetLabel:   t('SUBCONTRACTING.ST.FILTER_RESET'),
      triggerLabel: t('SUBCONTRACTING.ST.FILTERS'),
      // Seeded once, in the panel's internal shape — a select is a string[] (§10b).
      initialValues: {
        status:   this.filterStatuses(),
        type:     this.filterTypes(),
        country:  this.filterCountries(),
        affaire:  this.filterAffaires(),
        invoiced: this.filterInvoiced(),
        created:  this.filterCreated(),
        noTaxId: this.filterNoTaxId(),
      },
    };
  });

  constructor() {
    // Les drapeaux changent : la liste suit (null = tout le périmètre du rôle).
    effect(() => {
      const pays = this.listPays();
      untracked(() => this.load(pays));
    });
  }

  load(pays: string | null = this.listPays()): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc.listSousTraitants(pays, true).subscribe({
      next: l => { this.list.set(l); this.loading.set(false); },
      error: () => {
        this.error.set(this.translate.instant('SUBCONTRACTING.ST.ERROR_LOAD'));
        this.loading.set(false);
      },
    });
    // Index des filtres Affaire / Période de facture ; en échec, ces deux filtres restent vides.
    this.svc.filtreIndex(pays).subscribe({
      next: rows => this.filtreIndex.set(new Map(rows.map(r => [r.sousTraitantId, r]))),
      error: () => this.filtreIndex.set(new Map()),
    });
  }

  onSearch(text: string): void {
    this.searchText.set(text);
    this.page.set(0);
  }

  goToPage(p: number): void {
    if (p < 0 || p >= this.totalPages()) return;
    this.page.set(p);
  }

  /** `pageSizeChange` arrive seul — retour à la première page (§7). */
  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.page.set(0);
  }

  applyFilters(result: FilterResult): void {
    this.page.set(0);
    const many = (v: unknown): string[] => (Array.isArray(v) ? v as string[] : v ? [String(v)] : []);
    this.filterStatuses.set(many(result['status']) as StatusFilter[]);
    this.filterTypes.set(many(result['type']));
    this.filterCountries.set(many(result['country']));
    this.filterAffaires.set(many(result['affaire']));
    const invoiced = result['invoiced'];
    this.filterInvoiced.set(Array.isArray(invoiced) && invoiced.length ? invoiced as Date[] : null);
    const created = result['created'];
    this.filterCreated.set(Array.isArray(created) && created.length ? created as Date[] : null);
    this.filterNoTaxId.set(result['noTaxId'] === true);
  }

  // ── Fiche : modification et désactivation s'y font (st-detail) ─────────────────
  /** Fiche sous-traitant, comme la fiche client (clients/:id). */
  openDetail(st: SousTraitantDto): void {
    this.router.navigate([st.id], { relativeTo: this.route });
  }

}
