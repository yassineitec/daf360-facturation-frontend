import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../../core/module-zone';
import { TableSort } from '../../../shared/table-tools';
import { TreasuryHorizon } from '../treasury.model';

/** Filtres du tableau de projection : sens du net, périodes vides masquées. */
export interface TreasuryBucketFilter {
  net:       '' | 'POS' | 'NEG';
  hideEmpty: boolean;
}

/** Filtres d'un tableau de flux : tiers, période d'échéance, retard seulement. */
export interface TreasuryFlowFilter {
  tiers:       string;
  dates:       Date[] | null;
  overdueOnly: boolean;
}

export const EMPTY_BUCKET_FILTER: TreasuryBucketFilter = { net: '', hideEmpty: false };
export const EMPTY_FLOW_FILTER: TreasuryFlowFilter = { tiers: '', dates: null, overdueOnly: false };

/** Tout ce qui décrit la page Trésorerie telle que l'utilisateur l'a laissée. */
export interface TreasuryDashboardState {
  horizon:       TreasuryHorizon;
  bucketSearch:  string;
  inflowSearch:  string;
  outflowSearch: string;
  inflowSort:    TableSort | null;
  outflowSort:   TableSort | null;
  inflowPage:    number;
  outflowPage:   number;
  flowPageSize:  number;
  bucketFilter?:  TreasuryBucketFilter;
  inflowFilter?:  TreasuryFlowFilter;
  outflowFilter?: TreasuryFlowFilter;
}

/**
 * Mémorise l'horizon, les recherches, les filtres, les tris et les pages de la Trésorerie pour que le
 * retour depuis la fiche d'une facture retrouve la page telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une page propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class TreasuryDashboardStateService {
  private state: TreasuryDashboardState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: TreasuryDashboardState): void {
    this.state = state;
  }

  restore(): TreasuryDashboardState | null {
    return this.state;
  }
}
