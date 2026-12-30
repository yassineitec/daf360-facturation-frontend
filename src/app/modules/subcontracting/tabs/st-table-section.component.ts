import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  AvatarCell, BadgeCell, DafCellDirective, DataTableComponent,
  SortDirection, TableAction, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { SousTraitantDto } from '../subcontracting.model';
import { initials } from '../subcontracting-display';
import { TableSort, delegatedSort, sortTableRows, tableTools, toTableSort } from '../../../shared/table-tools';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';

/**
 * List view of the Sous-traitants tab on the house table style (UI-PLAYBOOK §6b): no
 * wrapper and no outer card, `showHeader: false`, `emptyMessage`, row actions in a
 * trailing ⋮ menu (`fact-row-actions`).
 *
 * Stateless: list in, `(open)` out — comme le tableau clients : une seule action « Voir la
 * fiche » ; Modifier et Désactiver sont sur la fiche.
 */
@Component({
  selector: 'app-st-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, RowActionsMenuComponent],
  host: { class: 'block' },
  template: `
    <daf-data-table
      [columns]="columns()"
      [rows]="rows()"
      [config]="config()"
      (sortChange)="onSortChange($event.key, $event.dir)"
      (resetClick)="onSortChange('', null)"
      (rowClick)="open.emit($any($event)['_raw'])">

      <ng-template dafCell="_actions" let-row>
        <fact-row-actions [actions]="rowActions()" [row]="row" />
      </ng-template>

    </daf-data-table>
  `,
})
export class StTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);

  /** TOUTE la liste filtrée (pas la page) : le tri porte sur elle, puis la page est découpée. */
  list         = input.required<SousTraitantDto[]>();
  /** Page affichée (0-based) et taille — la pagination reste à la page parente. */
  page         = input(0);
  pageSize     = input(20);
  loading      = input(false);
  emptyMessage = input('');

  /** Clic sur la ligne : fiche sous-traitant (subcontracting/:id). */
  readonly open = output<SousTraitantDto>();
  /** Tri changé : la page parente revient à la première page. */
  readonly sortChanged = output<TableSort | null>();

  /** Tri d'en-tête, appliqué à toute la liste avant la découpe (la lib ne trie plus : `manualSort`). */
  readonly sort = signal<TableSort | null>(null);

  onSortChange(key: string, dir: SortDirection): void {
    this.sort.set(toTableSort({ key, dir }));
    this.sortChanged.emit(this.sort());
  }

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      // Tri local : la liste des sous-traitants arrive entière, sans pagination.
      { key: 'name',    label: t('SUBCONTRACTING.ST.TABLE.NAME'),    type: 'avatar', sortable: true },
      { key: 'type',    label: t('SUBCONTRACTING.ST.TYPE.FILTER'),   type: 'badge',  sortable: true },
      { key: 'email',   label: t('SUBCONTRACTING.ST.TABLE.EMAIL'),   type: 'text',   sortable: true },
      { key: 'phone',   label: t('SUBCONTRACTING.ST.TABLE.PHONE'),   type: 'text',   sortable: true },
      { key: 'city',   label: t('SUBCONTRACTING.ST.CITY'),       type: 'text',   sortable: true },
      { key: 'taxId',   label: t('SUBCONTRACTING.ST.TABLE.TAX_ID'),  type: 'text',   sortable: true },
      { key: 'status',  label: t('SUBCONTRACTING.ST.TABLE.STATUS'),  type: 'badge',  sortable: true },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
  });

  /** Lignes de la page : toute la liste triée, PUIS découpée — sinon le tri ne réordonnait
   *  que les lignes de la page affichée. */
  protected readonly rows = computed<TableRow[]>(() => {
    const sorted = sortTableRows(this.allRows(), this.columns(), this.sort());
    const size = this.pageSize();
    const last = Math.max(0, Math.ceil(sorted.length / size) - 1);
    const p = Math.min(this.page(), last);
    return sorted.slice(p * size, (p + 1) * size);
  });

  private readonly allRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);

    return this.list().map(st => ({
      id: st.id,
      // Identity column carries the name and its country as the secondary line,
      // rather than splitting them across two columns (§6b rule 6).
      name: {
        name:     st.name,
        initials: initials(st.name),
        subtitle: st.country ?? undefined,
      } satisfies AvatarCell,
      // Type (V165) : 3rd ou Interco, en pastille.
      type: {
        label:   t('SUBCONTRACTING.ST.TYPE.' + (st.stType === 'INTER_COMPANY' ? 'INTER_COMPANY' : 'THIRD_PARTY')),
        options: { variant: st.stType === 'INTER_COMPANY' ? 'secondary' : 'neutral', size: 'sm' },
      } satisfies BadgeCell,
      email: st.contactEmail ?? '—',
      phone: st.contactPhone ?? '—',
      city:  st.city  ?? '—',
      taxId: st.taxId ?? '—',
      status: {
        label:   t(st.isActive ? 'SUBCONTRACTING.ST.ACTIVE' : 'SUBCONTRACTING.ST.INACTIVE'),
        options: { variant: st.isActive ? 'success' : 'neutral', dot: true, size: 'sm' },
      } satisfies BadgeCell,
      _raw: st,
    }));
  });

  protected readonly config = computed<TableConfig>(() => (this.translate.currentLang(), {
    showHeader:   false,
    // Ligne cliquable : ouvre la fiche sous-traitant.
    hoverable:    true,
    loading:      this.loading(),
    skeletonRows: 6,
    emptyMessage: this.emptyMessage(),
    ...tableTools(this.translate),
    ...delegatedSort(untracked(this.sort)),
  }));

  /** Entrées du menu ⋮ de chaque ligne (ex-`config.actions`) : « Voir la fiche ». */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [{
      id:      'view',
      tooltip: this.translate.instant('SUBCONTRACTING.ST.SEE_FILE'),
      onClick: (row: TableRow) => this.open.emit(row['_raw'] as SousTraitantDto),
    }];
  });
}
