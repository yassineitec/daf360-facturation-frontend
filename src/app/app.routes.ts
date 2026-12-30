import { Routes }                        from '@angular/router';
import { provideEnvironmentInitializer, inject } from '@angular/core';
import { of } from 'rxjs';
import { authGuard }                      from './core/auth.guard';
import { FINANCE_ROOT_ROUTE }             from './core/finance-paths';
import { FactShellComponent }             from './layout/fact-shell.component';
import { permissionGuard, provideDafAccess } from '@khalilrebhiitec/daf360';
import { environment }                    from '../environments/environment';
import { TranslateService, TranslateLoader, TranslationObject, provideChildTranslateService } from '@ngx-translate/core';
import frTranslations from '../../public/i18n/fr.json';
import enTranslations from '../../public/i18n/en.json';

const I18N: Record<string, TranslationObject> = {
  fr: frTranslations as unknown as TranslationObject,
  en: enTranslations as unknown as TranslationObject,
};

// Loads facturation's bundled translations inline (no HTTP round-trip).
class InlineTranslateLoader implements TranslateLoader {
  getTranslation(lang: string) { return of(I18N[lang] ?? I18N['fr']); }
}

// Eagerly populate the isolated store so translate.instant() works before use() resolves.
function registerTranslations(): void {
  const translate = inject(TranslateService);
  translate.setTranslation('fr', I18N['fr'], true);
  translate.setTranslation('en', I18N['en'], true);
  if (!translate.getCurrentLang()) translate.use('fr');
}

