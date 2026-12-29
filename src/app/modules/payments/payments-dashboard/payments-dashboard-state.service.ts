import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { TableSort } from '../../../shared/table-tools';

/** Tout ce qui décrit la balance âgée du recouvrement telle que l'utilisateur l'a laissée. */
export interface PaymentsDashboardState {
  searchText:  string;
  affaireId:   string;
  clientId:    string;
  dateRange:   Date[] | null;
  overdueOnly: boolean;
  statut:      string;
  clientType:  string;
  tranche:     string;
  reminder:    string;
  receivableStatus: string;
  sort:        TableSort | null;
  page:        number;
  pageSize:    number;
  viewMode:    'grid' | 'list';
}

/**
 * Mémorise les filtres de la page Recouvrement pour que le retour depuis une fiche (fil
 * d'Ariane) retrouve la liste telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une liste propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class PaymentsDashboardStateService {
  private state: PaymentsDashboardState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: PaymentsDashboardState): void {
    this.state = state;
  }

  restore(): PaymentsDashboardState | null {
    return this.state;
  }
}
