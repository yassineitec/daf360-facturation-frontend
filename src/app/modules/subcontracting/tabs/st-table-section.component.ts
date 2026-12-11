import { ChangeDetectionStrategy, Component, computed, inject, input, output, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  AvatarCell, BadgeCell, DafCellDirective, DataTableComponent,
  TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { SousTraitantDto } from '../subcontracting.model';
import { TableActionComponent } from '../../../shared/table-action.component';
import { initials } from '../subcontracting-display';
import { tableTools } from '../../../shared/table-tools';

/**
 * List view of the Sous-traitants tab on the house table style (UI-PLAYBOOK §6b): no
 * wrapper and no outer card, `showHeader: false`, `emptyMessage`, icon-only row actions.
 *
 * Stateless: list in, `(edit)` / `(deactivate)` out.
 */
@Component({
  selector: 'app-st-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, TableActionComponent],
  host: { class: 'block' },
  template: `
    <daf-data-table
      [columns]="columns()"
      [rows]="rows()"
      [config]="config()">

      <!-- Conditional per row (deactivate only on an active one) and permission-gated,
           so it cannot be config.actions: TableAction has no row predicate (§6b rule 4). -->
      <ng-template dafCell="_actions" let-row>
        <div class="flex items-center justify-end gap-2">
          @if (canManage()) {
            <fact-table-action id="edit" [tooltip]="tips().edit" (action)="edit.emit(row['_raw'])" />
            @if (row['_raw'].isActive) {
              <fact-table-action id="delete" variant="danger" [tooltip]="tips().deactivate"
                                 (action)="deactivate.emit(row['_raw'])" />
            }
          }
        </div>
      </ng-template>

    </daf-data-table>
  `,
})
export class StTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);

  list         = input.required<SousTraitantDto[]>();
  loading      = input(false);
  emptyMessage = input('');
  canManage    = input(false);

  readonly edit       = output<SousTraitantDto>();
  readonly deactivate = output<SousTraitantDto>();

  protected readonly tips = computed(() => {
    this.translate.currentLang();
    return {
      edit:       this.translate.instant('SUBCONTRACTING.ST.EDIT'),
      deactivate: this.translate.instant('SUBCONTRACTING.ST.DEACTIVATE'),
    };
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      // Tri local : la liste des sous-traitants arrive entière, sans pagination.
      { key: 'name',    label: t('SUBCONTRACTING.ST.TABLE.NAME'),    type: 'avatar', sortable: true },
      { key: 'email',   label: t('SUBCONTRACTING.ST.TABLE.EMAIL'),   type: 'text',   sortable: true },
      { key: 'phone',   label: t('SUBCONTRACTING.ST.TABLE.PHONE'),   type: 'text',   sortable: true },
      { key: 'city',   label: t('SUBCONTRACTING.ST.CITY'),       type: 'text',   sortable: true },
      { key: 'taxId',   label: t('SUBCONTRACTING.ST.TABLE.TAX_ID'),  type: 'text',   sortable: true },
      { key: 'status',  label: t('SUBCONTRACTING.ST.TABLE.STATUS'),  type: 'badge',  sortable: true },
      // Largeur réelle, pas '1%' : en table-layout fixe (colonnes redimensionnables) 1 % ne
      // fait que quelques pixels et les boutons débordaient sur la colonne voisine.
      { key: '_actions', label: '', align: 'right', width: '7rem' }, // jusqu'à 2 boutons
    ];
  });

  protected readonly rows = computed<TableRow[]>(() => {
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

  protected readonly config = computed<TableConfig>(() => ({
    showHeader:   false,
    // Not hoverable and no rowClick: a subcontractor has no detail page to open.
    hoverable:    false,
    loading:      this.loading(),
    skeletonRows: 6,
    emptyMessage: this.emptyMessage(),
    ...tableTools(this.translate),
  }));
}
