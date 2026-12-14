import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';

/**
 * Valeurs des signaux d'état de la file d'approbation, par nom (voir
 * `ApprovalQueueComponent.persisted`) : onglets, recherches, filtres, tris et pages.
 */
export type ApprovalQueueState = Record<string, unknown>;

/**
 * Mémorise l'état de la file d'approbation pour que le retour depuis un détail retrouve
 * l'écran tel qu'on l'a quitté.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'un écran propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class ApprovalQueueStateService {
  private state: ApprovalQueueState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: ApprovalQueueState): void {
    this.state = state;
  }

  restore(): ApprovalQueueState | null {
    return this.state;
  }
}
