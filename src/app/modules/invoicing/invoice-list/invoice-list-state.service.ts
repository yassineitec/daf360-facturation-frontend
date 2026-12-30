import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { TableSort } from '../../../shared/table-tools';

/** Tout ce qui décrit la liste des factures telle que l'utilisateur l'a laissée. */
export interface InvoiceListState {
  searchText: string;
  /** Choix multiples (2026-12-30) ; un état sauvé avant est une simple chaîne — normalisé
   *  à la restauration. */
  statut:     string | string[];
  dateRange:  Date[] | null;
  client:     string | string[];
  clientType?: string | string[];
  affaire:    string | string[];
  dueRange:   Date[] | null;
  minTtc:     string;
  maxTtc:     string;
  overdue:    boolean;
  sort:       TableSort | null;
  page:       number;
  pageSize:   number;
  viewMode:   'grid' | 'list' | 'affaire';
}

/**
 * Mémorise les filtres de la page Factures pour que le retour depuis le détail (fil
 * d'Ariane) retrouve la liste telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une liste propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class InvoiceListStateService {
  private state: InvoiceListState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: InvoiceListState): void {
    this.state = state;
  }

  restore(): InvoiceListState | null {
    return this.state;
  }
}
