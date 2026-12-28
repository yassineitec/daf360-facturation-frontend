import { ChangeDetectionStrategy, Component, computed, inject, input, output, untracked, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, BadgeCell, DafCellDirective, DataTableComponent, SortDirection,
  TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { EmployeeCostDto } from './employee-cost.model';
import { tableTools } from '../../../shared/table-tools';
import {
  STATUS_BADGE_VARIANT, displayName, formatInDisplayCurrency, formatPeriod, initials, statusKey,
} from './employee-cost-display';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';

/**
 * List view of the Coûts collaborateurs screen, on the house table style (same as
 * ../tabs/cost-lines-table-section.component.ts): no wrapper, no outer card, column
 * headers shown (`showHeader: true`), row actions (historique, modifier, supprimer) in
 * the lib's ⋮ menu (`daf-action-menu`). Un clic sur la ligne ouvre l'Historique, comme
 * un clic sur la carte (vue cartes) : le même geste fait la même chose dans les deux vues,
 * la modification passe par le menu.
 *
 * Sorting: the parent sorts the FULL filtered set before slicing into this page (see
 * `EmployeeCostComponent.sortedRows`), so `(sortChange)` is forwarded up to drive that
 * real sort, and `manualSort` keeps the table from re-sorting the page it was handed on
 * its formatted strings. The reset button clears that sort too.
 *
 * Outils de tableau de la lib activés, comme sur `/finance/affaires` (`tableTools`).
 *
 * Stateless: rows in, `(history)` / `(edit)` / `(remove)` / `(sortChange)` out.
 */
@Component({
  selector: 'app-employee-cost-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, ActionMenuComponent],
  host: { class: 'block' },
  template: `
    <daf-data-table
      [columns]="columns()"
      [rows]="rows()"
      [config]="config()"
      (rowClick)="history.emit($event['_raw'])"
      (sortChange)="sortChange.emit($event)"
      (resetClick)="sortChange.emit({ key: '', dir: null })">
      <!-- Actions de ligne (historique, modifier, supprimer) dans le menu « ⋮ » de la lib,
           comme les tarifs d'un OST. Le clic ne remonte pas à la ligne (qui ouvre la modification). -->
      <ng-template dafCell="_menu" let-row>
        <div class="flex justify-end" (click)="$event.stopPropagation()">
          <daf-action-menu [items]="menuItems()"
            [config]="{ label: rowActionsLabel(), side: 'left' }"
            (itemClick)="onMenu($event, row)" />
        </div>
      </ng-template>
    </daf-data-table>
  `,
})
export class EmployeeCostTableSectionComponent {
  private readonly translate = inject(TranslateService);
  private readonly ratesSvc = inject(CurrencyRateService);
  private readonly displaySvc = inject(CurrencyDisplayService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);

  costs        = input.required<EmployeeCostDto[]>();
  loading      = input(false);
  emptyMessage = input('');
  pageSize     = input(25);
  /** Le tri courant de la page — ressème la flèche quand le tableau est (re)créé. */
  sort         = input<{ key: string; dir: 'asc' | 'desc' } | null>(null);

  readonly edit       = output<EmployeeCostDto>();
  readonly remove     = output<EmployeeCostDto>();
  readonly history    = output<EmployeeCostDto>();
  readonly sortChange = output<{ key: string; dir: SortDirection }>();

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'employee', label: t('COST.EMPLOYEE_COST.COL_EMPLOYEE'), type: 'avatar', sortable: true },
      { key: 'basic',    label: t('COST.EMPLOYEE_COST.COL_BASIC'),    type: 'text', sortable: true },
      { key: 'internal', label: t('COST.EMPLOYEE_COST.COL_INTERNAL'), type: 'text', sortable: true },
      { key: 'external', label: t('COST.EMPLOYEE_COST.COL_EXTERNAL'), type: 'text', sortable: true },
      { key: 'period',   label: t('COST.EMPLOYEE_COST.COL_PERIOD'),   type: 'text', sortable: true },
      { key: 'status',   label: t('COST.EMPLOYEE_COST.COL_STATUS'),   type: 'badge', sortable: true },
      { key: '_menu',    label: '', type: 'custom', align: 'right', width: '4rem' },
    ];
    // `sortable` here only drives the header arrow — the real, full-set sort lives one
    // level up (see the class doc comment above).
  });

  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    // Devise d'affichage du sélecteur, comme les autres pages Finance.
    const target = this.displaySvc.selectedCurrency();
    const money = (value: number, from: string) => formatInDisplayCurrency(this.ratesSvc, value, from, target);

    return this.costs().map(row => {
      const name = displayName(row);
      return {
        id: row.id,
        employee: {
          name,
          initials: initials(name),
          // Only shown once it's not simply repeating the name above it.
          subtitle: row.fullName?.trim() ? row.employeeEmail : undefined,
        },
        basic:    money(row.basicCost, row.currency),
        internal: money(row.internalSellingCost, row.currency),
        external: money(row.externalSellingCost, row.currency),
        period:   formatPeriod(row.dateDebut, row.dateFin),
        status: {
          label:   row.sourceStatus ? t(statusKey(row.sourceStatus)) : '—',
          options: {
            variant: row.sourceStatus ? STATUS_BADGE_VARIANT[row.sourceStatus] : 'neutral',
            dot: true, size: 'sm',
          },
        } satisfies BadgeCell,

        _raw: row,
      };
    });
  });

  protected readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    // Graine lue une seule fois par le tableau — la suivre reconstruirait la config à chaque clic.
    const sort = untracked(this.sort);
    return {
      showHeader:   true,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: Math.min(this.pageSize(), 20),
      emptyMessage: this.emptyMessage(),
      ...tableTools(this.translate),
      // Rows arrive already sorted by the parent; the header still emits sortChange.
      manualSort:   true,
      ...(sort ? { defaultSort: sort } : {}),
    };
  });

  /** Entrées du menu « ⋮ » — les mêmes pour chaque ligne. */
  protected readonly menuItems = computed<ActionMenuItem[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { id: 'history', icon: 'history', label: t('COST.EMPLOYEE_COST.HISTORY') },
      { id: 'edit',    icon: 'stylus',  label: t('COST.EMPLOYEE_COST.EDIT') },
      { id: 'delete',  icon: 'delete',  label: t('COST.EMPLOYEE_COST.DELETE'), variant: 'danger' },
    ];
  });

  protected readonly rowActionsLabel = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('COST.EMPLOYEE_COST.ROW_ACTIONS');
  });

  protected onMenu(item: ActionMenuItem, row: TableRow): void {
    const raw = row['_raw'] as EmployeeCostDto;
    if (item.id === 'history') this.history.emit(raw);
    if (item.id === 'edit')    this.edit.emit(raw);
    if (item.id === 'delete')  this.remove.emit(raw);
  }
}
