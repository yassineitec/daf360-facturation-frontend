import { Routes } from '@angular/router';
import { permissionGuard } from '@khalilrebhiitec/daf360';
import { PROVISION_READ_PERMISSIONS } from './recouvrement-provisions/provision.logic';
import { PLAN_READ_PERMISSIONS } from './recouvrement-plans/payment-plan.logic';
import { KPI_SCREEN_PERMISSIONS } from './recouvrement-kpi/kpi.logic';
import { IMPORT_PERMISSION } from './recouvrement-import/import.logic';
import { FX_READ_PERMISSION } from './recouvrement-fx/fx-revaluation.logic';

/**
 * Le parent `recouvrement` (app.routes.ts) laisse entrer FACT_VIEW_PAYMENT, FACT_MANAGE_PAYMENT
 * ET FACT_VIEW_RECOUVREMENT_QUEUE : un propriétaire de palier (chef de projet, directeur…) doit
 * pouvoir ouvrir SA file sans voir toute la balance. Les écrans historiques gardent donc ici leur
 * garde d'origine, et la file a la sienne.
 */
const PAYMENT_SCREENS = { permissions: ['FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT'] };

/**
 * Approbateurs du recouvrement (F.06 WP1F.4) — l'une suffit. Phase 2 (WP2F.4) : + le Country
 * Director qui décide des sauts d'étape (`/approvals/inbox` l'accepte aussi).
 */
export const APPROVAL_PERMISSIONS = [
  'FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD', 'FACT_APPROVE_WRITE_OFF',
  'FACT_APPROVE_DUNNING_OVERRIDE',
];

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
  // Boîte d'approbation (F.06 WP1F.4) : contentieux (RH / CD) et passage en perte.
  {
    path: 'approvals',
    canActivate: [permissionGuard],
    data: { permissions: APPROVAL_PERMISSIONS },
    loadComponent: () =>
      import('./recouvrement-approvals/recouvrement-approvals.component').then(m => m.RecouvrementApprovalsComponent),
  },
  // File de validation des encaissements manuels (F.06 WP1F.3) — Finance Manager.
  {
    path: 'receipts',
    canActivate: [permissionGuard],
    data: { permissions: ['FACT_VALIDATE_MANUAL_RECEIPT'] },
    loadComponent: () =>
      import('./recouvrement-receipts/recouvrement-receipts.component').then(m => m.RecouvrementReceiptsComponent),
  },
  // Provisions des créances (F.06 phase 2, WP2F.2) : lecture = `ProvisionController.READ` (Finance
  // Manager, Country Director, KPI, export comptable, paramétrage) ; recalcul / revue et demandes de
  // taux sont gardés bouton par bouton.
  {
    path: 'provisions',
    canActivate: [permissionGuard],
    data: { permissions: PROVISION_READ_PERMISSIONS },
    loadComponent: () =>
      import('./recouvrement-provisions/recouvrement-provisions.component').then(m => m.RecouvrementProvisionsComponent),
  },
  // Plans de paiement des entités (F.06 phase 2, WP2F.3) — lecture `PaymentPlanController.READ` ; les plans
  // se consignent / s'annulent sur la fiche de la facture (FACT_MANAGE_PAYMENT_PLAN).
  {
    path: 'plans',
    canActivate: [permissionGuard],
    data: { permissions: PLAN_READ_PERMISSIONS },
    loadComponent: () =>
      import('./recouvrement-plans/recouvrement-plans.component').then(m => m.RecouvrementPlansComponent),
  },
  // Indicateurs et exports comptables (F.06 phase 2, WP2F.6) : FACT_VIEW_RECOUVREMENT_KPI (indicateurs,
  // carte MCR) OU FACT_EXPORT_ACCOUNTING (panneau d'exports) — chaque section revérifie la sienne.
  {
    path: 'kpi',
    canActivate: [permissionGuard],
    data: { permissions: KPI_SCREEN_PERMISSIONS },
    loadComponent: () =>
      import('./recouvrement-kpi/recouvrement-kpi.component').then(m => m.RecouvrementKpiComponent),
  },
  // Import de reprise (F.06 phase 2, WP2F.7) — administration seulement (FACT_MANAGE_RECOUVREMENT_SETTINGS) ;
  // ouvert aussi depuis Admin › Recouvrement.
  {
    path: 'import',
    canActivate: [permissionGuard],
    data: { permissions: [IMPORT_PERMISSION] },
    loadComponent: () =>
      import('./recouvrement-import/recouvrement-import.component').then(m => m.RecouvrementImportComponent),
  },
  // Réévaluation de change des créances (F.06 phase 3, WP3.5 — instantanés WP3.3) : lecture FACT_VIEW_FX_SNAPSHOT
  // seulement (le serveur n'en accepte pas d'autre) ; « Calculer / Recalculer » et « Clôturer le mois » sont
  // gardés bouton par bouton (FACT_MANAGE_RECOUVREMENT_SETTINGS).
  {
    path: 'fx-revaluation',
    canActivate: [permissionGuard],
    data: { permissions: [FX_READ_PERMISSION] },
    loadComponent: () =>
      import('./recouvrement-fx/recouvrement-fx.component').then(m => m.RecouvrementFxComponent),
  },
  // Après `reconciliation`, `queue`, `approvals`, `receipts`, `provisions`, `plans`, `kpi`, `import` et
  // `fx-revaluation` : `:id` capterait le segment sinon.
  // F.06 WP1F.2 : la fiche s'ouvre aussi depuis la file (« Demander le contentieux ») pour un
  // profil qui ne voit que sa file — la page passe alors en mode réduit, section par section.
  {
    path: ':id',
    canActivate: [permissionGuard],
    // Les approbateurs l'ouvrent aussi depuis leur boîte (mode réduit sans FACT_VIEW_INVOICING).
    // Et le Finance Manager depuis sa file de validation (F.06 WP1F.3), ou pour consigner un plan de
    // paiement (F.06 phase 2, WP2F.3 — sans FACT_VIEW_INVOICING, la fiche s'ouvre en mode réduit).
    data: { permissions: [...PAYMENT_SCREENS.permissions, 'FACT_VIEW_RECOUVREMENT_QUEUE', ...APPROVAL_PERMISSIONS,
                          'FACT_VALIDATE_MANUAL_RECEIPT', 'FACT_MANAGE_PAYMENT_PLAN'] },
    loadComponent: () =>
      import('./recouvrement-detail/recouvrement-detail.component').then(m => m.RecouvrementDetailComponent),
  },
];
