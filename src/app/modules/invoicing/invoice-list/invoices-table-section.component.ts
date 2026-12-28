import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, untracked, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuItem, AvatarCell, BadgeCell, DafCellDirective, DataTableComponent,
  TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { INVOICE_STATUT_CONFIG, InvoiceListItem } from '../invoice.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { InvoiceTypeLabels } from '../../../core/invoice-type-labels.service';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import {
  STATUT_BADGE_VARIANT, canApprove, canEmit, canMarkSent, canRecordPayment,
  formatDate, initials, isOverdue, overdueDays,
} from '../invoice-display';
import { TableSort, delegatedSort, tableTools, toTableSort } from '../../../shared/table-tools';

/**
 * List view of `/finance/invoicing` on the house table style (UI-PLAYBOOK §6b): no
 * wrapper and no outer card, `showHeader: false`, `emptyMessage`, and the row
 * actions grouped in a trailing ⋮ menu (`fact-row-actions`).
 *
 * Stateless: invoices in, one output per action out. The page owns the requests and
 * the modals.
 */
@Component({
  selector: 'app-invoices-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, RowActionsMenuComponent],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  // Pastille « 3rd / Interco » : même dessin que sur la liste des affaires.
  styles: [`
    .client-type {
      display: inline-flex;
      flex-shrink: 0;
      align-items: center;
      gap: 0.25rem;
      padding: 0.25rem 0.625rem;
      border-radius: 9999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.02em;
      background: var(--color-surface-container);
      color: var(--color-on-surface-variant);
    }
    .client-type .material-symbols-outlined { font-size: 14px; }
    .client-type--group {
      background: color-mix(in srgb, var(--color-tertiary) 15%, transparent);
      color: var(--color-tertiary);
    }
  `],
  template: `
    <daf-data-table
      [columns]="columns()"
      [rows]="rows()"
      [config]="config()"
      (rowClick)="onRowClick($event)"
      (sortChange)="sortChange.emit(toTableSort($event))"
      (resetClick)="sortChange.emit(null)">

      <!-- Échéance carries the overdue signal: the old table put a separate "+N jours"
           tag next to the status badge, which a badge column cannot hold. -->
      <ng-template dafCell="date" let-row>
        <div class="flex flex-col leading-snug">
          <span [class]="row['_overdue'] ? 'text-danger font-bold' : ''">{{ row['_dateLabel'] }}</span>
          @if (row['_overdue']) {
            <span class="text-[11px] font-bold text-danger">{{ row['_overdueLabel'] }}</span>
          }
        </div>
      </ng-template>

      <!-- Type du client : pastille 3rd / Interco (rien si inconnu). -->
      <ng-template dafCell="clientType" let-row>
        @if (row['_clientTypeLabel']) {
          <span class="client-type" [class.client-type--group]="row['_clientGroup']">
            <span class="material-symbols-outlined">{{ row['_clientGroup'] ? 'hub' : 'handshake' }}</span>
            {{ row['_clientTypeLabel'] }}
          </span>
        }
      </ng-template>

      <!-- Actions de la ligne dans un menu ⋮ : les entrées dépendent du statut de la
           facture (_menu, construit dans rows()). -->
      <ng-template dafCell="_actions" let-row>
        <fact-row-actions [items]="row['_menu']" (itemClick)="onRowMenu(row, $event)" />
      </ng-template>

    </daf-data-table>
  `,
})
export class InvoicesTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly typeLabels = inject(InvoiceTypeLabels);

  constructor() {
    // Libellés de type par pays, comme la vue cartes (invoices-cards-section).
    effect(() => this.typeLabels.ensure(this.invoices().map(i => i.paysId)));
  }

  invoices     = input.required<InvoiceListItem[]>();
  loading      = input(false);
  emptyMessage = input('');
  /** Current page size — the skeleton draws that many rows, capped at 20 (§6b rule 7). */
  pageSize     = input(20);
  /** Le tri courant de la page — ressème la flèche quand le tableau est (re)créé. */
  sort         = input<TableSort | null>(null);

  readonly open          = output<number>();
  /** Nouveau tri d'en-tête (clé de colonne), ou `null` quand il est retiré. */
  readonly sortChange    = output<TableSort | null>();

  protected readonly toTableSort = toTableSort;
  readonly approve       = output<InvoiceListItem>();
  readonly emitInvoice   = output<InvoiceListItem>();
  readonly markSent      = output<InvoiceListItem>();
  readonly recordPayment = output<InvoiceListItem>();

  protected readonly tips = computed(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      view:     t('INVOICING.LIST.ACTIONS.VIEW'),
      approve:  t('INVOICING.LIST.ACTIONS.APPROVE'),
      emit:     t('INVOICING.LIST.ACTIONS.EMIT'),
      markSent: t('INVOICING.LIST.ACTIONS.MARK_SENT'),
      payment:  t('INVOICING.LIST.ACTIONS.PAYMENT'),
    };
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'reference', label: t('INVOICING.LIST.TABLE.REF'),    type: 'text',   sortable: true },
      { key: 'client',    label: t('INVOICING.LIST.TABLE.CLIENT'), type: 'avatar', sortable: true },
      // Type du client (3rd / Interco) — filtrable, pas de tri serveur.
      { key: 'clientType', label: t('CLIENTS.FORM.CLIENT_TYPE_LABEL'), type: 'custom' },
      { key: 'amount',    label: t('INVOICING.LIST.TABLE.AMOUNT'), type: 'text',   sortable: true },
      // Montant HT et type : affichés sur les cartes. Pas de tri serveur pour ces deux
      // clés (InvoiceService.LIST_SORT_COLUMNS), d'où l'absence de sortable.
      { key: 'amountHt',  label: t('INVOICING.LIST.CARD.HT'),      type: 'text' },
      { key: 'type',      label: t('INVOICING.LIST.CARD.TYPE'),    type: 'text' },
      { key: 'statut',    label: t('INVOICING.LIST.TABLE.STATUS'), type: 'badge',  sortable: true },
      { key: 'date',      label: t('INVOICING.LIST.TABLE.DATE'),   type: 'custom', sortable: true },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
    // Toutes triables, par le serveur (`manualSort`) : la liste est paginée côté serveur,
    // la clé de colonne part en `?sort=` et `InvoiceService.LIST_SORT_COLUMNS` la traduit.
  });

  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);

    const tips = this.tips();
    return this.invoices().map(inv => {
      const overdue = isOverdue(inv);
      // Entrées du menu ⋮, dans l'ordre des anciennes icônes ; « Voir » toujours présent.
      const menu: ActionMenuItem[] = [];
      if (canApprove(inv))       menu.push({ id: 'approve',  icon: 'fact_check',      label: tips.approve });
      if (canEmit(inv))          menu.push({ id: 'emit',     icon: 'send',            label: tips.emit });
      if (canMarkSent(inv))      menu.push({ id: 'markSent', icon: 'mark_email_read', label: tips.markSent });
      if (canRecordPayment(inv)) menu.push({ id: 'payment',  icon: 'payments',        label: tips.payment });
      menu.push({ id: 'view', icon: 'visibility', label: tips.view });
      return {
        id:        inv.id,
        reference: inv.invoiceNumber || t('INVOICING.LIST.TABLE.DRAFT'),
        client: {
          name:     inv.clientNom || '—',
          initials: initials(inv.clientNom),
          subtitle: inv.affaireRef ?? undefined,
        } satisfies AvatarCell,
        amount: this.currency.transform(inv.montantTtc, inv.devise, inv.dateEmission ?? inv.createdAt),
        amountHt: this.currency.transform(inv.montantHt, inv.devise, inv.dateEmission ?? inv.createdAt),
        type:     this.typeLabels.label(inv.invoiceType, inv.paysId),
        _clientGroup:     inv.clientType === 'INTER_COMPANY',
        _clientTypeLabel: inv.clientType ? t('CLIENTS.FORM.CLIENT_TYPE_' + inv.clientType) : null,
        statut: {
          // Label key from INVOICE_STATUT_CONFIG, not an interpolated one: an unmapped
          // status then renders its raw code instead of a bare translation key.
          label:   t(INVOICE_STATUT_CONFIG[inv.statut]?.label ?? inv.statut),
          options: { variant: STATUT_BADGE_VARIANT[inv.statut] ?? 'neutral', dot: true, size: 'sm' },
        } satisfies BadgeCell,

        // Rendered by the projected cells below.
        _dateLabel: inv.dateEcheance
          ? `${t('INVOICING.LIST.TABLE.ECH_PREFIX')} ${formatDate(inv.dateEcheance)}`
          : formatDate(inv.dateEmission),
        _overdue:      overdue,
        _overdueLabel: overdue
          ? this.translate.instant('INVOICING.LIST.TABLE.OVERDUE_DAYS', { days: overdueDays(inv) })
          : '',
        _menu:        menu,
        _raw:         inv,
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

  protected onRowMenu(row: TableRow, item: ActionMenuItem): void {
    const inv = row['_raw'] as InvoiceListItem;
    switch (item.id) {
      case 'approve':  this.approve.emit(inv); break;
      case 'emit':     this.emitInvoice.emit(inv); break;
      case 'markSent': this.markSent.emit(inv); break;
      case 'payment':  this.recordPayment.emit(inv); break;
      case 'view':     this.open.emit(inv.id); break;
    }
  }

  protected onRowClick(row: TableRow): void {
    this.open.emit(row['id'] as number);
  }
}
