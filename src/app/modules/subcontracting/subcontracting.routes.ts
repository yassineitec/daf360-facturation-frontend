import { Routes } from '@angular/router';

export const SUBCONTRACTING_ROUTES: Routes = [
  { path: 'a-valider', loadComponent: () => import('./approvals/st-approvals.component').then(m => m.StApprovalsComponent) },
  {
    path: '',
    loadComponent: () =>
      import('./subcontracting.component').then(m => m.SubcontractingComponent),
  },
];
