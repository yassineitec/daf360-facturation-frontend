import {
  ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal,
} from '@angular/core';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { SupplierService } from '../supplier.service';
import { SupplierDto } from '../supplier.model';
import { ExportService } from '../../../core/export.service';
import {
  HistoryEntry, HistoryExportRow, HistoryTableComponent,
} from '../../../shared/history/history-table.component';

const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  FOURNISSEUR: 'primary',
  STATUT:      'warning',
};
const CATEGORY_ORDER = ['FOURNISSEUR', 'STATUT'];

/**
 * Fil « Activité » d'une fiche fournisseur (panneau latéral) : création, modifications
 * avant / après — l'IBAN compris, c'est la trace qui manquait — et désactivation.
 * `GET /suppliers/{id}/historique`, rechargé à chaque ouverture du panneau.
 */
@Component({
  selector: 'app-supplier-history',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed"
      [i18n]="'SUPPLIERS.HISTORY'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" [exportFileName]="exportFileName()" />
  `,
})
export class SupplierHistoryComponent implements OnInit {
  supplier = input.required<SupplierDto>();

  private readonly svc       = inject(SupplierService);
  private readonly exportSvc = inject(ExportService);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  readonly exporter = (rows: HistoryExportRow[]) => this.exportSvc.supplierHistory(this.supplier().id, rows);
  readonly exportFileName = computed(() => `Activite_${this.supplier().code ?? this.supplier().id}.xlsx`);

  ngOnInit(): void {
    this.loading.set(true);
    this.error.set(false);
    this.svc.getSupplierHistory(this.supplier().id).subscribe({
      next:  list => { this.entries.set(list); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }
}
