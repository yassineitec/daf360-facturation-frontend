import { Routes } from '@angular/router';

export const AFFAIRES_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./affaires-list.component').then(m => m.AffairesListComponent),
  },
  {
    path: 'new',
    loadComponent: () =>
      import('./wizard/affaire-wizard.component').then(m => m.AffaireWizardComponent),
  },
  {
    path: ':id/edit',
    loadComponent: () =>
      import('./wizard/affaire-wizard.component').then(m => m.AffaireWizardComponent),
  },
  // Un TS est une sous-affaire : il a sa propre page, aux mêmes étapes que l'affaire
  // (mode FORFAIT / REGIE, facturation, responsables, planning, récapitulatif).
  {
    path: ':id/ts/new',
    loadComponent: () =>
      import('./ts/ts-wizard/ts-wizard.component').then(m => m.TsWizardComponent),
  },
  {
    path: ':id/ts/:tsId/edit',
    loadComponent: () =>
      import('./ts/ts-wizard/ts-wizard.component').then(m => m.TsWizardComponent),
  },
  {
    path: ':id',
    loadComponent: () =>
      import('./affaire-detail.component').then(m => m.AffaireDetailComponent),
  },
];
