import { Routes } from '@angular/router';

export const TREASURY_ROUTES: Routes = [
  {
    // Cash Flow Forecast (V0) : prévisionnel mensuel, auto CORE360 + saisies manuelles.
    path: '',
    loadComponent: () =>
      import('./forecast/cash-flow-forecast.component').then(m => m.CashFlowForecastComponent),
  },
  {
    // Ancien écran « échéances » (créances / engagements à venir), gardé le temps de valider le nouveau.
    path: 'echeances',
    loadComponent: () =>
      import('./treasury-dashboard/treasury-dashboard.component').then(m => m.TreasuryDashboardComponent),
  },
];
