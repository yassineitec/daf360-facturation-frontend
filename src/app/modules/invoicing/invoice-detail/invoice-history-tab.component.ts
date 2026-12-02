import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { InvoiceService } from '../invoice.service';
import { InvoiceDetail } from '../invoice.model';
import { ExportService } from '../../../core/export.service';
import {
  HistoryEntry, HistoryExportRow, HistoryTableComponent,
} from '../../../shared/history/history-table.component';

const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  CYCLE:         'primary',
  MODIFICATIONS: 'info',
  PAIEMENTS:     'success',
  LITIGES:       'warning',
  AVOIRS:        'secondary',
  RELANCES:      'teal',
};

const CATEGORY_ORDER = ['CYCLE', 'MODIFICATIONS', 'PAIEMENTS', 'LITIGES', 'AVOIRS', 'RELANCES'];

/**
 * Onglet « Historique » de la fiche facture : cycle de vie (création, soumission,
 * approbation ou rejet, émission, envoi), modifications avant / après, paiements, litiges,
 * avoirs, relances. Même tableau que l'affaire et le client (`app-history-table`).
 *
 * Rechargé à chaque nouvel état de la facture : après une action de la fiche (paiement,
 * émission, avoir…), la ligne correspondante apparaît sans quitter l'onglet.
 */
@Component({
  selector: 'app-invoice-history-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed"
      [i18n]="'INVOICING.HISTORY'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" [exportFileName]="exportFileName()"
      (openLink)="openLink.emit($event)" />
  `,
})
export class InvoiceHistoryTabComponent {
  invoice = input.required<InvoiceDetail>();
  /** Référence cliquée dans le fil : la fiche ouvre l'objet. */
  readonly openLink = output<HistoryEntry>();

  private readonly svc       = inject(InvoiceService);
  private readonly exportSvc = inject(ExportService);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  readonly exporter = (rows: HistoryExportRow[]) => this.exportSvc.invoiceHistory(this.invoice().id, rows);
  readonly exportFileName = computed(() => {
    const inv = this.invoice();
    return `Activite_${(inv.invoiceNumber ?? `Brouillon_${inv.id}`).replace(/[\\/:*?"<>|]/g, '-')}.xlsx`;
  });

  constructor() {
    effect(() => {
      const id = this.invoice().id;
      untracked(() => this.load(id));
    });
  }

  private load(id: number): void {
    this.loading.set(true);
    this.error.set(false);
    this.svc.getInvoiceHistory(id).subscribe({
      next:  list => { this.entries.set(list); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }
}
