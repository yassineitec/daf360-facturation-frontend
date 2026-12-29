import { Routes } from '@angular/router';
import { permissionGuard } from '@khalilrebhiitec/daf360';

/**
 * Le parent `recouvrement` (app.routes.ts) laisse entrer FACT_VIEW_PAYMENT, FACT_MANAGE_PAYMENT
 * ET FACT_VIEW_RECOUVREMENT_QUEUE : un propriétaire de palier (chef de projet, directeur…) doit
 * pouvoir ouvrir SA file sans voir toute la balance. Les écrans historiques gardent donc ici leur
 * garde d'origine, et la file a la sienne.
 */
const PAYMENT_SCREENS = { permissions: ['FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT'] };

export const PAYMENTS_ROUTES: Routes = [
  {
    path: '',
    canActivate: [permissionGuard],
    data: PAYMENT_SCREENS,
    loadComponent: () =>
      import('./payments-dashboard/payments-dashboard.component').then(m => m.PaymentsDashboardComponent),
  },
  {
    path: 'reconciliation',
    canActivate: [permissionGuard],
    data: PAYMENT_SCREENS,
    loadComponent: () =>
      import('./reconciliation/reconciliation.component').then(m => m.ReconciliationComponent),
  },
  // « Ma file de relance » (F.06 WP1F.1).
  {
    path: 'queue',
    canActivate: [permissionGuard],
    data: { permissions: ['FACT_VIEW_RECOUVREMENT_QUEUE'] },
    loadComponent: () =>
      import('./recouvrement-queue/recouvrement-queue.component').then(m => m.RecouvrementQueueComponent),
  },
  // Après `reconciliation` et `queue` : `:id` capterait le segment sinon.
  {
    path: ':id',
    canActivate: [permissionGuard],
    data: PAYMENT_SCREENS,
    loadComponent: () =>
      import('./recouvrement-detail/recouvrement-detail.component').then(m => m.RecouvrementDetailComponent),
  },
];
