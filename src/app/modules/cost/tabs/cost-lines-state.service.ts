import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { CostInvoiceSort } from './cost-lines-table-section.component';

/** Tout ce qui décrit la liste des factures de coût telle que l'utilisateur l'a laissée. */
export interface CostLinesState {
  searchText: string;
  /** Sélections multiples du panneau Filtres ([] = tous). */
  status:     string[];
  category:   string[];
  dateRange:  Date[] | null;
  amountMin:  string;
  amountMax:  string;
  sort:       CostInvoiceSort | null;
  sortParam:  string | null;
  page:       number;
  size:       number;
  viewMode:   'grid' | 'list' | 'supplier';
  /** Filtres propres à la vue « Par fournisseur » (sur les cartes chargées). */
  supplierTotalMin: string;
  supplierTotalMax: string;
  supplierCountMin: string;
}

/**
 * Mémorise les filtres de la page Lignes de coût pour que le retour depuis une fiche (fil
 * d'Ariane) retrouve la liste telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une liste propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class CostLinesStateService {
  private state: CostLinesState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: CostLinesState): void {
    this.state = state;
  }

  restore(): CostLinesState | null {
    return this.state;
  }
}
