import { ChangeDetectionStrategy, Component, computed, inject, input, output, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuItem, AvatarCell, BadgeCell, DafCellDirective, DataTableComponent, ProgressBarComponent,
  TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { OSTDto } from '../subcontracting.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { tableTools } from '../../../shared/table-tools';
import {
  OST_BADGE_VARIANT, budgetPct, budgetVariant, initials, isOver, ostStatutKey,
  ostBudgetText, ostRealizedText,
} from '../subcontracting-display';

/**
 * List view of the Ordres ST tab on the house table style (UI-PLAYBOOK §6b): no
 * wrapper and no outer card, `showHeader: false`, `emptyMessage`, and the row
 * actions grouped in a trailing ⋮ menu (`fact-row-actions`).
 *
 * Stateless: orders in, one output per action out.
 */
@Component({
  selector: 'app-ost-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, ProgressBarComponent, RowActionsMenuComponent],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  template: `
    <daf-data-table
      [columns]="columns()"
      [rows]="rows()"
      [config]="config()"
      (rowClick)="onRowClick($event)">

      <!-- Consumption is a bar, not a number: the old table drew its own div pair with
           a hand-computed width and three raw hex fills. -->
      <ng-template dafCell="consumption" let-row>
        <div class="flex min-w-[140px] flex-col gap-1">
          <daf-progress-bar
            [value]="row['_pct']"
            [options]="{ variant: row['_barVariant'], size: 'xs', showLabel: false, showPercent: false }" />
          <span class="text-[11px] font-bold"
                [class]="row['_over'] ? 'text-danger' : 'text-on-surface-variant'">
            {{ row['_pctLabel'] }}
          </span>
        </div>
      </ng-template>

      <!-- Actions de la ligne dans un menu ⋮ : l'export CSV est grisé pendant son
           téléchargement (_menu, construit dans rows()). -->
      <ng-template dafCell="_actions" let-row>
        <fact-row-actions [items]="row['_menu']" (itemClick)="onRowMenu(row, $event)" />
      </ng-template>

    </daf-data-table>
  `,
})
export class OstTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);
  private readonly currency  = inject(DisplayCurrencyPipe);

  ordres       = input.required<OSTDto[]>();
  loading      = input(false);
  emptyMessage = input('');
  exportingId  = input<number | null>(null);

  readonly costs        = output<OSTDto>();
  readonly exportCsv    = output<OSTDto>();

  protected readonly tips = computed(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      edit:   t('SUBCONTRACTING.OST.EDIT'),
      status: t('SUBCONTRACTING.OST.STATUS_BTN'),
      csv:    t('SUBCONTRACTING.OST.CSV'),
      costs:  t('SUBCONTRACTING.OST.COSTS'),
    };
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      // Tri local (les ordres arrivent entiers, sans pagination), sur les valeurs brutes.
      { key: 'reference',   label: t('SUBCONTRACTING.OST.TABLE.REF'),        type: 'text',   sortable: true },
      { key: 'subcontractor', label: t('SUBCONTRACTING.OST.TABLE.ST'),       type: 'avatar', sortable: true },
      { key: 'budget',      label: t('SUBCONTRACTING.OST.BUDGET'),           type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as OSTDto).montantBudget },
      { key: 'realized',    label: t('SUBCONTRACTING.OST.REALIZED'),         type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as OSTDto).montantRealise },
      { key: 'consumption', label: t('SUBCONTRACTING.OST.CARD.CONSUMED'),    type: 'custom', sortable: true,
        sortAccessor: row => row['_pct'] as number },
      // Seuil d'alerte (ou « Dépassement » une fois franchi), comme sur les cartes.
      { key: 'threshold',   label: t('SUBCONTRACTING.OST.CARD.THRESHOLD'),   type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as OSTDto).alerteDepassementPct },
      { key: 'statut',     label: t('SUBCONTRACTING.OST.TABLE.STATUS'),     type: 'badge',  sortable: true },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
  });

  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const tips = this.tips();
    const exportingId = this.exportingId();

    return this.ordres().map(o => {
      const pct = budgetPct(o);
      // Entrées du menu ⋮, dans l'ordre des anciennes icônes.
      const menu: ActionMenuItem[] = [
        { id: 'csv',   icon: 'download', label: tips.csv, disabled: exportingId === o.id },
        { id: 'costs', icon: 'payments', label: tips.costs },
      ];
      return {
        id:        o.id,
        reference: o.referenceOst,
        subcontractor: {
          name:     o.sousTraitantName,
          initials: initials(o.sousTraitantName),
          subtitle: o.perimetre || undefined,
        } satisfies AvatarCell,
        budget:   ostBudgetText(this.currency, o),
        realized: ostRealizedText(this.currency, o),
        threshold: isOver(o)
          ? `${o.alerteDepassementPct} % · ${t('SUBCONTRACTING.OST.OVERRUN_PLAIN')}`
          : `${o.alerteDepassementPct} %`,
        statut: {
          label:   t(ostStatutKey(o.statut)),
          options: { variant: OST_BADGE_VARIANT[o.statut] ?? 'neutral', dot: true, size: 'sm' },
        } satisfies BadgeCell,

        // Rendered by the projected consumption cell above.
        _pct:        pct,
        _pctLabel:   `${Math.round(pct)} %`,
        _barVariant: budgetVariant(o),
        _over:       isOver(o),
        _menu:       menu,
        _raw:        o,
      };
    });
  });

  protected readonly config = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    loading:      this.loading(),
    skeletonRows: 6,
    emptyMessage: this.emptyMessage(),
    ...tableTools(this.translate),
  }));

  protected onRowMenu(row: TableRow, item: ActionMenuItem): void {
    const o = row['_raw'] as OSTDto;
    switch (item.id) {
      case 'csv':   this.exportCsv.emit(o); break;
      case 'costs': this.costs.emit(o); break;
    }
  }

  /** A row click opens the costs drawer — the same thing the payments action does. */
  protected onRowClick(row: TableRow): void {
    this.costs.emit(row['_raw'] as OSTDto);
  }
}
