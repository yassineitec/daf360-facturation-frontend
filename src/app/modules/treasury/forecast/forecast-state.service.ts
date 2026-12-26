import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { ForecastHorizon } from './forecast.model';

/** Ce qui décrit le prévisionnel tel que l'utilisateur l'a laissé (l'onglet, lui, est dans l'URL). */
export interface ForecastState {
  horizon:        ForecastHorizon;
  start:          { y: number; m: number };
  showMonthKinds: boolean;
}

/**
 * Mémorise l'horizon, le mois de début et l'affichage « Prévisionnel » de /finance/tresorerie,
 * comme les autres pages du module : en mémoire seulement (F5 repart d'une page propre), gardé
 * tant qu'on reste dans Finance, effacé au changement de module.
 */
@Injectable({ providedIn: 'root' })
export class ForecastStateService {
  private state: ForecastState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: ForecastState): void {
    this.state = state;
  }

  restore(): ForecastState | null {
    return this.state;
  }
}
