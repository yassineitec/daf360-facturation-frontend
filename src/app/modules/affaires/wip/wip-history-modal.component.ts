import { Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
  DataTableComponent, FilterField, FilterResult, PaginationComponent, SearchToolbarComponent,
  SearchToolbarFilterConfig,
} from '@khalilrebhiitec/daf360';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';

/**
 * Popup « Afficher tout » d'un historique WIP — la même pour tous les modes (affaire Régie,
 * Livrables, TS Forfait, TS Régie). Disposition :
 *
 *   en-tête de la daf modal (icône + titre, agrandir, ✕)
 *   ligne d'outils, alignée à droite : recherche compacte · Filtres (icône) · export Excel
 *     (icône) · outils du tableau (réinitialiser, colonnes)
 *   le tableau (projeté par l'écran, avec ses propres cellules), qui prend toute la place
 *   pied : « Affichage de 1 à 3 sur 3 éléments » à gauche, pages à droite
 *
 * Uniquement des composants de la lib (daf-search-toolbar, daf-data-table, daf-pagination),
 * sans la modifier : la recherche et les boutons sont sous l'en-tête de la modale, la lib
 * n'ayant pas d'emplacement dans cet en-tête. L'écran garde son état (recherche, filtres,
 * page, tri) et reçoit les événements.
 *
 * Usage :
 *   <app-wip-history-modal [title]="…" [table]="tbl" [search]="…" (searchChange)="…" … >
 *     <daf-data-table #tbl … />
 *     <p footer class="text-danger">…</p>   (facultatif, sous la pagination)
 *   </app-wip-history-modal>
 */
@Component({
  selector: 'app-wip-history-modal',
  standalone: true,
  imports: [TranslatePipe, DafModalComponent, SearchToolbarComponent, PaginationComponent, ExcelExportButtonComponent],
  template: `
    <app-daf-modal [title]="title" icon="history" [visible]="true" (closed)="closed.emit()">
      <div class="daf-modal-fill wip-history-modal">
        <!-- Outils en haut à droite : recherche compacte, puis boutons en icône seule. -->
        <div class="wip-history-tools flex flex-wrap items-center justify-end gap-2">
          <daf-search-toolbar class="wip-history-search" [card]="false"
            [placeholder]="searchPlaceholder || ('COMMON.TABLE.SEARCH_PLACEHOLDER' | translate)"
            [value]="search" [debounce]="200"
            (valueChange)="searchChange.emit($event)"
            [filterFields]="filterFields"
            [filterConfig]="iconOnlyFilterConfig()"
            (filterApply)="filterApply.emit($event)"
            (filterReset)="filterReset.emit()"
            [table]="table">
            @if (showExport) {
              <app-excel-export-button [title]="'AFFAIRES.WIP.EXPORT_EXCEL' | translate"
                [disabled]="exportDisabled" [loading]="exportLoading"
                (pressed)="export.emit()" />
            }
          </daf-search-toolbar>
        </div>

        <!-- Le tableau de l'écran (avec ses cellules dafCell), étiré sur la hauteur. -->
        <ng-content />

        @if (paginated) {
          <daf-pagination
            [currentPage]="currentPage"
            [totalPages]="totalPages"
            [totalElements]="totalElements"
            [pageSize]="pageSize"
            [perPageLabel]="'AFFAIRES.WIP.HISTORY_PER_PAGE' | translate"
            [summaryLabel]="'AFFAIRES.WIP.HISTORY_SUMMARY' | translate"
            [firstPageLabel]="'AFFAIRES.WIP.HISTORY_FIRST_PAGE' | translate"
            [lastPageLabel]="'AFFAIRES.WIP.HISTORY_LAST_PAGE' | translate"
            (pageChange)="pageChange.emit($event)"
            (pageSizeChange)="pageSizeChange.emit($event)" />
        }

        <ng-content select="[footer]" />
      </div>
    </app-daf-modal>
  `,
  // Global : le contenu est rendu dans la daf modal, sous <body>.
  styles: [`
    /* La barre de la lib a son propre padding (p-4 sm:p-5) pensé pour une carte : ici elle
       n'est qu'une ligne d'outils, on le retire. */
    ::ng-deep .wip-history-modal .wip-history-search > div {
      padding: 0;
    }
    /* Recherche compacte, à droite (la lib la fait s'étirer sur toute la largeur). */
    ::ng-deep .wip-history-modal .wip-history-search {
      display: block;
      width: 100%;
      max-width: 40rem;
    }
    ::ng-deep .wip-history-modal .wip-history-search input[type='search'] {
      height: 2.5rem;
    }
    /* Tableau à l'aise : la ligne d'en-tête reste visible au défilement, les lignes
       respirent un peu plus que dans les cartes de l'onglet. */
    ::ng-deep .wip-history-modal daf-data-table td {
      padding-top: 0.75rem;
      padding-bottom: 0.75rem;
    }
  `],
})
export class WipHistoryModalComponent {
  @Input({ required: true }) title!: string;
  @Input() searchPlaceholder = '';
  @Input() search = '';
  @Input() filterFields: FilterField[] = [];
  @Input() set filterConfig(value: SearchToolbarFilterConfig | null | undefined) { this.config.set(value ?? {}); }
  /** Le daf-data-table projeté — pour ses outils (réinitialiser, colonnes) dans la barre. */
  @Input() table: DataTableComponent | null = null;

  @Input() showExport = true;
  @Input() exportDisabled = false;
  @Input() exportLoading = false;

  @Input() paginated = true;
  @Input() currentPage = 0;
  @Input() totalPages = 1;
  @Input() totalElements = 0;
  @Input() pageSize = 20;

  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly searchChange = new EventEmitter<string>();
  @Output() readonly filterApply = new EventEmitter<FilterResult>();
  @Output() readonly filterReset = new EventEmitter<void>();
  @Output() readonly export = new EventEmitter<void>();
  @Output() readonly pageChange = new EventEmitter<number>();
  @Output() readonly pageSizeChange = new EventEmitter<number>();

  private readonly config = signal<SearchToolbarFilterConfig>({});

  /** Bouton Filtres en icône seule (libellé vide), même habillage discret que l'export. */
  protected readonly iconOnlyFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    ...this.config(),
    triggerLabel: '',
    triggerVariant: 'ghost',
  }));
}
