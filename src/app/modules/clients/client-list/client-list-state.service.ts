import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { TableSort } from '../../../shared/table-tools';

/** Tout ce qui décrit la liste des clients telle que l'utilisateur l'a laissée. */
export interface ClientListState {
  searchText: string;
  /** Choix multiple depuis 2026-12-30 ; un état mono-valeur d'avant est normalisé à la restauration. */
  sector:     string | string[];
  status:     '' | 'active' | 'inactive';
  kyc:        '' | 'done' | 'pending';
  country:    string | string[];
  currency:   string | string[];
  affaires:   '' | 'with' | 'without';
  clientType: string | string[];
  sort:       TableSort | null;
  page:       number;
  pageSize:   number;
  viewMode:   'grid' | 'list';
}

/**
 * Mémorise les filtres de la page Clients pour que le retour depuis une fiche (fil
 * d'Ariane) retrouve la liste telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une liste propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class ClientListStateService {
  private state: ClientListState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: ClientListState): void {
    this.state = state;
  }

  restore(): ClientListState | null {
    return this.state;
  }
}
