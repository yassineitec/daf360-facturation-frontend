import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { TableSort } from '../../../shared/table-tools';
import { SupplierStatusFilter } from '../supplier.model';

/** Tout ce qui décrit la liste des fournisseurs telle que l'utilisateur l'a laissée. */
export interface SupplierListState {
  searchText:   string;
  statusFilter: SupplierStatusFilter;
  /** Choix multiple depuis 2026-12-30 ; un état mono-valeur d'avant est normalisé à la restauration. */
  typeFilter:   string | string[];
  ibanFilter:   '' | 'with' | 'without';
  tvaFilter:    '' | 'with' | 'without';
  sort:         TableSort | null;
  page:         number;
  pageSize:     number;
  viewMode:     'grid' | 'list';
}

/**
 * Mémorise les filtres de la page Fournisseurs pour que le retour depuis une fiche (fil
 * d'Ariane) retrouve la liste telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une liste propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class SupplierListStateService {
  private state: SupplierListState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: SupplierListState): void {
    this.state = state;
  }

  restore(): SupplierListState | null {
    return this.state;
  }
}
