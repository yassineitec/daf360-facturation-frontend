import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../core/module-zone';
import { AffaireSort } from './components/affaires-table-section.component';

/** Tout ce qui décrit la liste des affaires telle que l'utilisateur l'a laissée. */
export interface AffairesListState {
  searchText:    string;
  /**
   * Filtres à choix multiple (2026-12-30) : listes. Un état sauvé avant porte encore une
   * valeur simple (`string` / `number | null`) — normalisée à la restauration.
   */
  statut:        string | string[];
  clientId:      number | string | (number | string)[] | null;
  clientName:    string | null;
  paysId:        number | string | null;
  responsableId: number | string | (number | string)[] | null;
  billingMode:   string | string[];
  /** Type de client (THIRD_PARTY | INTER_COMPANY) — vide = tous. Absent d'un état sauvé avant. */
  clientType?:   string | string[];
  dateDebut:     Date[] | null;
  /** Période WIP choisie dans le panneau. Absente d'un état sauvé avant. */
  wipPeriode?:   Date[] | null;
  sort:          AffaireSort | null;
  sortParam:     string | null;
  page:          number;
  pageSize:      number;
  viewMode:      'grid' | 'list';
}

/**
 * Mémorise les filtres de la page Affaires pour que le retour depuis le détail (fil
 * d'Ariane « Affaires ») retrouve la liste telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une liste propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class AffairesListStateService {
  private state: AffairesListState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: AffairesListState): void {
    this.state = state;
  }

  restore(): AffairesListState | null {
    return this.state;
  }
}
