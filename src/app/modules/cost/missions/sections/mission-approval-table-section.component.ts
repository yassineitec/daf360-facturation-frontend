import { ChangeDetectionStrategy, Component, computed, inject, input, output, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuItem, BadgeCell, DafCellDirective, DataTableComponent, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';

import { RowActionsMenuComponent, rowMenuColumn } from '../../../../shared/row-actions-menu.component';
import { initials } from '../../cost-display';
import {
  MISSION_SCOPE_VARIANT, MissionApprovalItem, missionScopeKey,
} from '../mission-approval-item';
import { MissionDecisionKind } from './mission-approval-cards-section.component';
import { tableTools } from '../../../../shared/table-tools';

/**
 * List view of `/finance/cost/missions` on the house table style (§6b), over the same
 * `MissionApprovalItem` the card view renders.
 *
 * No `rowClick`: every action is a decision, so a row click would be ambiguous — the same
 * call the cost-approval table next door makes.
 */
@Component({
  selector: 'app-mission-approval-table-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, RowActionsMenuComponent],
  host: { class: 'block' },
  template: `
    <daf-data-table [columns]="columns()" [rows]="rows()" [config]="config()">

      <!-- Menu ⋮ : Détail, Approuver, Rejeter — l'id de l'entrée est la décision émise. -->
      <ng-template dafCell="_actions" let-row>
        <fact-row-actions [items]="menu()" (itemClick)="emit(row, $any($event.id))" />
      </ng-template>

    </daf-data-table>
  `,
})
export class MissionApprovalTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);

  readonly items        = input.required<MissionApprovalItem[]>();
  readonly loading      = input(false);
  readonly emptyMessage = input('');
  readonly skeletonRows = input(6);

  readonly decide = output<{ item: MissionApprovalItem; decision: MissionDecisionKind }>();

  /** Entrées du menu ⋮, les mêmes pour chaque ligne (et que les icônes de la carte). */
  protected readonly menu = computed<ActionMenuItem[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { id: 'detail',  icon: 'visibility',   label: t('FACTURATION.MISSIONS.DETAIL') },
      { id: 'approve', icon: 'check_circle', label: t('FACTURATION.MISSIONS.APPROVE') },
      { id: 'reject',  icon: 'block',        label: t('FACTURATION.MISSIONS.REJECT'), variant: 'danger' },
    ];
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    // Tri local : la file des ordres de mission arrive entière, sans pagination. Période,
    // le montant se trie sur leur valeur, pas sur le libellé affiché.
    const item = (row: TableRow) => row['_item'] as MissionApprovalItem;
    return [
      { key: 'employee',    label: t('FACTURATION.MISSIONS.COL_EMPLOYEE'), type: 'avatar', sortable: true },
      { key: 'pays',        label: t('FACTURATION.MISSIONS.COL_PAYS'), sortable: true },
      { key: 'destination', label: t('FACTURATION.MISSIONS.COL_DESTINATION'), sortable: true },
      { key: 'scope',       label: t('FACTURATION.MISSIONS.SCOPE'), type: 'badge', sortable: true },
      { key: 'period',      label: t('FACTURATION.MISSIONS.COL_PERIOD'), sortable: true,
        sortAccessor: row => item(row).mission.startDate },
      { key: 'amount',      label: t('FACTURATION.MISSIONS.COL_TOTAL'), align: 'right', sortable: true,
        sortAccessor: row => item(row).amount },
      { key: 'currency',    label: t('FACTURATION.MISSIONS.COL_CURRENCY'), sortable: true },
      { key: 'submittedBy', label: t('FACTURATION.MISSIONS.COL_SUBMITTED_BY'), sortable: true },
      { key: 'status',      label: t('FACTURATION.MISSIONS.COL_STATUS'), type: 'badge' },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
  });

  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);

    return this.items().map(item => ({
      id: item.id,
      // §6b rule 6: one identity column carrying the secondary line.
      employee: {
        name: item.employee,
        initials: initials(item.employee),
        subtitle: item.title,
      },
      pays: item.paysName,
      destination: item.destination,
      scope: {
        label: t(missionScopeKey(item.scope)),
        options: { variant: MISSION_SCOPE_VARIANT[item.scope], size: 'sm' },
      } satisfies BadgeCell,
      period: item.periodLabel,
      // Le montant seul ; la devise a sa propre colonne.
      amount: item.amountLabel.replace(' ' + item.currency, ''),
      currency: item.currency || '—',
      submittedBy: item.submittedBy,
      status: {
        label: t('FACTURATION.MISSIONS.STATUS_PENDING_FINANCE'),
        options: { variant: 'warning', dot: true, size: 'sm' },
      } satisfies BadgeCell,
      _item: item,
    }));
  });

  protected readonly config = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable: false,
    loading: this.loading(),
    skeletonRows: Math.min(this.skeletonRows(), 20),
    emptyMessage: this.emptyMessage(),
    ...tableTools(this.translate),
  }));

  protected emit(row: TableRow, decision: MissionDecisionKind): void {
    this.decide.emit({ item: row['_item'] as MissionApprovalItem, decision });
  }
}
