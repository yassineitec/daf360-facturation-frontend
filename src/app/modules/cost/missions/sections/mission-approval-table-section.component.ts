import { ChangeDetectionStrategy, Component, computed, inject, input, output, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, DafCellDirective, DataTableComponent, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';

import { TableActionComponent } from '../../../../shared/table-action.component';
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
  imports: [DataTableComponent, DafCellDirective, TableActionComponent],
  host: { class: 'block' },
  template: `
    <daf-data-table [columns]="columns()" [rows]="rows()" [config]="config()">

      <ng-template dafCell="_actions" let-row>
        <div class="flex items-center justify-end gap-2">
          <fact-table-action icon="visibility" [tooltip]="tips().detail"
                             (action)="emit(row, 'detail')" />
          <fact-table-action icon="check_circle" [tooltip]="tips().approve"
                             (action)="emit(row, 'approve')" />
          <fact-table-action icon="block" variant="danger" [tooltip]="tips().reject"
                             (action)="emit(row, 'reject')" />
        </div>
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

  protected readonly tips = computed(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      detail:  t('FACTURATION.MISSIONS.DETAIL'),
      approve: t('FACTURATION.MISSIONS.APPROVE'),
      reject:  t('FACTURATION.MISSIONS.REJECT'),
    };
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    // Tri local : la file des ordres de mission arrive entière, sans pagination. Période,
    // montant et urgence se trient sur leur valeur, pas sur le libellé affiché.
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
      // Largeur réelle, pas '1%' : en table-layout fixe (colonnes redimensionnables) 1 % ne
      // fait que quelques pixels et les boutons débordaient sur la colonne voisine.
      { key: '_actions',    label: '', align: 'right', width: '9.5rem' }, // 3 boutons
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