export const routes: Routes = [
  {
    path: '',
    component: FactShellComponent,
    canActivate: [authGuard],
    // Lets FinancePaths find this app's mount point (`/finance` under the shell, `/` alone).
    data: { [FINANCE_ROOT_ROUTE]: true },
    providers: [
      // Feeds the lib permission guard: unauthenticated → shell login; a permission
      // denial → the shell's /forbidden page (federation shares one Router).
      ...provideDafAccess({
        loginRedirect: () => { window.location.href = environment.shellUrl || '/'; },
        forbiddenRoute: '/forbidden',
      }),
      // Isolated TranslateService for the whole facturation subtree: keeps its own
      // translation store (finance keys never overwrite the shell host's) while
      // use()/currentLang delegate to the root so it still follows the shell's active
      // language. Replaces the old merge-on-langChange workaround.
      ...provideChildTranslateService({
        loader: { provide: TranslateLoader, useClass: InlineTranslateLoader },
      }),
      provideEnvironmentInitializer(() => registerTranslations()),
    ],
    children: [
      {
        path: 'affaires',
        canActivate: [permissionGuard],
        data: { permissions: ['FACT_VIEW_AFFAIRE', 'FACT_MANAGE_AFFAIRE'] },
        loadChildren: () =>
          import('./modules/affaires/affaires.routes').then(m => m.AFFAIRES_ROUTES),
      },
      {
        path: 'invoicing',
        canActivate: [permissionGuard],
        data: { permissions: ['FACT_VIEW_INVOICING', 'FACT_MANAGE_INVOICING'] },
        loadChildren: () =>
          import('./modules/invoicing/invoicing.routes').then(m => m.INVOICING_ROUTES),
      },
      {
        // L'URL porte le nom du module métier, pas celui de la table qu'il lit :
        // l'écran s'appelle « Recouvrement » dans la barre, dans son titre et sur
        // l'accueil, et `/finance/payments` était le dernier endroit à dire « Paiements ».
        // `payments` reste en alias de redirection pour les liens déjà en circulation.
        path: 'recouvrement',
        canActivate: [permissionGuard],
        // + la file de relance : chaque écran enfant reprend sa propre garde (payments.routes.ts).
        // + la boîte d'approbation (F.06 WP1F.4) : approbateurs contentieux RH / CD et perte.
        // + la file de validation des encaissements (F.06 WP1F.3) : Finance Manager.
        // + les provisions (F.06 phase 2, WP2F.2) : lecture de `ProvisionController.READ`.
        // + les plans de paiement (WP2F.3) : FACT_MANAGE_PAYMENT_PLAN.
        // + la réévaluation de change (F.06 phase 3, WP3.5) : FACT_VIEW_FX_SNAPSHOT.
        data: { permissions: ['FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE',
                              'FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD', 'FACT_APPROVE_WRITE_OFF',
                              'FACT_VALIDATE_MANUAL_RECEIPT',
                              'FACT_REVIEW_PROVISION', 'FACT_VIEW_RECOUVREMENT_KPI', 'FACT_EXPORT_ACCOUNTING',
                              'FACT_MANAGE_RECOUVREMENT_SETTINGS', 'FACT_MANAGE_PAYMENT_PLAN',
                              'FACT_APPROVE_DUNNING_OVERRIDE', 'FACT_VIEW_FX_SNAPSHOT'] },
        loadChildren: () =>
          import('./modules/payments/payments.routes').then(m => m.PAYMENTS_ROUTES),
      },
      {
        path: 'subcontracting',
        canActivate: [permissionGuard],
        data: { permissions: ['FACT_VIEW_AFFAIRE', 'FACT_MANAGE_ST'] },
        loadChildren: () =>
          import('./modules/subcontracting/subcontracting.routes').then(m => m.SUBCONTRACTING_ROUTES),
      },
      {
        path: 'cost',
        canActivate: [permissionGuard],
        // FACT_APPROVE_MISSION_COST est là pour que le décideur des ordres de mission
        // puisse entrer dans le sous-arbre « Coûts » : son écran (`cost/missions`) est un
        // enfant, et le garde du parent s'applique avant. La route enfant porte, elle, le
        // seul code qui la concerne.
        // FACT_APPROVE_SALARY_ADVANCE, same reason: the advances are decided in the
        // `cost/approval` child.
        // The two other advance codes (V128), for `cost/salary-advances` and `cost/approval`.
        data: { permissions: ['FACT_VIEW_COST', 'FACT_MANAGE_COST', 'FACT_ADMIN_COST', 'FACT_APPROVE_MISSION_COST', 'FACT_APPROVE_SALARY_ADVANCE',
                              'FACT_VALIDATE_SALARY_ADVANCE_ABOVE_THRESHOLD', 'FACT_VIEW_SALARY_ADVANCES'] },
        loadChildren: () =>
          import('./modules/cost/cost.routes').then(m => m.COST_ROUTES),
      },
      {
        path: 'reporting',
        canActivate: [permissionGuard],
        data: { permissions: ['FACT_VIEW_PL_REPORT'] },
        loadChildren: () =>
          import('./modules/reporting/reporting.routes').then(m => m.REPORTING_ROUTES),
      },
      {
        path: 'clients',
        canActivate: [permissionGuard],
        data: { permissions: ['FACT_VIEW_INVOICING', 'FACT_MANAGE_INVOICING'] },
        loadChildren: () =>
          import('./modules/clients/clients.routes').then(m => m.CLIENTS_ROUTES),
      },
      {
        path: 'admin',
        canActivate: [permissionGuard],
        // + FACT_MANAGE_RECOUVREMENT_SETTINGS : l'onglet « Recouvrement » (F.06 WP1F.6).
        // + FACT_MANAGE_BANK_ACCOUNTS : l'onglet « Comptes bancaires » (F.06 phase 3, WP3.5). Pas
        //   FACT_VIEW_PAYMENT : il ouvrirait l'administration (Listes, Taux) à tous les lecteurs des
        //   paiements ; ceux-là lisent les comptes dans le choix du compte à l'import des relevés.
        data: { permissions: ['FACT_SUPER_ADMIN', 'FACT_ADMIN_COST', 'FACT_MANAGE_FX_RATES', 'FACT_ADMIN_ST_MATRIX',
                              'FACT_MANAGE_RECOUVREMENT_SETTINGS', 'FACT_MANAGE_BANK_ACCOUNTS'] },
        loadChildren: () =>
          import('./modules/admin/admin.routes').then(m => m.ADMIN_ROUTES),
      },
      {
        path: 'billing',
        canActivate: [permissionGuard],
        data: { permissions: ['FACT_VIEW_BILLING', 'FACT_MANAGE_BILLING'] },
        children: [
          {
            path: 'approval',
            children: [
              {
                path: '',
                loadComponent: () =>
                  import('./modules/affaires/billing/approval-queue.component').then(m => m.ApprovalQueueComponent),
              },
              {
                path: ':type/:id',
                loadComponent: () =>
                  import('./modules/affaires/billing/approval-detail.component').then(m => m.ApprovalDetailComponent),
              },
            ],
          },
          {
            // « Activités » : l'ancien onglet Historique de la Validation, en page à part.
            // Même composant, en mode `activities` (voir ApprovalQueueComponent).
            path: 'activities',
            data: { mode: 'activities' },
            loadComponent: () =>
              import('./modules/affaires/billing/approval-queue.component').then(m => m.ApprovalQueueComponent),
          },
        ],
      },
      {
        path: 'suppliers',
        canActivate: [permissionGuard],
        data: { permissions: ['FACT_VIEW_COST', 'FACT_MANAGE_COST'] },
        loadChildren: () =>
          import('./modules/suppliers/suppliers.routes').then(m => m.SUPPLIERS_ROUTES),
      },
      {
        // Trésorerie prévisionnelle. Adossée au même droit que le recouvrement : elle
        // n'agrège que des créances et des engagements déjà lisibles ailleurs, et
        // `TreasuryController` applique exactement le même garde côté service.
        //
        // `FACT_VIEW_PAYMENT` **seul** — et pas aussi `FACT_MANAGE_PAYMENT` comme ailleurs :
        // le contrôleur n'accepte que le droit de lecture, donc un porteur de MANAGE sans
        // VIEW franchissait la garde de route pour ne récolter qu'un 403 et la bannière
        // d'erreur. Consulter est un droit de consultation ; élargir la garde ici sans
        // élargir `@PreAuthorize` ne fait qu'échanger une page refusée contre une page cassée.
        path: 'tresorerie',
        canActivate: [permissionGuard],
        data: { permissions: ['FACT_VIEW_PAYMENT'] },
        loadChildren: () =>
          import('./modules/treasury/treasury.routes').then(m => m.TREASURY_ROUTES),
      },
      {
        path: 'home',
        loadComponent: () =>
          import('./modules/home/home.component').then(m => m.HomeComponent),
      },
      {
        // « Aide & guides » — open to every user, like the home page it documents. Each tab
        // is filtered by the permissions of the page it describes (`GUIDE_PAGES`).
        path: 'aide',
        loadComponent: () =>
          import('./modules/help/help.component').then(m => m.HelpComponent),
      },
      { path: 'fournisseurs', redirectTo: 'suppliers', pathMatch: 'full' },
      { path: 'payments',     redirectTo: 'recouvrement', pathMatch: 'full' },
      { path: '', redirectTo: 'home', pathMatch: 'full' },
    ],
  },
];
