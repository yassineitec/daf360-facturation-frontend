import { Component, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { rememberPageState } from '../../../core/page-state';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  FieldMessageComponent, FilterField, FilterResult, PaginationComponent, SearchToolbarComponent,
  SearchToolbarFilterConfig, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { SubcontractingService } from '../subcontracting.service';
import { SousTraitantDto } from '../subcontracting.model';
import { StCardsSectionComponent } from './st-cards-section.component';
import { StTableSectionComponent } from './st-table-section.component';
import { ExportService } from '../../../core/export.service';

type ViewMode = 'grid' | 'list';
type StatusFilter = '' | 'active' | 'inactive';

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
  /** Actif / inactif — '' = tous. */
  filterStatus = signal<StatusFilter>('');
  /** Type (V165) : THIRD_PARTY / INTER_COMPANY — '' = tous. */
  filterType   = signal('');
  /** Pays saisi sur la fiche (`country`, texte libre) — '' = tous. */
  filterCountry = signal('');
  /** Date de création : 1 date = un seul jour, 2 dates = plage incluse. */
  filterCreated = signal<Date[] | null>(null);
  /** Ne garder que les fiches sans n° fiscal — à compléter avant tout ordre ou paiement. */
  filterNoTaxId = signal(false);
  viewMode     = signal<ViewMode>('grid');
  /** Pagination locale (base 0), comme la liste clients : 10 / 20 / 50 / 100. */
  page         = signal(0);
  pageSize     = signal(20);

  /** Recherche, filtres et vue gardés en changeant de page Finance. */
  private readonly memory = rememberPageState('subcontracting.sous-traitants', {
    searchText: this.searchText, filterStatus: this.filterStatus, filterType: this.filterType, filterCountry: this.filterCountry,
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
    const status  = this.filterStatus();
    const type    = this.filterType();
    const country = this.filterCountry();
    const created = this.filterCreated();
    const from    = created?.length ? toIsoDay(created[0]) : null;
    const to      = created?.length ? toIsoDay(created[1] ?? created[0]) : null;
    const noTaxId = this.filterNoTaxId();
    return this.list().filter(st => {
      if (status === 'active'   && !st.isActive) return false;
      if (status === 'inactive' &&  st.isActive) return false;
      if (type && (st.stType ?? 'THIRD_PARTY') !== type) return false;
      if (country && (st.country ?? '').trim() !== country) return false;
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

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      {
        name: 'status',
        label: t('SUBCONTRACTING.ST.TABLE.STATUS'),
        type: 'select',
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'),
        options: [
          { value: 'active',   label: t('SUBCONTRACTING.ST.ACTIVE')   },
          { value: 'inactive', label: t('SUBCONTRACTING.ST.INACTIVE') },
        ],
      },
      {
        name: 'type',
        label: t('SUBCONTRACTING.ST.TYPE.FILTER'),
        type: 'select',
        placeholder: t('SUBCONTRACTING.ST.TYPE.ALL'),
        options: [
          { value: 'THIRD_PARTY',   label: t('SUBCONTRACTING.ST.TYPE.THIRD_PARTY') },
          { value: 'INTER_COMPANY', label: t('SUBCONTRACTING.ST.TYPE.INTER_COMPANY') },
        ],
      },
      {
        name: 'country',
        label: t('SUBCONTRACTING.ST.TABLE.COUNTRY'),
        type: 'select',
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'),
        searchable: true,
        options: this.countryOptions(),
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
        status:  this.filterStatus()  ? [this.filterStatus()]  : [],
        type:    this.filterType()    ? [this.filterType()]    : [],
        country: this.filterCountry() ? [this.filterCountry()] : [],
        created: this.filterCreated(),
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
    this.svc.listSousTraitants(pays).subscribe({
      next: l => { this.list.set(l); this.loading.set(false); },
      error: () => {
        this.error.set(this.translate.instant('SUBCONTRACTING.ST.ERROR_LOAD'));
        this.loading.set(false);
      },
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
    this.filterStatus.set(((result['status'] as string | null) ?? '') as StatusFilter);
    this.filterType.set((result['type'] as string | null) ?? '');
    this.filterCountry.set((result['country'] as string | null) ?? '');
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
