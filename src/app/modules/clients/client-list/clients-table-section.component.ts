import { ChangeDetectionStrategy, Component, computed, inject, input, output, untracked, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, AvatarCell, BadgeCell, DafCellDirective, DataTableComponent,
  TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { ROW_MENU_COL_WIDTH } from '../../../shared/row-actions-menu.component';
import { ClientListItemDto } from '../client.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import {
  CLIENT_STATE_BADGE, CLIENT_STATE_LABEL, clientLocation, clientState, initials,
} from '../client-display';
import { TableSort, delegatedSort, tableTools, toTableSort } from '../../../shared/table-tools';

/**
 * Vue tableau de `/finance/clients`, sur le style maison (UI-PLAYBOOK §6b) et calquée
 * sur `app-affaires-table-section` : pas d'enveloppe ni de carte extérieure (la lib
 * dessine déjà bordure, rayon et défilement horizontal), `showHeader: false` pour que la
 * page garde un seul `h1`, `emptyMessage` plutôt qu'un état vide maison, et les actions
 * de ligne dans un menu ⋮ (`daf-action-menu`) en dernière colonne, comme les affaires.
 *
 * Sans état : des clients entrent, `(open)` sort. La page garde la charge des données,
 * des filtres et de la pagination (§8b).
 */
@Component({
  selector: 'app-clients-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, ActionMenuComponent],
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

      <!-- Actions de la ligne dans un menu ⋮ (Voir le dossier, Modifier).
           Le bouton du menu arrête la propagation : l'ouvrir n'ouvre pas le client. -->
      <ng-template dafCell="actions" let-row>
        <div class="flex justify-end">
          <daf-action-menu [items]="rowMenu()"
            [config]="{ label: menuLabel() }"
            (itemClick)="onRowMenu(row, $event)" />
        </div>
      </ng-template>

    </daf-data-table>
  `,
})
export class ClientsTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);
  private readonly currency  = inject(DisplayCurrencyPipe);

  clients      = input.required<ClientListItemDto[]>();
  loading      = input(false);
  emptyMessage = input('');
  /** Taille de page courante — le squelette dessine autant de lignes, plafonné à 20. */
  pageSize     = input(20);
  /** Le tri courant de la page — ressème la flèche quand le tableau est (re)créé. */
  sort         = input<TableSort | null>(null);

  /** L'utilisateur peut-il modifier un client (`FACT_MANAGE_INVOICING`, comme la fiche) ? Décidé par la page. */
  canEdit      = input(false);

  readonly open = output<number>();
  /** « Modifier » choisi dans le menu ⋮ — la page ouvre l'assistant `clients/:id/edit`. */
  readonly edit = output<number>();
  /** Nouveau tri d'en-tête (clé de colonne), ou `null` quand il est retiré. */
  readonly sortChange = output<TableSort | null>();

  protected readonly toTableSort = toTableSort;

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'code',     label: t('CLIENTS.LIST.TABLE.CODE'),     type: 'text',   sortable: true },
      { key: 'client',   label: t('CLIENTS.LIST.TABLE.NAME'),     type: 'avatar', sortable: true },
      // Pastille 3rd / Interco des cartes. Pas de clé de tri serveur pour le type.
      { key: 'type',     label: t('CLIENTS.FORM.CLIENT_TYPE_LABEL'), type: 'badge' },
      { key: 'pays',     label: t('CLIENTS.LIST.CARD.COUNTRY'),   type: 'text',   sortable: true },
      { key: 'adresse',  label: t('CLIENTS.LIST.TABLE.ADDRESS'),  type: 'text',   sortable: true },
      { key: 'secteur',  label: t('CLIENTS.LIST.TABLE.SECTOR'),   type: 'text',   sortable: true },
      { key: 'projets',  label: t('CLIENTS.LIST.CARD.ACTIVE_PROJECTS'), type: 'text', align: 'right', sortable: true },
      { key: 'ca',       label: t('CLIENTS.LIST.CARD.TOTAL_CA'),  type: 'text', align: 'right', sortable: true },
      { key: 'delai',    label: t('CLIENTS.LIST.CARD.PAYMENT_TERMS'), type: 'text', align: 'right', sortable: true },
      { key: 'etat',     label: t('CLIENTS.LIST.TABLE.STATE'),    type: 'badge',  sortable: true },
      { key: 'actions',  label: '', type: 'custom', width: ROW_MENU_COL_WIDTH },
    ];
    // Toutes triables, par le serveur (`manualSort`) : la liste est paginée côté serveur,
    // la clé de colonne part en `?sort=` et `ClientService.SORT_COLUMNS` la traduit.
  });

  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    return this.clients().map(c => {
      const state = clientState(c);
      return {
        id:      c.id,
        code:    c.clientCode,
        client:  {
          name:     c.clientName,
          initials: initials(c.clientName),
          subtitle: c.defaultCurrency ?? undefined,
        } satisfies AvatarCell,
        // Même règle que la carte : tout ce qui n'est pas INTER_COMPANY est « 3rd ».
        type: {
          label:   this.translate.instant(c.clientType === 'INTER_COMPANY'
            ? 'CLIENTS.FORM.CLIENT_TYPE_INTER_COMPANY'
            : 'CLIENTS.FORM.CLIENT_TYPE_THIRD_PARTY'),
          options: { variant: c.clientType === 'INTER_COMPANY' ? 'secondary' : 'neutral', size: 'sm' },
        } satisfies BadgeCell,
        pays:    c.countryLabel ?? '—',
        adresse: clientLocation(c),
        secteur: c.sector ?? '—',
        projets: String(c.activeAffaireCount),
        ca:      this.currency.transform(c.totalCaEur, c.caCurrency ?? 'EUR', undefined, c.fxApproximate),
        delai:   c.paymentTermsDays != null ? `${c.paymentTermsDays} j` : '—',
        etat: {
          label:   this.translate.instant(CLIENT_STATE_LABEL[state]),
          options: { variant: CLIENT_STATE_BADGE[state], dot: true, size: 'sm' },
        } satisfies BadgeCell,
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

  protected readonly menuLabel = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('AFFAIRES.WIP.ACTIONS');
  });

  /** Entrées du menu ⋮ — les mêmes pour chaque ligne, « Modifier » selon la permission. */
  protected readonly rowMenu = computed<ActionMenuItem[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const items: ActionMenuItem[] = [
      { id: 'view', icon: 'visibility', label: t('CLIENTS.LIST.CARD.SEE_FILE') },
    ];
    if (this.canEdit()) items.push({ id: 'edit', icon: 'edit', label: t('CLIENTS.DETAIL.EDIT') });
    return items;
  });

  protected onRowMenu(row: TableRow, item: ActionMenuItem): void {
    const id = row['id'] as number;
    if (item.id === 'view') this.open.emit(id);
    else if (item.id === 'edit') this.edit.emit(id);
  }

  protected onRowClick(row: TableRow): void {
    this.open.emit(row['id'] as number);
  }
}
