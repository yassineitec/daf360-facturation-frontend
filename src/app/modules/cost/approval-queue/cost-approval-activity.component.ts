import { DestroyRef } from '@angular/core';
import { CountryPickerService } from '../../../core/country-picker.service';
import {
  ChangeDetectionStrategy, Component, OnInit, inject, output, signal,
} from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { environment } from '../../../../environments/environment';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { ExportService } from '../../../core/export.service';
import {
  HistoryEntry, HistoryExportRow, HistoryTableComponent,
} from '../../../shared/history/history-table.component';

const CATEGORY_BADGE: Record<string, BadgeVariant> = { APPROBATIONS: 'success' };

/**
 * Fil « Activité » du hub d'approbation : les décisions prises sur les factures fournisseur
 * des entités cochées (soumission, approbation, approbation automatique, retour, rejet —
 * niveau et commentaire). Lu sur l'activité des coûts, réduit au domaine « Approbations ».
 * Les avances (paie) et les missions (RH) gardent leur historique dans leur module.
 */
@Component({
  selector: 'app-cost-approval-activity',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed"
      [i18n]="'COST.ACTIVITY_LOG'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="['APPROBATIONS']"
      [exporter]="exporter" exportFileName="Activite_approbations.xlsx"
      (openLink)="openLink.emit($event)" />
  `,
})
export class CostApprovalActivityComponent implements OnInit {
  /** Sélecteur de pays : seulement les pays qui ont des factures fournisseurs (liste complète rendue en quittant la page). */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    picker.restrictWhileAlive(this, picker.usedPays('costs'), inject(DestroyRef));
  })();

  /** Facture cliquée dans le fil : la page ouvre sa fiche. */
  readonly openLink = output<HistoryEntry>();

  private readonly http      = inject(HttpClient);
  private readonly exportSvc = inject(ExportService);
  private readonly paysList  = inject(HeaderPaysService).paysList;

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);
  readonly categoryBadges = CATEGORY_BADGE;

  readonly exporter = (rows: HistoryExportRow[]) =>
    this.exportSvc.costActivity(rows, this.paysList() ?? null);

  ngOnInit(): void {
    const pays = this.paysList();
    // Le domaine est filtré PAR LE SERVEUR, avant sa borne d'événements : filtré ici après
    // coup, les approbations anciennes disparaissaient derrière les autres domaines.
    let params = new HttpParams().set('category', 'APPROBATIONS');
    if (pays) params = params.set('paysId', pays);
    this.loading.set(true);
    this.error.set(false);
    this.http.get<HistoryEntry[]>(`${environment.factApiUrl}/api/fact/cost-invoices/activity`, { params })
      .subscribe({
        // Garde-fou : un serveur pas encore à jour ignore `category`.
        next:  list => { this.entries.set(list.filter(e => e.category === 'APPROBATIONS')); this.loading.set(false); },
        error: () => { this.loading.set(false); this.error.set(true); },
      });
  }
}
