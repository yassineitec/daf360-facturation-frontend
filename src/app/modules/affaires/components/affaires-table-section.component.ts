import { ChangeDetectionStrategy, Component, computed, inject, input, output, untracked, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, AvatarCell, BadgeCell, DafCellDirective, DataTableComponent,
  SortDirection, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { AffaireListItem } from '../affaire.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyContextService } from '../../../core/currency-context.service';
import {
  BILLING_MODE_BADGE_VARIANT, STATUT_BADGE_VARIANT,
  distinctResponsables, initials,
} from '../affaire-display';
import { enumLabel } from '../../../shared/enum-labels';
import { ROW_MENU_COL_WIDTH } from '../../../shared/row-actions-menu.component';

/** L'en-tête de tri tel que la page le garde — `null` = l'ordre du serveur. */
export interface AffaireSort {
  key: string;
  dir: 'asc' | 'desc';
}


/**
 * List view of `/finance/affaires` on the house table style (UI-PLAYBOOK §6b):
 * no wrapper and no outer card (the lib already draws the border, the radius and
 * its own `overflow-x-auto`), `showHeader: false` so the page keeps exactly one
 * `h1`, `emptyMessage` instead of a bespoke empty state, and the row actions grouped
 * in a trailing ⋯ menu (`daf-action-menu`, comme les tableaux de la fiche affaire).
 *
 * Outils de tableau de la lib activés, comme sur les tableaux RH et pointage : en-têtes
 * triables, colonnes et lignes redimensionnables, choix des colonnes, bouton de
 * réinitialisation. **Tri serveur (`manualSort`)** : la liste est paginée côté serveur,
 * un tri local ne réordonnerait que la page affichée — l'en-tête émet `sortChange` et la
 * page recharge la première page triée (`sort` revient en `defaultSort` pour garder la
 * flèche après un aller-retour cartes ↔ liste).
 *
 * Stateless: affaires in, `(open)` / `(rowActivate)` out.
 */
@Component({
  selector: 'app-affaires-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, ActionMenuComponent],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  // Pastille « 3rd / Interco » : même dessin que sur les cartes (affaires-cards-section).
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
      (sortChange)="onSortChange($event.key, $event.dir)"
      (resetClick)="onSortChange('', null)">

      <!-- Client précédé de sa pastille 3rd / Interco, comme au pied des cartes. -->
      <ng-template dafCell="client" let-row>
        <span class="flex items-center gap-2 min-w-0">
          @if (row['_clientTypeLabel']) {
            <span class="client-type" [class.client-type--group]="row['_clientGroup']">
              <span class="material-symbols-outlined">{{ row['_clientGroup'] ? 'hub' : 'handshake' }}</span>
              {{ row['_clientTypeLabel'] }}
            </span>
          }
          <span class="truncate">{{ row['client'] }}</span>
        </span>
      </ng-template>

      <!-- Actions de la ligne dans un menu ⋮(Voir le détail, Supprimer le brouillon).
           Le bouton du menu arrête la propagation : l'ouvrir n'ouvre pas l'affaire. -->
      <ng-template dafCell="actions" let-row>
        <div class="flex justify-end">
          <daf-action-menu [items]="rowMenu(row)"
            [config]="{ label: menuLabel() }"
            (itemClick)="onRowMenu(row, $event)" />
        </div>
      </ng-template>

    </daf-data-table>
  `,
})
export class AffairesTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly currencyContext = inject(CurrencyContextService);

  affaires     = input.required<AffaireListItem[]>();
  loading      = input(false);
  emptyMessage = input('');
  /** Current page size — the skeleton draws that many rows, capped at 20 (§6b rule 7). */
  pageSize     = input(20);
  /**
   * Photos RH des responsables, par `userId`. La page les résout en un seul appel groupé
   * pour toute la page de résultats : la section reste sans état, elle ne fait que lire
   * (UI-PLAYBOOK §8b). Vide par défaut, donc la colonne affiche les initiales.
   */
  avatarUrls   = input<Map<number, string>>(new Map());
  /** Libellés des pays par id — le endpoint de liste ne renvoie que `paysId`. */
  paysLabels   = input<Map<number, string>>(new Map());
  /** Le tri courant de la page — ressème la flèche quand le tableau est (re)créé. */
  sort         = input<AffaireSort | null>(null);
  /** L'utilisateur peut-il supprimer un brouillon (`FACT_MANAGE_AFFAIRE`) ? Décidé par la page. */
  canDelete    = input(false);

  /** A row click opens the affaire; the trailing `view` action means the same thing. */
  readonly open = output<number>();
  /** Suppression d'un brouillon demandée — la page confirme puis appelle l'API. */
  readonly remove = output<AffaireListItem>();
  /** Valeur `sort` à envoyer à l'API (`reference,asc`…), ou `null` quand le tri est retiré. */
  readonly sortChange = output<{ sort: AffaireSort | null; param: string | null }>();

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'reference',   label: t('AFFAIRES.LIST.TABLE.HEADERS.REF'),     type: 'text', sortable: true },
      { key: 'intitule',    label: t('AFFAIRES.LIST.TABLE.HEADERS.TITLE'),   type: 'text', sortable: true },
      // Le mode se range avec la référence et l'intitulé, pas à côté du statut : ce sont
      // les trois éléments qui identifient le contrat, et deux pastilles voisines se
      // liraient comme un seul bloc d'état.
      { key: 'billingMode', label: t('AFFAIRES.LIST.TABLE.HEADERS.BILLING_MODE'), type: 'badge', sortable: true },
      { key: 'client',      label: t('AFFAIRES.LIST.TABLE.HEADERS.CLIENT'),  type: 'custom', sortable: true },
      { key: 'pays',        label: t('AFFAIRES.LIST.TABLE.HEADERS.PAYS'),    type: 'text',   sortable: true },
      { key: 'responsable', label: t('AFFAIRES.LIST.TABLE.HEADERS.MANAGER'), type: 'avatar', sortable: true },
      // Mêmes sept indicateurs, même ordre et mêmes libellés que les cartes
      // (affaires-cards-section) : Budget puis les six tuiles de la fiche. Le RAF RG12 n'y
      // figure pas, comme sur les cartes. Seul le budget a un tri serveur
      // (AffaireService.SORT_COLUMNS) — les six autres sont calculés après la requête.
      { key: 'budget',        label: t('AFFAIRES.LIST.TABLE.CARD.BUDGET_LABEL'),   type: 'text', align: 'right', sortable: true },
      { key: 'backlog',       label: t('AFFAIRES.DETAIL.KPI.BACKLOG'),     type: 'text', align: 'right' },
      { key: 'totalFacture',  label: t('AFFAIRES.DETAIL.KPI.INVOICED'),    type: 'text', align: 'right' },
      { key: 'totalEncaisse', label: t('AFFAIRES.DETAIL.KPI.CA'),          type: 'text', align: 'right' },
      { key: 'wipRestant',    label: t('AFFAIRES.DETAIL.KPI.WIP_RESTANT'), type: 'text', align: 'right' },
      { key: 'totalTs',       label: t('AFFAIRES.WIP.KPI_TS'),             type: 'text', align: 'right' },
      { key: 'revenue',       label: t('AFFAIRES.DETAIL.KPI.REVENUE'),     type: 'text', align: 'right' },
      { key: 'statut',      label: t('AFFAIRES.LIST.TABLE.HEADERS.STATUS'),  type: 'badge', sortable: true },
      { key: 'actions',     label: '', type: 'custom', width: ROW_MENU_COL_WIDTH },
    ];
    // Tri serveur (`manualSort`) : la liste est paginée côté serveur, la lib ne trie donc
    // pas elle-même — elle aurait seulement réordonné les lignes visibles (§10b). La clé
    // de colonne part en `?sort=` et `AffaireService.SORT_COLUMNS` la traduit (client,
    // pays, responsable principal et RAF par sous-requête). Le budget se trie sur le
    // montant brut, sans conversion de devise.
  });

  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    return this.affaires().map(a => {
      const devise = a.devise ?? this.currencyContext.defaultCurrency() ?? 'EUR';
      // Les responsables de l'affaire, dédoublonnés par personne, principal en tête —
      // `affaire_responsables` porte une ligne par activité, pas par personne.
      const people = distinctResponsables(a);
      const lead   = people[0];
      return {
        id:          a.id,
        _statut:     a.statut,
        reference:   a.reference,
        intitule:    a.intitule,
        client:      a.clientName ?? '—',
        pays:        this.paysLabels().get(a.paysId) ?? '—',
        // Une chaîne nue plutôt qu'une pastille vide quand le mode manque : la cellule
        // `badge` retombe sur le rendu texte dès que la valeur n'est pas un `BadgeCell`,
        // et une pastille contenant « — » est un cadre autour de rien. Le cas existe —
        // un brouillon peut être créé avant le choix du mode.
        billingMode: a.billingMode
          ? {
              label:   enumLabel(this.translate, 'BILLING_MODE', a.billingMode),
              options: {
                variant: BILLING_MODE_BADGE_VARIANT[a.billingMode] ?? 'neutral',
                size:    'sm',
                outline: true,
              },
            } satisfies BadgeCell
          : '—',
        responsable: {
          name:     lead?.fullName ?? '—',
          initials: initials(lead?.fullName),
          // La photo RH du responsable. La cellule `avatar` de la lib affiche `avatar`
          // quand il est là et retombe sur `initials` sinon, donc une affaire dont le
          // responsable n'a pas de photo (ou pas de profil RH) reste correcte sans
          // traitement particulier ici.
          avatar:   lead ? this.avatarUrls().get(lead.userId) : undefined,
          // Le sous-titre portait le mode de facturation, une information sans rapport
          // avec la personne affichée juste au-dessus. Il porte maintenant le reste de
          // l'équipe : sans lui, la colonne laissait croire à un responsable unique.
          subtitle: people.length > 1
            ? this.translate.instant('AFFAIRES.LIST.TABLE.MANAGERS_OTHERS', { count: people.length - 1 })
            : undefined,
        } satisfies AvatarCell,
        // Pastille 3rd / Interco devant le client (rien si le type est inconnu).
        _clientGroup:     a.clientType === 'INTER_COMPANY',
        _clientTypeLabel: a.clientType ? this.translate.instant('CLIENTS.FORM.CLIENT_TYPE_' + a.clientType) : null,
        budget:        this.currency.transform(a.budgetPrevisionnel, devise, 'stock'),
        backlog:       this.currency.transform(a.backlog, devise, 'stock'),
        totalFacture:  this.currency.transform(a.totalFacture, devise, 'stock'),
        totalEncaisse: this.currency.transform(a.totalEncaisse, devise, 'stock'),
        wipRestant:    this.currency.transform(a.wipRestant, devise, 'stock'),
        totalTs:       this.currency.transform(a.totalTs, devise, 'stock'),
        revenue:       this.currency.transform(a.revenue, devise, 'stock'),
        statut:    {
          label:   this.translate.instant(`AFFAIRES.LIST.TABLE.STATUS.${a.statut}`),
          options: { variant: STATUT_BADGE_VARIANT[a.statut] ?? 'neutral', dot: true, size: 'sm' },
        } satisfies BadgeCell,
      };
    });
  });

  protected readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    // Graine lue une seule fois par le tableau — la suivre reconstruirait la config à chaque clic.
    const sort = untracked(this.sort);
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: Math.min(this.pageSize(), 20),
      emptyMessage: this.emptyMessage(),
      // Identité stable des lignes : hauteurs et tri s'y rattachent, pas à l'index d'affichage.
      rowId:             (row: TableRow) => row['id'] as number,
      resizableColumns:  true,
      resizableRows:     true,
      columnPicker:      true,
      columnPickerLabel: t('COMMON.TABLE.COLUMN_PICKER'),
      showReset:         true,
      resetLabel:        t('COMMON.TABLE.RESET'),
      sortLabel:         t('COMMON.TABLE.SORT_BY'),
      // Lignes rendues dans l'ordre renvoyé par l'API ; sortChange est tout de même émis.
      manualSort:        true,
      ...(sort ? { defaultSort: sort } : {}),
    };
  });

  protected readonly menuLabel = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('AFFAIRES.WIP.ACTIONS');
  });

  /**
   * Entrées du menu ⋯ d'une ligne : « Voir le détail » toujours, « Supprimer le brouillon »
   * pour un brouillon quand l'utilisateur a FACT_MANAGE_AFFAIRE (le serveur refuse tout
   * autre statut — suppression logique).
   */
  protected rowMenu(row: TableRow): ActionMenuItem[] {
    const t = (key: string) => this.translate.instant(key);
    const items: ActionMenuItem[] = [
      { id: 'view', icon: 'visibility', label: t('AFFAIRES.LIST.TABLE.SEE_DETAIL') },
    ];
    if (this.canDelete() && row['_statut'] === 'DRAFT') {
      items.push({ id: 'delete', icon: 'delete', variant: 'danger', label: t('AFFAIRES.LIST.DELETE.ACTION') });
    }
    return items;
  }

  protected onRowMenu(row: TableRow, item: ActionMenuItem): void {
    if (item.id === 'view') {
      this.open.emit(row['id'] as number);
    } else if (item.id === 'delete') {
      const affaire = this.affaires().find(a => a.id === row['id']);
      if (affaire) this.remove.emit(affaire);
    }
  }

  /** Clic d'en-tête (ou bouton reset) → valeur `sort` pour l'API, ou `null` si retiré. */
  protected onSortChange(key: string, dir: SortDirection): void {
    const sort: AffaireSort | null = key && dir ? { key, dir } : null;
    this.sortChange.emit({ sort, param: sort ? `${sort.key},${sort.dir}` : null });
  }

  protected onRowClick(row: TableRow): void {
    this.open.emit(row['id'] as number);
  }
}
