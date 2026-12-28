import { ChangeDetectionStrategy, Component, computed, inject, input, output, untracked, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuItem, BadgeCell, DafCellDirective, DataTableComponent, SortDirection, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { CostInvoiceDto } from '../cost.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { tableTools } from '../../../shared/table-tools';
import { UserStore } from '../../../core/user.store';
import {
  APPROVAL_BADGE_VARIANT, STATUS_BADGE_VARIANT, approvalLevelKey, formatDate, statusKey,
} from '../cost-display';
import {
  canEditInvoice, canReglementInvoice, canSubmitInvoice, costPeriod, formatEurAt, invoiceCategorySummary,
} from './cost-invoice-display';

/** L'en-tête de tri tel que la page le garde — `null` = l'ordre du serveur. */
export interface CostInvoiceSort {
  key: string;
  dir: 'asc' | 'desc';
}
/** @deprecated nom d'avant V93 — gardé pour les appelants existants. */
export type CostLineSort = CostInvoiceSort;

/**
 * Colonne du tableau → champ de l'entité `CostInvoice` pour le tri serveur (`?sort=`, lu
 * par le `Pageable` de `GET /cost-invoices`).
 *
 * Pas de `supplier` (le nom d'un fournisseur lié n'est pas un champ de `CostInvoice`), ni
 * de `category` / `lines` (portés par les lignes) : ces colonnes ne se trient qu'en tri local.
 */
const SERVER_SORT_FIELD: Record<string, string> = {
  reference:     'reference',
  invoiceNumber: 'supplierInvoiceNumber',
  date:          'invoiceDate',
  net:           'netAmountLocal',
  ttc:           'grossAmountLocal',
  status:        'status',
  approval:      'approvalLevelRequired',
};

/**
 * List view of the cost tab — one row per cost INVOICE (V93), on the house table style
 * (UI-PLAYBOOK §6b): no wrapper and no outer card, `showHeader: false`, `emptyMessage`,
 * row actions grouped in a trailing ⋮ menu (`fact-row-actions`).
 *
 * Deux modes de tri :
 * - `serverSort` (liste paginée côté serveur) : `manualSort`, seules les colonnes de
 *   `SERVER_SORT_FIELD` sont triables, l'en-tête émet `sortChange` et la page recharge la
 *   première page triée ;
 * - sinon (toutes les factures en une fois) : tri local de la lib, sur les valeurs brutes
 *   (`sortAccessor`) plutôt que sur les chaînes formatées.
 *
 * Stateless: invoices in, `(view)` / `(edit)` / `(submitInvoice)` / `(createReglement)` /
 * `(sortChange)` out.
 */
@Component({
  selector: 'app-cost-lines-table-section',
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
      (sortChange)="onSortChange($event.key, $event.dir)"
      (resetClick)="onSortChange('', null)">

      <ng-template dafCell="reference" let-row>
        <span class="font-mono text-[12px] font-semibold text-on-surface">{{ row['_reference'] }}</span>
      </ng-template>

      <ng-template dafCell="supplier" let-row>
        <span class="font-medium text-on-surface">{{ row['_supplier'] }}</span>
      </ng-template>

      <ng-template dafCell="description" let-row>
        <span class="block max-w-70 truncate text-on-surface" [attr.title]="row['_descriptionFull']">
          {{ row['_description'] }}
        </span>
        @if (row['_descriptionMore']) {
          <span class="text-[11px] text-on-surface-variant">+{{ row['_descriptionMore'] }}</span>
        }
      </ng-template>

      <!-- Menu ⋮ de la ligne (_menu, construit dans rows()) : Soumettre, Modifier,
           Règlement selon le statut et le droit de gestion. Rien si aucune entrée. -->
      <ng-template dafCell="_actions" let-row>
        <fact-row-actions [items]="row['_menu']" (itemClick)="onRowMenu(row, $event)" />
      </ng-template>

    </daf-data-table>
  `,
})
export class CostLinesTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly currencyContext = inject(CurrencyContextService);
  // Taux mensuels quand la page les fournit (liste et détail des coûts) : comme le P&L.
  private readonly rates     = inject(CurrencyRateService);
  private readonly userStore = inject(UserStore);

  invoices     = input.required<CostInvoiceDto[]>();
  loading      = input(false);
  emptyMessage = input('');
  pageSize     = input(25);
  /** Tri délégué au serveur — à activer quand `invoices` n'est qu'une page du résultat. */
  serverSort   = input(false);
  /** Le tri courant de la page — ressème la flèche quand le tableau est (re)créé. */
  sort         = input<CostInvoiceSort | null>(null);
  /** Colonne Fournisseur — à masquer sur la fiche d'un fournisseur, où elle est la même partout. */
  showSupplier    = input(true);
  /** Colonne Description : les libellés des lignes de la facture (premier + « +N »). */
  showDescription = input(false);

  /** Row click — the read-only invoice detail page. Editing stays on the pencil action. */
  readonly view            = output<CostInvoiceDto>();
  readonly edit            = output<CostInvoiceDto>();
  readonly submitInvoice   = output<CostInvoiceDto>();
  readonly createReglement = output<CostInvoiceDto>();
  /** Valeur `sort` à envoyer à l'API (`invoiceDate,desc`…), ou `null` quand le tri est retiré. */
  readonly sortChange      = output<{ sort: CostInvoiceSort | null; param: string | null }>();

  protected readonly tips = computed(() => {
    this.translate.currentLang();
    return {
      edit:      this.translate.instant('COST.LINES.EDIT'),
      submit:    this.translate.instant('COST.LINES.SUBMIT'),
      reglement: this.translate.instant('COST.LINES.CREATE_REGLEMENT'),
    };
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    // En tri serveur, seules les colonnes portées par l'entité ; en tri local, toutes.
    const sortable = (key: string) => !this.serverSort() || key in SERVER_SORT_FIELD;
    const raw = (row: TableRow) => row['_raw'] as CostInvoiceDto;
    const supplier: TableColumn[] = this.showSupplier()
      ? [{ key: 'supplier', label: t('COST.LINES.COL_SUPPLIER'), type: 'custom', sortable: sortable('supplier'),
           sortAccessor: row => (raw(row).supplierName ?? '').toLowerCase() }]
      : [];
    const description: TableColumn[] = this.showDescription()
      ? [{ key: 'description', label: t('COST.DETAIL.LINES.COL_DESCRIPTION'), type: 'custom', sortable: sortable('description'),
           sortAccessor: row => (row['_descriptionFull'] as string).toLowerCase() }]
      : [];
    return [
      { key: 'reference',     label: t('COST.LINES.COL_REFERENCE'),      type: 'custom', sortable: sortable('reference'),
        sortAccessor: row => raw(row).reference },
      ...supplier,
      { key: 'invoiceNumber', label: t('COST.LINES.COL_INVOICE_NUMBER'), type: 'text',   sortable: sortable('invoiceNumber') },
      ...description,
      { key: 'date',          label: t('COST.LINES.COL_INVOICE_DATE'),   type: 'text',   sortable: sortable('date'),
        sortAccessor: row => raw(row).invoiceDate },
      { key: 'lines',         label: t('COST.LINES.COL_LINES'),          type: 'text',   sortable: sortable('lines'),
        sortAccessor: row => raw(row).lines?.length ?? 0 },
      { key: 'category',      label: t('COST.LINES.COL_CATEGORY'),       type: 'text',   sortable: sortable('category') },
      { key: 'net',           label: t('COST.LINES.COL_NET_AMOUNT'),     type: 'text',   sortable: sortable('net'),
        sortAccessor: row => raw(row).netAmountLocal },
      { key: 'ttc',           label: t('COST.LINES.COL_TTC'),            type: 'text',   sortable: sortable('ttc'),
        sortAccessor: row => raw(row).grossAmountLocal },
      // Montant en EUR, affiché sur les cartes. Pas dans SERVER_SORT_FIELD : triable en tri local seulement.
      { key: 'eur',           label: t('COST.LINES.COL_EUR'),            type: 'text',   sortable: sortable('eur'),
        sortAccessor: row => raw(row).grossAmountEur },
      { key: 'status',       label: t('COST.LINES.COL_STATUS'),         type: 'badge',  sortable: sortable('status') },
      { key: 'approval',      label: t('COST.LINES.COL_APPROVAL'),       type: 'badge',  sortable: sortable('approval') },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
  });

  protected readonly rows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();
    const t  = (key: string) => this.translate.instant(key);
    const tp = (key: string, params?: Record<string, unknown>) => this.translate.instant(key, params);
    // Submit / edit / règlement all hit FACT_MANAGE_COST endpoints: a view-only user gets none.
    const manage = this.userStore.hasPermission('FACT_MANAGE_COST');
    const tips = this.tips();

    return this.invoices().map(inv => {
      const levelKey = approvalLevelKey(inv.approvalLevelRequired);
      // Distinct line labels, in line order — an invoice often repeats one description.
      const labels = [...new Set((inv.lines ?? []).map(l => l.label?.trim()).filter((s): s is string => !!s))];
      return {
        _description:     labels[0] ?? '—',
        _descriptionMore: labels.length > 1 ? labels.length - 1 : 0,
        _descriptionFull: labels.join(' · '),
        id:            inv.id,
        invoiceNumber: inv.supplierInvoiceNumber ?? '—',
        date:          formatDate(inv.invoiceDate),
        lines:         String(inv.lines?.length ?? 0),
        category:      invoiceCategorySummary(inv, lang, tp),
        net:           this.currency.transform(inv.netAmountLocal, inv.currency ?? this.currencyContext.defaultCurrency() ?? 'EUR', costPeriod(inv)),
        ttc:           this.currency.transform(inv.grossAmountLocal, inv.currency ?? this.currencyContext.defaultCurrency() ?? 'EUR', costPeriod(inv)),
        eur:           formatEurAt(this.rates, inv.grossAmountLocal, inv.currency ?? this.currencyContext.defaultCurrency(), costPeriod(inv)),
        status: {
          label:   t(statusKey(inv.status)),
          options: { variant: STATUS_BADGE_VARIANT[inv.status] ?? 'neutral', dot: true, size: 'sm' },
        } satisfies BadgeCell,
        approval: {
          label:   levelKey ? t(levelKey) : '—',
          options: {
            variant: APPROVAL_BADGE_VARIANT[inv.approvalLevelRequired ?? ''] ?? 'neutral',
            size: 'sm',
          },
        } satisfies BadgeCell,

        // Rendered by the projected cells above.
        _reference:    inv.reference ?? `#${inv.id}`,
        _supplier:     inv.supplierName ?? t('COST.LINES.NO_SUPPLIER_CARD'),
        // Entrées du menu ⋮, dans l'ordre des anciennes icônes.
        _menu: [
          ...(manage && canSubmitInvoice(inv)    ? [{ id: 'submit',    icon: 'send',     label: tips.submit }]    : []),
          ...(manage && canEditInvoice(inv)      ? [{ id: 'edit',      icon: 'stylus',   label: tips.edit }]      : []),
          ...(manage && canReglementInvoice(inv) ? [{ id: 'reglement', icon: 'payments', label: tips.reglement }] : []),
        ] satisfies ActionMenuItem[],
        _raw:          inv,
      };
    });
  });

  protected readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    // Graine lue une seule fois par le tableau — la suivre reconstruirait la config à chaque clic.
    const sort = untracked(this.sort);
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: Math.min(this.pageSize(), 20),
      emptyMessage: this.emptyMessage(),
      ...tableTools(this.translate),
      // Lignes rendues dans l'ordre renvoyé par l'API ; sortChange est tout de même émis.
      manualSort:   this.serverSort(),
      ...(sort ? { defaultSort: sort } : {}),
    };
  });

  /** Clic d'en-tête (ou bouton reset) → valeur `sort` pour l'API, ou `null` si retiré. */
  protected onSortChange(key: string, dir: SortDirection): void {
    if (!this.serverSort()) return;
    const field = SERVER_SORT_FIELD[key];
    const sort: CostInvoiceSort | null = field && dir ? { key, dir } : null;
    this.sortChange.emit({ sort, param: sort ? `${field},${sort.dir}` : null });
  }

  protected onRowMenu(row: TableRow, item: ActionMenuItem): void {
    const inv = row['_raw'] as CostInvoiceDto;
    switch (item.id) {
      case 'submit':    this.submitInvoice.emit(inv); break;
      case 'edit':      this.edit.emit(inv); break;
      case 'reglement': this.createReglement.emit(inv); break;
    }
  }

  protected onRowClick(row: TableRow): void {
    this.view.emit(row['_raw'] as CostInvoiceDto);
  }
}
