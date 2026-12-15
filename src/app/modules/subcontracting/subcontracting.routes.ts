import { Routes } from '@angular/router';

export const SUBCONTRACTING_ROUTES: Routes = [
  { path: 'a-valider', loadComponent: () => import('./approvals/st-approvals.component').then(m => m.StApprovalsComponent) },
  // Assistant sous-traitant, comme clients/new et clients/:id/edit (remplace la modale de l'onglet).
  { path: 'new', loadComponent: () => import('./st-new/st-new.component').then(m => m.StNewComponent) },
  { path: ':id/edit', loadComponent: () => import('./st-new/st-new.component').then(m => m.StNewComponent) },
  // Fiche sous-traitant, comme clients/:id — déclarée après `new`, `a-valider` et `:id/edit`.
  { path: ':id', loadComponent: () => import('./st-detail/st-detail.component').then(m => m.StDetailComponent) },
  {
    path: '',
    loadComponent: () =>
      import('./subcontracting.component').then(m => m.SubcontractingComponent),
  },
];
