import {
  Component, EventEmitter, Input, Output, TemplateRef, computed, contentChild, signal, untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import {
  ButtonComponent, CardComponent, DataTableComponent, FilterField, FilterResult, PaginationComponent,
  SearchToolbarComponent, SearchToolbarFilterConfig, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { TableSort, delegatedSort, sortTableRows, toTableSort } from '../../../shared/table-tools';

/**
 * Largeur de la colonne « ⋮ » (menu d'actions de la ligne) de tous les historiques WIP.
 * Sans largeur, cette colonne custom prenait sa part de la table comme une colonne de données
 * et le bouton flottait au milieu de la ligne ; avec une largeur fixe (bouton + padding) et un
 * `<div class="flex justify-end">` dans le dafCell, le menu est collé au bord droit, comme la
 * colonne d'actions intégrée de la lib (`config.actions`, qui ne sait pas porter un menu).
 */
export const WIP_MENU_COL_WIDTH = '4rem';

/**
 * Largeur de la colonne « MT Client » de tous les historiques WIP (affaire + TS). La table est
 * en layout fixe (8rem par défaut, padding px-4 compris) : le champ de saisie w-32 débordait
 * sur la colonne voisine. Le champ prend maintenant w-full de la cellule, et la colonne est
 * assez large pour un montant à 7 chiffres.
 */
export const MT_CLIENT_COL_WIDTH = '10rem';

/** Ce que la carte passe au tableau de l'écran (`<ng-template #body let-rows let-ctx="ctx">`). */
export interface WipHistoryCardContext {
  /** Les lignes de la page affichée, déjà triées sur tout le jeu. */
  $implicit: TableRow[];
  ctx: {
    /** À brancher sur `(sortChange)` du daf-data-table. */
    onSort: (event: Parameters<typeof toTableSort>[0]) => void;
    /** À fusionner dans la config du tableau : tri délégué à la carte (manualSort). */
    sortConfig: Pick<TableConfig, 'manualSort' | 'defaultSort'>;
  };
}

/**
 * Carte « Historique » d'un onglet WIP / TS WIP — la même pour tous les modes (affaire
 * Forfait, Régie, Livrables ; TS Forfait, TS Régie). Disposition :
 *
 *   [icône] Titre                   [recherche] [Filtres] [export] [outils] [Afficher tout]
 *   ┌ tableau ──────────────────────────────────────────────────────────────────────────┐
 *   └───────────────────────────────────────────────────────────────────────────────────┘
 *   Affichage de 1 à 3 sur 3 éléments                                      ‹ 1 2 3 ›
 *
 * Uniquement des composants de la lib. Filtres et export en icône seule. La carte trie et
 * découpe en pages TOUTES les lignes reçues (`rows`, déjà filtrées / cherchées par l'écran) :
 * l'écran projette son daf-data-table dans `<ng-template #body let-rows let-ctx="ctx">`,
 * avec `[rows]="rows"`, `(sortChange)="ctx.onSort($event)"` et `ctx.sortConfig` dans sa config.
 */
@Component({
  selector: 'app-wip-history-card',
  standalone: true,
  imports: [
    NgTemplateOutlet, TranslatePipe, ButtonComponent, CardComponent, PaginationComponent,
    SearchToolbarComponent, ExcelExportButtonComponent,
  ],
  host: { class: 'block' },
  template: `
    <daf-card [options]="{ variant: 'glass', radius: 'xl', padding: 'md' }" class="history-card-static">
      <div class="wip-history-card flex flex-col gap-4">
        <!-- En-tête : titre à gauche, outils en haut à droite. -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h3 class="flex items-center gap-2 text-[16px] font-bold text-on-surface m-0">
            <span class="material-symbols-outlined text-[22px] text-on-surface-variant" aria-hidden="true">{{ icon }}</span>
            {{ title }}
            @if (subtitle) {
              <span class="text-[12px] font-medium text-on-surface-variant">{{ subtitle }}</span>
            }
          </h3>
          <div class="wip-history-card-tools flex flex-1 items-center justify-end gap-2">
            <daf-search-toolbar class="wip-history-card-search" [card]="false"
              [placeholder]="'COMMON.TABLE.SEARCH_PLACEHOLDER' | translate"
              [value]="search" [debounce]="200"
              (valueChange)="onSearch($event)"
              [filterFields]="filterFields"
              [filterConfig]="iconOnlyFilterConfig()"
              (filterApply)="onFilter($event)"
              (filterReset)="filterReset.emit()"
              [table]="table() ?? null">
              @if (showExport) {
                <app-excel-export-button [title]="'AFFAIRES.DETAIL.TOOLBAR.EXPORT' | translate"
                  [disabled]="exportDisabled" [loading]="exportLoading"
                  (pressed)="export.emit()" />
              }
            </daf-search-toolbar>
            @if (showAll) {
              <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'open_in_full',
                                       title: ('AFFAIRES.WIP.HISTORY_SHOW_ALL' | translate) }"
                (onClick)="showAllClick.emit()" />
            }
          </div>
        </div>

        @if (loading) {
          <p class="text-[13px] text-on-surface-variant m-0">{{ 'AFFAIRES.WIP.LOADING' | translate }}</p>
        } @else if (body()) {
          <ng-container [ngTemplateOutlet]="body()!" [ngTemplateOutletContext]="bodyContext()" />
        }

        <ng-content select="[footer]" />

        @if (!loading && rows.length) {
          <daf-pagination
            [currentPage]="page()"
            [totalPages]="totalPages()"
            [totalElements]="rows.length"
            [pageSize]="pageSize()"
            [pageSizeOptions]="[10, 20, 50]"
            [perPageLabel]="'AFFAIRES.WIP.HISTORY_PER_PAGE' | translate"
            [summaryLabel]="'AFFAIRES.WIP.HISTORY_SUMMARY' | translate"
            [firstPageLabel]="'AFFAIRES.WIP.HISTORY_FIRST_PAGE' | translate"
            [lastPageLabel]="'AFFAIRES.WIP.HISTORY_LAST_PAGE' | translate"
            (pageChange)="pageIndex.set($event)"
            (pageSizeChange)="onPageSize($event)" />
        }
      </div>
    </daf-card>
  `,
  // Global : la barre de la lib vit dans ce composant mais ses classes sont internes.
  styles: [`
    /* La barre de la lib a son padding de carte (p-4 sm:p-5) : ici c'est une ligne d'outils. */
    ::ng-deep .wip-history-card .wip-history-card-search > div {
      padding: 0;
    }
    /* Recherche compacte à droite (la lib l'étire sur toute la largeur). */
    ::ng-deep .wip-history-card .wip-history-card-search {
      display: block;
      width: 100%;
      max-width: 34rem;
    }
    ::ng-deep .wip-history-card .wip-history-card-search input[type='search'] {
      height: 2.5rem;
    }
    /* Tableau à l'aise : lignes un peu plus hautes que la densité par défaut. */
    ::ng-deep .wip-history-card daf-data-table td {
      padding-top: 0.75rem;
      padding-bottom: 0.75rem;
    }
  `],
})
export class WipHistoryCardComponent {
  @Input({ required: true }) title!: string;
  @Input() subtitle = '';
  @Input() icon = 'history';
  @Input() loading = false;

  /** Toutes les lignes (après recherche et filtres de l'écran) — la carte les trie et pagine. */
  @Input({ required: true }) set rows(value: TableRow[]) { this.allRows.set(value ?? []); }
  get rows(): TableRow[] { return this.allRows(); }
  /** Les colonnes du tableau : la carte en a besoin pour trier. */
  @Input({ required: true }) set columns(value: TableColumn[]) { this.cols.set(value ?? []); }

  @Input() search = '';
  @Input() filterFields: FilterField[] = [];
  @Input() set filterConfig(value: SearchToolbarFilterConfig | null | undefined) { this.config.set(value ?? {}); }

  @Input() showExport = true;
  @Input() exportDisabled = false;
  @Input() exportLoading = false;
  /** Bouton « Afficher tout » (popup plein écran de l'historique). */
  @Input() showAll = true;

  @Output() readonly searchChange = new EventEmitter<string>();
  @Output() readonly filterApply = new EventEmitter<FilterResult>();
  @Output() readonly filterReset = new EventEmitter<void>();
  @Output() readonly export = new EventEmitter<void>();
  @Output() readonly showAllClick = new EventEmitter<void>();

  /** Le tableau de l'écran (`<ng-template #body>`) et le daf-data-table qu'il contient. */
  readonly body  = contentChild<TemplateRef<WipHistoryCardContext>>('body');
  readonly table = contentChild(DataTableComponent, { descendants: true });

  private readonly allRows = signal<TableRow[]>([]);
  private readonly cols    = signal<TableColumn[]>([]);
  private readonly config  = signal<SearchToolbarFilterConfig>({});
  private readonly sort    = signal<TableSort | null>(null);
  readonly pageIndex = signal(0);
  readonly pageSize  = signal(10);

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.allRows().length / this.pageSize())));
  /** Page affichée, ramenée dans les bornes quand une recherche réduit le nombre de lignes. */
  readonly page = computed(() => Math.min(this.pageIndex(), this.totalPages() - 1));

  private readonly sortedRows = computed(() => sortTableRows(this.allRows(), this.cols(), this.sort()));
  private readonly pageRows = computed(() => {
    const start = this.page() * this.pageSize();
    return this.sortedRows().slice(start, start + this.pageSize());
  });

  private readonly onSortFn = (event: Parameters<typeof toTableSort>[0]): void => {
    this.sort.set(toTableSort(event));
    this.pageIndex.set(0);
  };

  readonly bodyContext = computed<WipHistoryCardContext>(() => ({
    $implicit: this.pageRows(),
    ctx: { onSort: this.onSortFn, sortConfig: delegatedSort(untracked(this.sort)) },
  }));

  /** Bouton Filtres en icône seule (libellé vide), habillage discret comme l'export. */
  protected readonly iconOnlyFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    ...this.config(),
    triggerLabel: '',
    triggerVariant: 'ghost',
  }));

  onSearch(value: string): void {
    this.pageIndex.set(0);
    this.searchChange.emit(value);
  }

  onFilter(result: FilterResult): void {
    this.pageIndex.set(0);
    this.filterApply.emit(result);
  }

  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.pageIndex.set(0);
  }
}
