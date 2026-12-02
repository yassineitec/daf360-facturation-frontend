import {
  ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal,
} from '@angular/core';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { AffaireService } from '../affaire.service';
import { AffaireDetail, AffaireHistoryEntry } from '../affaire.model';
import { ExportService } from '../../../core/export.service';
import { HistoryExportRow, HistoryTableComponent } from '../../../shared/history/history-table.component';

/** Couleur de la pastille par catégorie : un coup d'œil dit de quoi parle la ligne. */
const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  AFFAIRE:        'primary',
  CONFIGURATION:  'info',
  RESSOURCES:     'teal',
  TS:             'secondary',
  WIP:            'warning',
  LIVRABLES:      'warning',
  FRAIS:          'teal',
  FACTURES:       'success',
  PAIEMENTS:      'success',
  SOUS_TRAITANCE: 'neutral',
};

/** Ordre d'affichage des catégories dans le filtre (celui de la fiche). */
const CATEGORY_ORDER = [
  'AFFAIRE', 'CONFIGURATION', 'RESSOURCES', 'TS', 'WIP', 'LIVRABLES',
  'FRAIS', 'FACTURES', 'PAIEMENTS', 'SOUS_TRAITANCE',
];

/**
 * Onglet « Historique » de la fiche affaire : tout ajout, modification, validation qui
 * touche l'affaire, du plus récent au plus ancien — l'affaire et sa configuration
 * (planning, contacts, forfait, régie, responsables, ressources), les TS, le circuit WIP
 * (taux, lignes, validations client / DF), les livrables, les frais, les factures et
 * leurs paiements, la sous-traitance.
 *
 * Lecture seule. Le tableau (recherche, filtres, pagination, export, « Consulter ») est
 * le composant partagé `app-history-table` ; `GET /affaires/{id}/historique` renvoie tout.
 */
@Component({
  selector: 'app-affaire-history-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed" data-guide="affaire-history"
      [i18n]="'AFFAIRES.HISTORY'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" [exportFileName]="exportFileName()"
      (openLink)="openLink.emit($event)" />
  `,
})
export class AffaireHistoryTabComponent implements OnInit {
  affaire = input.required<AffaireDetail>();
  /** Référence cliquée dans le fil (TS, facture) : la fiche affaire l'ouvre. */
  readonly openLink = output<AffaireHistoryEntry>();

  private readonly svc       = inject(AffaireService);
  private readonly exportSvc = inject(ExportService);

  readonly entries = signal<AffaireHistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  readonly exporter = (rows: HistoryExportRow[]) => this.exportSvc.affaireHistory(this.affaire().id, rows);
  readonly exportFileName = computed(() => `Activite_${this.affaire().reference ?? this.affaire().id}.xlsx`);

  ngOnInit(): void {
    this.loading.set(true);
    this.error.set(false);
    this.svc.getAffaireHistory(this.affaire().id).subscribe({
      next:  list => { this.entries.set(list); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }
}
