import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { ApprovalKind } from './approval-item';

/** Tout ce qui décrit la file d'approbation des coûts telle que l'utilisateur l'a laissée. */
export interface CostApprovalQueueState {
  searchTerm:  string;
  /** Multi-select values; a plain string (older single-select state) is still accepted. */
  kind:        '' | ApprovalKind | ApprovalKind[];
  priority:    string | string[];
  level:       string | string[];
  category:    string | string[];
  dateRange:   Date[] | null;
  subCategory: string | string[];
  currency:    string | string[];
  amountMin:   string;
  amountMax:   string;
  viewMode:    'grid' | 'list';
}

/**
 * Mémorise les filtres de la file d'approbation des coûts pour que le retour depuis la
 * fiche d'une facture retrouve la file telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une file propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class CostApprovalQueueStateService {
  private state: CostApprovalQueueState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: CostApprovalQueueState): void {
    this.state = state;
  }

  restore(): CostApprovalQueueState | null {
    return this.state;
  }
}
