import {
  ChangeDetectionStrategy, Component, OnInit, inject, output, signal,
} from '@angular/core';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { ReconciliationService } from '../reconciliation.service';
import { ExportService } from '../../../core/export.service';
import {
  HistoryEntry, HistoryExportRow, HistoryTableComponent,
} from '../../../shared/history/history-table.component';

const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  IMPORTS:        'info',
  SAISIES:        'secondary',
  RAPPROCHEMENTS: 'success',
  ACOMPTES:       'teal',
  REJETS:         'danger',
};
const CATEGORY_ORDER = ['IMPORTS', 'SAISIES', 'RAPPROCHEMENTS', 'ACOMPTES', 'REJETS'];

/**
 * Fil « Activité » du rapprochement bancaire (panneau latéral), pour les entités cochées
 * dans la barre : relevés importés, saisies manuelles, rapprochements (complets ou
 * partiels), rejets de proposition et acomptes — qui, quand, quelle facture.
 */
@Component({
  selector: 'app-reconciliation-history',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed"
      [i18n]="'PAYMENTS.RECON.ACTIVITY_LOG'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" exportFileName="Activite_rapprochement.xlsx"
      (openLink)="openLink.emit($event)" />
  `,
})
export class ReconciliationHistoryComponent implements OnInit {
  /** Facture cliquée dans le fil : la page ouvre sa fiche. */
  readonly openLink = output<HistoryEntry>();

  private readonly svc       = inject(ReconciliationService);
  private readonly exportSvc = inject(ExportService);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  readonly exporter = (rows: HistoryExportRow[]) =>
    this.exportSvc.reconciliationHistory(rows, this.svc.listPays());

  ngOnInit(): void {
    this.loading.set(true);
    this.error.set(false);
    this.svc.getHistory().subscribe({
      next:  list => { this.entries.set(list); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }
}
