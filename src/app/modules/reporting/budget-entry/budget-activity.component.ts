import {
  ChangeDetectionStrategy, Component, OnInit, inject, input, signal,
} from '@angular/core';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { BudgetReferenceService } from '../budget-reference.service';
import { ExportService } from '../../../core/export.service';
import {
  HistoryEntry, HistoryExportRow, HistoryTableComponent,
} from '../../../shared/history/history-table.component';

const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  CREATION: 'primary', SAISIE: 'warning', APPROBATIONS: 'success',
};
const CATEGORY_ORDER = ['CREATION', 'SAISIE', 'APPROBATIONS'];

/**
 * Fil « Activité » d'un budget (panneau latéral de la saisie du budget) : création, chaque
 * enregistrement de la grille avec les cellules changées (ligne du catalogue — mois, avant →
 * après) et les approbations CD / Groupe.
 */
@Component({
  selector: 'app-budget-activity',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed"
      [i18n]="'REPORTING.BUDGET.ACTIVITY_LOG'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" [exportFileName]="'Activite_budget_' + year() + '.xlsx'" />
  `,
})
export class BudgetActivityComponent implements OnInit {
  readonly budgetReferenceId = input.required<number>();
  readonly year = input<number | null>(null);

  private readonly svc       = inject(BudgetReferenceService);
  private readonly exportSvc = inject(ExportService);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  readonly exporter = (rows: HistoryExportRow[]) =>
    this.exportSvc.budgetHistory(this.budgetReferenceId(), rows);

  ngOnInit(): void {
    this.loading.set(true);
    this.error.set(false);
    this.svc.getHistory(this.budgetReferenceId()).subscribe({
      next:  list => { this.entries.set(list); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }
}
