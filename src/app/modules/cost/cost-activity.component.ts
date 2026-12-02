import {
  ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal,
} from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { environment } from '../../../environments/environment';
import { ExportService } from '../../core/export.service';
import {
  HistoryEntry, HistoryExportRow, HistoryTableComponent,
} from '../../shared/history/history-table.component';

const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  CREATION:       'primary',
  MODIFICATIONS:  'warning',
  APPROBATIONS:   'success',
  REGLEMENTS:     'teal',
  PIECES_JOINTES: 'secondary',
  IMPORTS:        'info',
};
const CATEGORY_ORDER = ['CREATION', 'MODIFICATIONS', 'APPROBATIONS', 'REGLEMENTS', 'PIECES_JOINTES', 'IMPORTS'];

/**
 * Fil « Activité » des factures de coût, en panneau latéral :
 *  · d'UNE facture (`invoiceId`, fiche /finance/cost/:id) — la référence, partout la même,
 *    est retirée ;
 *  · des factures d'un fournisseur (`supplierId`, /finance/cost/supplier/:id) ou de celles
 *    sans fournisseur (`noSupplier`) — chaque événement garde sa facture, cliquable.
 * Création, modifications, soumission et décisions, règlements, pièces jointes — qui, quand.
 * Filtré par le serveur (`GET /cost-invoices/activity?supplierId=…|costInvoiceId=…`).
 */
@Component({
  selector: 'app-cost-activity',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed"
      [i18n]="'COST.ACTIVITY_LOG'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" [exportFileName]="exportFileName()"
      (openLink)="openLink.emit($event)" />
  `,
})
export class CostActivityComponent implements OnInit {
  readonly invoiceId  = input<number | null>(null);
  readonly supplierId = input<number | null>(null);
  readonly noSupplier = input(false);
  /** Entité de la facture ; absente = périmètre du rôle. */
  readonly paysId     = input<number | null>(null);
  /** Référence de la facture ou nom du fournisseur, pour le nom du fichier exporté. */
  readonly reference  = input<string | null>(null);
  /** Facture cliquée dans le fil (vue fournisseur) : la page ouvre sa fiche. */
  readonly openLink   = output<HistoryEntry>();

  private readonly http      = inject(HttpClient);
  private readonly exportSvc = inject(ExportService);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  readonly exporter = (rows: HistoryExportRow[]) =>
    this.exportSvc.costActivity(rows, this.paysId() != null ? String(this.paysId()) : null);
  readonly exportFileName = computed(() =>
    `Activite_${(this.reference() ?? this.invoiceId() ?? this.supplierId() ?? 'couts')}`.replace(/[\\/:*?"<>|\s]+/g, '_') + '.xlsx');

  ngOnInit(): void {
    const id = this.invoiceId();
    let params = new HttpParams();
    if (this.paysId() != null) params = params.set('paysId', String(this.paysId()));
    if (id != null)                params = params.set('costInvoiceId', String(id));
    if (this.supplierId() != null) params = params.set('supplierId', String(this.supplierId()));
    if (this.noSupplier())         params = params.set('noSupplier', 'true');
    this.loading.set(true);
    this.error.set(false);
    this.http.get<HistoryEntry[]>(`${environment.factApiUrl}/api/fact/cost-invoices/activity`, { params })
      .subscribe({
        next:  list => {
          this.entries.set(id == null ? list : list
            .filter(e => e.linkType === 'COST_INVOICE' && e.linkId === id)
            .map(e => ({ ...e, reference: null, linkType: null, linkId: null })));
          this.loading.set(false);
        },
        error: () => { this.loading.set(false); this.error.set(true); },
      });
  }
}
