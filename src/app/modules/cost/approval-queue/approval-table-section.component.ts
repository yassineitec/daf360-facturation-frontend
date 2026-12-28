import { ChangeDetectionStrategy, Component, computed, inject, input, output, viewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuItem, BadgeCell, DafCellDirective, DataTableComponent, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { ApprovalItem, KIND_BADGE_VARIANT, kindKey } from './approval-item';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { URGENCY_BADGE_VARIANT, urgencyKey } from '../cost-display';
import { ApprovalDecision } from './approval-cards-section.component';
import { tableTools } from '../../../shared/table-tools';

/** Rang de tri d'une priorité : de la moins à la plus pressante. */
const URGENCY_RANK: Record<string, number> = { low: 0, normal: 1, urgent: 2 };

/**
 * List view of `/finance/cost/approval` on the house table style (UI-PLAYBOOK §6b),
 * over the same unified `ApprovalItem` the card view renders.
 *
 * Outils de tableau de la lib activés, comme sur `/finance/affaires` (`tableTools`). Le tri
 * est local : chaque file arrive entière en un appel, la lib trie donc bien tout le
 * résultat, sur les valeurs brutes (`sortAccessor`) plutôt que sur les libellés formatés.
 * Les montants se comparent tels quels, sans conversion entre devises.
 *
 * Stateless: items in, `(decide)` out.
 */
@Component({
  selector: 'app-approval-table-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DafCellDirective, RowActionsMenuComponent],
  host: { class: 'block' },
  template: `
    <daf-data-table
      [columns]="columns()"
      [rows]="rows()"
      [config]="config()">

      <!-- Les indicateurs de la carte, tels quels (libellé : valeur) : chaque type de
           demande a les siens, une colonne par indicateur laisserait le tableau à trous. -->
      <ng-template dafCell="details" let-row>
        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px] leading-5">
          @for (m of row['_item'].metrics; track m.label) {
            <dt class="text-on-surface-variant whitespace-nowrap">{{ m.label }}</dt>
            <dd class="font-semibold text-on-surface truncate">{{ m.value }}</dd>
          }
        </dl>
      </ng-template>

      <!-- Actions de la ligne dans un menu ⋮ : les entrées dépendent du type de demande
           et du droit d'approuver (_menu, construit dans rows()). -->
      <ng-template dafCell="_actions" let-row>
        <fact-row-actions [items]="row['_menu']" (itemClick)="emit(row, $any($event.id))" />
      </ng-template>

    </daf-data-table>
  `,
})
export class ApprovalTableSectionComponent {
  private readonly translate = inject(TranslateService);

  /** Le tableau rendu — la page le passe à `daf-search-toolbar` (`[table]`) pour placer
   *  réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus de la carte. */
  readonly table = viewChild(DataTableComponent);

  items          = input.required<ApprovalItem[]>();
  loading        = input(false);
  emptyMessage   = input('');
  canApproveCost = input(false);

  readonly decide = output<{ item: ApprovalItem; decision: ApprovalDecision }>();

  protected readonly tips = computed(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      view:       t('COST.APPROVAL_QUEUE.VIEW_DETAILS'),
      approve:    t('COST.APPROVAL_QUEUE.APPROVE_REQUEST'),
      complement: t('COST.APPROVAL_QUEUE.COMPLEMENT'),
      reject:     t('COST.APPROVAL_QUEUE.REJECT'),
      candidate:  t('COST.APPROVAL_QUEUE.VIEW_CANDIDATE'),
      simulation: t('COST.APPROVAL_QUEUE.VIEW_SIMULATION'),
    };
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const item = (row: TableRow) => row['_item'] as ApprovalItem;
    return [
      { key: 'kind',      label: t('COST.APPROVAL_QUEUE.KIND'),         type: 'badge', sortable: true },
      { key: 'title',     label: t('COST.LINES.COL_DESCRIPTION'),       type: 'text',  sortable: true,
        sortAccessor: row => item(row).title.toLowerCase() },
      { key: 'reference', label: t('COST.APPROVAL_QUEUE.REFERENCE'),    type: 'text',  sortable: true },
      { key: 'date',      label: t('COST.APPROVAL_QUEUE.DATE'),         type: 'text',  sortable: true,
        sortAccessor: row => item(row).sortDate },
      { key: 'amount',    label: t('COST.APPROVAL_QUEUE.AMOUNT_TOTAL'), type: 'text',  sortable: true,
        sortAccessor: row => item(row).sortAmount },
      { key: 'priority',  label: t('COST.APPROVAL_QUEUE.PRIORITY'),     type: 'badge', sortable: true,
        sortAccessor: row => URGENCY_RANK[item(row).urgency] },
      // Les indicateurs de la carte (item.metrics), propres à chaque type de demande.
      { key: 'details',   label: t('COST.APPROVAL_QUEUE.DETAILS'),      type: 'custom', width: '22rem' },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
  });

  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);

    const tips = this.tips();
    return this.items().map(item => ({
      id:        item.key,
      title:     item.title,
      reference: item.reference,
      date:      item.dateLabel,
      amount:    item.amountLabel,
      kind: {
        label:   t(kindKey(item.kind)),
        options: { variant: KIND_BADGE_VARIANT[item.kind], size: 'sm' },
      } satisfies BadgeCell,
      priority: {
        label:   item.kind === 'cost' ? t(urgencyKey(item.level))
               : item.kind === 'advance' ? t(`FACTURATION.ADVANCES.STATUS.${item.advance!.status}`)
               : item.kind === 'salary' ? t('COST.APPROVAL_QUEUE.SALARY_PENDING')
               : t('COST.APPROVAL_QUEUE.KIND_HIRING'), // même libellé que la puce de la carte
        options: { variant: URGENCY_BADGE_VARIANT[item.urgency], dot: true, size: 'sm' },
      } satisfies BadgeCell,

      _kind:   item.kind,
      _menu:   this.menuFor(item, tips),
      _item:   item,
    }));
  });

  /** Entrées du menu ⋮, dans l'ordre des anciennes icônes de la ligne. L'id de chaque
   *  entrée est la décision émise (`emit`). */
  private menuFor(item: ApprovalItem, tips: ReturnType<ApprovalTableSectionComponent['tips']>): ActionMenuItem[] {
    const menu: ActionMenuItem[] = [];
    // Même lien que « Voir la simulation » au pied de la carte.
    if (item.kind === 'hiring') menu.push({ id: 'simulation', icon: 'calculate',  label: tips.simulation });
    if (item.kind === 'cost')   menu.push({ id: 'view',       icon: 'visibility', label: tips.view });
    if (item.kind === 'advance' || item.kind === 'salary') {
      menu.push({ id: 'approve', icon: 'check_circle', label: tips.approve });
      menu.push({ id: 'reject',  icon: 'block',        label: tips.reject, variant: 'danger' });
    } else if (item.kind === 'hiring' || this.canApproveCost()) {
      menu.push({ id: 'approve', icon: 'check_circle', label: tips.approve });
      if (item.kind === 'cost') menu.push({ id: 'return',    icon: 'undo',        label: tips.complement });
      else                      menu.push({ id: 'candidate', icon: 'open_in_new', label: tips.candidate });
      menu.push({ id: 'reject',  icon: 'block',        label: tips.reject, variant: 'danger' });
    }
    return menu;
  }

  protected readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      // No rowClick: every action is a decision, so a row click would be ambiguous.
      hoverable:    false,
      loading:      this.loading(),
      skeletonRows: 6,
      emptyMessage: this.emptyMessage(),
      ...tableTools(this.translate),
    };
  });

  protected emit(row: TableRow, decision: ApprovalDecision): void {
    this.decide.emit({ item: row['_item'] as ApprovalItem, decision });
  }
}
