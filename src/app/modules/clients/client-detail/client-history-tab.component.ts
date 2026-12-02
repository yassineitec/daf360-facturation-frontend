import {
  ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal,
} from '@angular/core';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { ClientService } from '../client.service';
import { ClientDetailDto } from '../client.model';
import { ExportService } from '../../../core/export.service';
import {
  HistoryEntry, HistoryExportRow, HistoryTableComponent,
} from '../../../shared/history/history-table.component';

const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  CLIENT:   'primary',
  KYC:      'success',
  CONTACTS: 'info',
};

const CATEGORY_ORDER = ['CLIENT', 'KYC', 'CONTACTS'];

/**
 * Onglet « Historique » de la fiche client : création, modifications (avant / après), KYC,
 * désactivation / réactivation, et la vie de ses contacts. Même tableau que l'historique
 * d'une affaire (`app-history-table`) ; `GET /clients/{id}/historique` renvoie tout.
 */
@Component({
  selector: 'app-client-history-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed"
      [i18n]="'CLIENTS.HISTORY'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" [exportFileName]="exportFileName()"
      (openLink)="openLink.emit($event)" />
  `,
})
export class ClientHistoryTabComponent implements OnInit {
  client = input.required<ClientDetailDto>();
  /** Référence cliquée dans le fil : la fiche ouvre l'objet. */
  readonly openLink = output<HistoryEntry>();

  private readonly svc       = inject(ClientService);
  private readonly exportSvc = inject(ExportService);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  readonly exporter = (rows: HistoryExportRow[]) => this.exportSvc.clientHistory(this.client().id, rows);
  readonly exportFileName = computed(() => `Activite_${this.client().clientCode ?? this.client().id}.xlsx`);

  ngOnInit(): void {
    this.loading.set(true);
    this.error.set(false);
    this.svc.getClientHistory(this.client().id).subscribe({
      next:  list => { this.entries.set(list); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }
}
