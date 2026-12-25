import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { SortDirection } from '@khalilrebhiitec/daf360';

/** Tout ce qui décrit la liste des coûts collaborateurs telle que l'utilisateur l'a laissée. */
export interface EmployeeCostListState {
  searchText:   string;
  statusFilter: 'all' | 'current' | 'expired';
  costMin:      number | null;
  costMax:      number | null;
  employees:    string[];
  /** Mois choisi dans la barre sous la recherche (« yyyy-MM »), null = tous les mois. */
  month:        string | null;
  period:       Date[] | null;
  viewMode:     'list' | 'grid';
  sortKey:      string | null;
  sortDir:      SortDirection;
  page:         number;
  size:         number;
}

/**
 * Mémorise les filtres de la page Coûts collaborateurs pour que le retour depuis
 * l'historique d'un coût retrouve la liste telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une liste propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class EmployeeCostListStateService {
  private state: EmployeeCostListState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: EmployeeCostListState): void {
    this.state = state;
  }

  restore(): EmployeeCostListState | null {
    return this.state;
  }
}
