import { ChangeDetectionStrategy, Component, computed, inject, input, output, untracked, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  AvatarCell, BadgeCell, DafCellDirective, DataTableComponent,
  TableAction, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { AgingRow } from '../payment.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { formatDate, initials, partiallyPaid, reminderLabel, retardVariant } from '../payments-display';
import { TableSort, delegatedSort, tableTools, toTableSort } from '../../../shared/table-tools';
import { agingReceivableBadge } from './aging-distribution.logic';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';

/**
 * List view of `/finance/payments` on the house table style (UI-PLAYBOOK §6b): no
 * wrapper and no outer card, `showHeader: false`, `emptyMessage`, and the row actions
 * in a trailing ⋮ menu (`rowMenuColumn()` + `<fact-row-actions>`).
 *
 * Stateless: rows in, `(open)` out.
 */
@Component({
  selector: 'app-aging-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, RowActionsMenuComponent],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  template: `
    <daf-data-table
      [columns]="columns()"
      [rows]="rows()"
      [config]="config()"
      (rowClick)="onRowClick($event)"
      (sortChange)="sortChange.emit(toTableSort($event))"
      (resetClick)="sortChange.emit(null)">

      <!-- Le reste dû en tête, le montant facturé en dessous et seulement s'il en
           diffère : sur une facture jamais réglée les deux chiffres sont identiques, et
           les afficher tous les deux ferait lire deux fois la même chose. -->
      <ng-template dafCell="amount" let-row>
        <div class="flex flex-col items-start leading-snug">
          <span class="font-bold text-on-surface">{{ row['_outstanding'] }}</span>
          @if (row['_billed']) {
            <span class="text-[11px] text-on-surface-variant">{{ row['_billed'] }}</span>
          }
        </div>
      </ng-template>

      <ng-template dafCell="reminder" let-row>
        <div class="flex flex-col leading-snug">
          <span>{{ row['_reminderLabel'] }}</span>
          @if (row['_reminderDate']) {
            <span class="text-[11px] text-on-surface-variant">{{ row['_reminderDate'] }}</span>
          }
        </div>
      </ng-template>

      <ng-template dafCell="_actions" let-row>
        <fact-row-actions [actions]="rowActions()" [row]="row" />
      </ng-template>

    </daf-data-table>
  `,
})
export class AgingTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);
  private readonly currency  = inject(DisplayCurrencyPipe);

  agingRows    = input.required<AgingRow[]>();
  loading      = input(false);
  emptyMessage = input('');
  /** Current page size — the skeleton draws that many rows, capped at 20 (§6b rule 7). */
  pageSize     = input(20);
  /** Le tri courant de la page — ressème la flèche quand le tableau est (re)créé. */
  sort         = input<TableSort | null>(null);
  /** Nouveau tri d'en-tête (clé de colonne), ou `null` quand il est retiré. */
  readonly sortChange = output<TableSort | null>();

  protected readonly toTableSort = toTableSort;

  /** Emits the invoice id — a row and its view action both mean "open this invoice". */
  readonly open = output<number>();

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'client',     label: t('PAYMENTS.DASHBOARD.TABLE.CLIENT'),          type: 'avatar', sortable: true },
      { key: 'invoice',    label: t('PAYMENTS.DASHBOARD.TABLE.INVOICE'),         type: 'text',   sortable: true },
      { key: 'amount',     label: t('PAYMENTS.DASHBOARD.TABLE.OUTSTANDING'),     type: 'custom', sortable: true },
      { key: 'due',        label: t('PAYMENTS.DASHBOARD.TABLE.DUE'),             type: 'text',   sortable: true },
      { key: 'daysLate',   label: t('PAYMENTS.DASHBOARD.TABLE.DAYS_LATE'),       type: 'badge',  sortable: true },
      { key: 'reminder',   label: t('PAYMENTS.DASHBOARD.TABLE.REMINDER_STATUS'), type: 'custom', sortable: true },
      // Statut de la créance (F.06) : pas de clé de tri côté serveur, colonne non triable.
      { key: 'receivable', label: t('RECOUVREMENT.CASE.RECEIVABLE_STATUS'),       type: 'badge',  sortable: false },
      rowMenuColumn(),
    ];
    // Toutes triables, par le serveur (`manualSort`) : la liste est paginée côté serveur,
    // la clé de colonne part en `?sort=` et `PaymentDashboardService.AGING_SORT_COLUMNS`
    // la traduit (reste dû, dernière relance… par sous-requête).
  });

  protected readonly rows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();

    return this.agingRows().map(row => {
      const reminder = reminderLabel(row, lang);
      const rb = agingReceivableBadge(row.receivableStatus);
      return {
        id: row.invoiceId,
        client: {
          name:     row.clientNom || '—',
          initials: initials(row.clientNom),
          subtitle: row.affaireRef ?? undefined,
        } satisfies AvatarCell,
        invoice: row.invoiceNumber ?? '—',
        due:     formatDate(row.dateEcheance, lang),
        daysLate: {
          // An on-time invoice still gets a badge rather than a bare dash, so the
          // column reads as one thing at a glance.
          label:   row.joursRetard > 0 ? this.translate.instant('PAYMENTS.DASHBOARD.DAYS', { n: row.joursRetard }) : '—',
          options: { variant: row.joursRetard > 0 ? retardVariant(row.joursRetard) : 'neutral', dot: true, size: 'sm' },
        } satisfies BadgeCell,
        receivable: rb
          ? { label: this.translate.instant(rb.labelKey),
              options: { variant: rb.variant, icon: rb.icon, size: 'sm' } } satisfies BadgeCell
          : '—',

        // Rendered by the projected cells above.
        _outstanding: this.currency.transform(row.montantRestant, row.devise, 'stock'),
        _billed: partiallyPaid(row)
          ? this.translate.instant('PAYMENTS.DASHBOARD.TABLE.OF_BILLED',
              { amount: this.currency.transform(row.montantTtc, row.devise, row.dateEmission) })
          : '',
        _reminderLabel: reminder ?? '—',
        _reminderDate:  row.lastReminderSentAt ? formatDate(row.lastReminderSentAt, lang) : '',
        _raw: row,
      };
    });
  });

  protected readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: Math.min(this.pageSize(), 20),
      emptyMessage: this.emptyMessage(),
      ...tableTools(this.translate),
      ...delegatedSort(untracked(this.sort)),
    };
  });

  /** Actions de ligne, dans le menu ⋮ de la colonne `_actions` — le bouton du menu
   *  arrête la propagation, ouvrir le menu ne déclenche pas `rowClick`. */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [{
      id:      'view',
      tooltip: this.translate.instant('PAYMENTS.DASHBOARD.TABLE.VIEW'),
      onClick: (row: TableRow) => this.open.emit(row['id'] as number),
    }];
  });

  protected onRowClick(row: TableRow): void {
    this.open.emit(row['id'] as number);
  }
}
