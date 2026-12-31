import { Route } from '@angular/router';
import { APPROVAL_TABS_PERMISSIONS } from './cost/approval-queue/approval-tabs.config';

/**
 * La liste des modules finance — **une seule fois**, pour la barre latérale ET la page
 * d'accueil.
 *
 * Elles divergeaient : ordres différents, « Fournisseurs » pointant `fournisseurs` d'un
 * côté (un simple `redirectTo`) et `suppliers` de l'autre, « Approbation Coûts »
 * uniquement dans la barre, « Recouvrement » et « Trésorerie » uniquement sur l'accueil,
 * et surtout des libellés **codés en dur en français** dans la barre là où l'accueil
 * passait par i18n — changer de langue ne traduisait que la moitié de l'écran.
 *
 * Ce que ce fichier ne porte PAS, volontairement :
 * - **les permissions** : elles sont déjà déclarées sur les routes
 *   (`data: { permissions: [...] }`, lues par `permissionGuard`). Les redéclarer ici
 *   créerait une seconde vérité qui dériverait de la première. {@link routePermissions}
 *   les lit sur la config de route.
 * - **la validité d'une route** : idem, {@link isNavigableRoute} regarde la config. Une
 *   entrée dont la route n'est qu'un `redirectTo` ne doit pas apparaître dans la barre.
 */
export interface FinanceModuleDef {
  id: string;
  /** Route réelle, jamais un alias de redirection (`suppliers`, pas `fournisseurs`). */
  route: string;
  /** Clé i18n du libellé — le même dans la barre et sur la carte d'accueil. */
  labelKey: string;
  /** Clé i18n de la description. Seule la carte d'accueil s'en sert. */
  descKey?: string;
  icon: string;
  /**
   * Teinte de l'icône. Tokens de la lib uniquement : les variantes locales
   * (`icon-bg--fact`, `--pay`, `--amber`…) vivaient dans 253 lignes de SCSS d'accueil.
   */
  tone: 'primary' | 'secondary' | 'tertiary' | 'teal' | 'warning' | 'danger';
  /**
   * Sous-entrées. **Barre latérale uniquement** : l'accueil reste une grille de modules
   * de premier niveau, la navigation fine est le rôle de la barre.
   */
  children?: FinanceModuleDef[];
  /** Carte sur la page d'accueil. Défaut : oui. `false` pour « Accueil » (lien vers soi). */
  home?: boolean;
  /**
   * Largeur de la carte d'accueil, en parts d'une ligne de **4**. `1` (défaut) = un quart,
   * `2` = la moitié. C'est le seul réglage de mise en page porté par un module : la grille
   * reste à 4 colonnes, une carte peut juste en prendre deux.
   */
  homeSpan?: 1 | 2;
  /**
   * Entrée de barre latérale. Défaut : oui — mais {@link isNavigableRoute} peut encore
   * l'écarter si la route n'est pas navigable.
   */
  sidebar?: boolean;
  /**
   * Permissions de l'entrée, **exception assumée** à la règle du haut de ce fichier.
   *
   * {@link routePermissions} lit `data.permissions` sur les enfants de la route de layout,
   * et ces enfants sont `loadChildren` : la config d'un PETIT-enfant (`cost/missions`)
   * n'existe pas encore quand la barre se construit, et `routePermissions` retombe sur
   * celles du parent (`cost`). Résultat sans ce champ : l'entrée s'affiche pour qui peut
   * voir les coûts — et renvoie sur `/forbidden` — et reste cachée à qui détient
   * précisément le code de cet écran.
   *
   * À ne renseigner que dans ce cas, et à garder **identique** au `data.permissions` de la
   * route correspondante.
   */
  permissions?: string[];
}

/**
 * L'ordre est celui du parcours métier : on crée une affaire, on la rattache à un client,
 * on facture, on encaisse, puis viennent les coûts et le pilotage.
 */
export const FINANCE_MODULES: FinanceModuleDef[] = [
  {
    id: 'home',
    route: 'home',
    icon: 'home',
    tone: 'primary',
    labelKey: 'FACTURATION.layout.NAV.HOME',
    home: false, // une carte « Accueil » sur l'accueil n'a pas de sens
  },
  {
    id: 'affaires',
    route: 'affaires',
    icon: 'work',
    tone: 'primary',
    labelKey: 'FACTURATION.layout.NAV.AFFAIRES',
    descKey: 'HOME.MODULES.PROJECTS.DESC',
  },
  {
    id: 'clients',
    route: 'clients',
    icon: 'corporate_fare',
    tone: 'secondary',
    labelKey: 'FACTURATION.layout.NAV.CLIENTS',
    descKey: 'HOME.MODULES.CLIENTS.DESC',
  },
  {
    id: 'invoicing',
    route: 'invoicing',
    icon: 'receipt_long',
    tone: 'tertiary',
    labelKey: 'FACTURATION.layout.NAV.INVOICING',
    descKey: 'HOME.MODULES.INVOICING.DESC',
    // Le premier enfant EST l'écran que le parent ouvrait. Un parent à enfants ne
    // navigue plus (voir `toNavItem` dans fact-shell) : il déplie, et la page qu'il
    // desservait doit donc exister comme entrée à part entière, sinon elle devient
    // inatteignable depuis la barre.
    children: [
      {
        id: 'invoicing-list',
        route: 'invoicing',
        icon: 'receipt_long',
        tone: 'tertiary',
        labelKey: 'FACTURATION.layout.NAV.INVOICING_LIST',
      },
      {
        id: 'billing-approval',
        route: 'billing/approval',
        icon: 'hourglass_empty',
        tone: 'tertiary',
        labelKey: 'FACTURATION.layout.NAV.BILLING_APPROVAL',
      },
      {
        id: 'billing-activities',
        route: 'billing/activities',
        icon: 'history',
        tone: 'tertiary',
        labelKey: 'FACTURATION.layout.NAV.BILLING_ACTIVITIES',
      },
    ],
  },
  // « Recouvrement » EST cet écran. Il s'appelait « Paiements » et cohabitait avec une
  // seconde entrée `recouvrement` sans écran (un `redirectTo: 'home'`, écartée de la
  // barre par `isNavigableRoute`) : deux libellés pour un même métier, dont un seul
  // menait quelque part. L'entrée morte a disparu, la route `recouvrement` reste comme
  // alias de redirection vers `payments` pour les liens déjà en circulation.
  {
    id: 'recouvrement',
    route: 'recouvrement',
    icon: 'assignment_late',
    tone: 'teal',
    labelKey: 'FACTURATION.layout.NAV.RECOVERY',
    descKey: 'HOME.MODULES.RECOVERY.DESC',
    // Le premier enfant est l'écran que le parent ouvrait (voir `invoicing`). Permissions
    // explicites : les enfants vivent sous un `loadChildren` (voir le champ `permissions`),
    // identiques à celles de `payments.routes.ts`.
    children: [
      {
        id: 'recouvrement-dashboard',
        route: 'recouvrement',
        icon: 'assignment_late',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_DASHBOARD',
        permissions: ['FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT'],
      },
      {
        id: 'recouvrement-queue',
        route: 'recouvrement/queue',
        icon: 'forward_to_inbox',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_QUEUE',
        permissions: ['FACT_VIEW_RECOUVREMENT_QUEUE'],
      },
      {
        id: 'recouvrement-approvals',
        route: 'recouvrement/approvals',
        icon: 'approval',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_APPROVALS',
        permissions: ['FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD', 'FACT_APPROVE_WRITE_OFF',
                      'FACT_APPROVE_DUNNING_OVERRIDE'],
      },
      {
        id: 'recouvrement-receipts',
        route: 'recouvrement/receipts',
        icon: 'price_check',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_RECEIPTS',
        permissions: ['FACT_VALIDATE_MANUAL_RECEIPT'],
      },
      // F.06 phase 2, WP2F.2 — identiques à PROVISION_READ_PERMISSIONS (provision.logic.ts).
      {
        id: 'recouvrement-provisions',
        route: 'recouvrement/provisions',
        icon: 'savings',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_PROVISIONS',
        permissions: ['FACT_REVIEW_PROVISION', 'FACT_VIEW_RECOUVREMENT_KPI', 'FACT_APPROVE_CONTENTIOUS_CD',
                      'FACT_MANAGE_RECOUVREMENT_SETTINGS', 'FACT_EXPORT_ACCOUNTING'],
      },
      // F.06 phase 2, WP2F.3 — identiques à PLAN_READ_PERMISSIONS (payment-plan.logic.ts).
      {
        id: 'recouvrement-plans',
        route: 'recouvrement/plans',
        icon: 'event_repeat',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_PLANS',
        permissions: ['FACT_VIEW_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE', 'FACT_MANAGE_PAYMENT_PLAN'],
      },
      // F.06 phase 2, WP2F.6 — identiques à KPI_SCREEN_PERMISSIONS (kpi.logic.ts).
      {
        id: 'recouvrement-kpi',
        route: 'recouvrement/kpi',
        icon: 'monitoring',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_KPI',
        permissions: ['FACT_VIEW_RECOUVREMENT_KPI', 'FACT_EXPORT_ACCOUNTING'],
      },
      // F.06 phase 2, WP2F.7 — import de reprise, administration (IMPORT_PERMISSION, import.logic.ts).
      {
        id: 'recouvrement-import',
        route: 'recouvrement/import',
        icon: 'upload_file',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_IMPORT',
        permissions: ['FACT_MANAGE_RECOUVREMENT_SETTINGS'],
      },
      // F.06 phase 3, WP3.5 — instantanés de réévaluation de change (FX_READ_PERMISSION, fx-revaluation.logic.ts).
      {
        id: 'recouvrement-fx',
        route: 'recouvrement/fx-revaluation',
        icon: 'currency_exchange',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.RECOVERY_FX',
        permissions: ['FACT_VIEW_FX_SNAPSHOT'],
      },
    ],
  },
  {
    id: 'cost',
    route: 'cost',
    icon: 'payments',
    tone: 'warning',
    labelKey: 'FACTURATION.layout.NAV.COST',
    descKey: 'HOME.MODULES.COSTS.DESC',
    children: [
      {
        // Idem : l'écran des coûts, que « Coûts » ouvrait lui-même auparavant.
        id: 'cost-overview',
        route: 'cost',
        icon: 'payments',
        tone: 'warning',
        labelKey: 'FACTURATION.layout.NAV.COST_OVERVIEW',
      },
      {
        id: 'cost-approval',
        route: 'cost/approval',
        icon: 'hourglass_empty',
        tone: 'warning',
        labelKey: 'FACTURATION.layout.NAV.COST_APPROVAL',
        // « Missions » et « Avances sur salaire » ne sont plus dans la barre : ce sont des
        // onglets de cet écran (approval-hub.component.ts). L'entrée s'affiche donc pour
        // qui peut ouvrir l'un des trois onglets, et la page s'ouvre sur le
        // premier autorisé. Même union que le garde de la route `cost/approval`.
        permissions: APPROVAL_TABS_PERMISSIONS,
      },
      {
        id: 'employee-cost',
        route: 'cost/employee-costs',
        icon: 'badge',
        tone: 'warning',
        labelKey: 'FACTURATION.layout.NAV.EMPLOYEE_COST',
      },
      {
        id: 'rate-computation',
        route: 'cost/rate-computations',
        icon: 'calculate',
        tone: 'warning',
        labelKey: 'FACTURATION.layout.NAV.RATE_COMPUTATIONS',
      },
    ],
  },
  {
    id: 'suppliers',
    route: 'suppliers',
    icon: 'local_shipping',
    tone: 'secondary',
    labelKey: 'FACTURATION.layout.NAV.SUPPLIERS',
    descKey: 'HOME.MODULES.SUPPLIERS.DESC',
  },
  // Elle a désormais un écran : `isNavigableRoute` la laisse entrer dans la barre d'elle-
  // même, sans drapeau à poser ici — c'était tout l'intérêt de dériver la barre de la
  // config de route plutôt que d'une seconde liste.
  {
    id: 'tresorerie',
    route: 'tresorerie',
    // Icône propre au front (maison + pièce $), dessinée par CustomIconsDirective :
    // Material Symbols n'en a pas d'équivalent.
    icon: 'fact_treasury_house',
    tone: 'primary',
    labelKey: 'FACTURATION.layout.NAV.TREASURY',
    descKey: 'HOME.MODULES.TREASURY.DESC',
    // Sur deux parts, comme dans l'ancienne mise en page (`wide: true`).
    homeSpan: 2,
  },
  {
    id: 'subcontracting',
    route: 'subcontracting',
    icon: 'handshake',
    tone: 'teal',
    labelKey: 'FACTURATION.layout.NAV.SUBCONTRACTING',
    descKey: 'HOME.MODULES.SUBCONTRACTING.DESC',
    children: [
      {
        id: 'subcontracting-list',
        route: 'subcontracting',
        icon: 'contract',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.SUBCONTRACTING_LIST',
      },
      {
        id: 'subcontracting-approvals',
        route: 'subcontracting/a-valider',
        icon: 'hourglass_empty',
        tone: 'teal',
        labelKey: 'FACTURATION.layout.NAV.ST_APPROVALS',
        descKey: 'HOME.MODULES.ST_APPROVALS.DESC',
        permissions: ['FACT_VIEW_AFFAIRE'],
      },
    ],
  },
  {
    id: 'reporting',
    route: 'reporting',
    icon: 'query_stats',
    tone: 'primary',
    labelKey: 'FACTURATION.layout.NAV.REPORTING',
    descKey: 'HOME.MODULES.REPORTING.DESC',
  },
  {
    id: 'admin',
    route: 'admin',
    icon: 'settings',
    tone: 'secondary',
    labelKey: 'FACTURATION.layout.NAV.ADMIN',
    descKey: 'HOME.MODULES.ADMIN.DESC',
  },
];

/** Modules qui méritent une carte sur l'accueil, dans l'ordre déclaré. */
export const HOME_MODULES = FINANCE_MODULES.filter((m) => m.home !== false);

/**
 * Une route est navigable si la config déclare un écran pour elle — donc **pas** si elle
 * n'est qu'un `redirectTo`. C'est la règle qui garde `recouvrement` et `tresorerie` hors
 * de la barre latérale tant qu'elles renvoient sur l'accueil, sans drapeau à maintenir.
 *
 * Le test porte sur le **premier segment** : les enfants (`cost/approval`) vivent dans un
 * `loadChildren` paresseux, donc absents de la config statique — on vérifie que leur
 * module parent existe, ce qui est la seule chose vérifiable sans charger le bundle.
 */
export function isNavigableRoute(children: Route[], route: string): boolean {
  const first = route.split('/')[0];
  const match = children.find((c) => c.path === first);
  return !!match && !match.redirectTo;
}

/**
 * Les permissions exigées par la route, telles que `permissionGuard` les lira. Vide =
 * accessible à tous. Sémantique **« au moins une »**, le mode par défaut du garde.
 */
export function routePermissions(children: Route[], route: string): string[] {
  const first = route.split('/')[0];
  const match = children.find((c) => c.path === first);
  const perms = match?.data?.['permissions'];
  return Array.isArray(perms) ? (perms as string[]) : [];
}

/**
 * L'URL courante ramenée au segment de nav correspondant.
 *
 * `daf-side-nav` compare en **égalité stricte** (`activeRoute === item.route`), alors que
 * les routes de nav sont des segments (`affaires`) et l'URL est absolue
 * (`/finance/affaires/3`) : sans cette conversion, aucune entrée ne s'allume jamais.
 *
 * Le plus long d'abord, et les enfants dans le même lot : sur `/finance/cost/approval`,
 * `cost/approval` et `cost` correspondent tous les deux, et renvoyer le parent laisserait
 * l'enfant éteint en permanence. La lib allume le parent de son côté via `hasActiveChild`.
 */
export function activeNavRoute(url: string, modules: FinanceModuleDef[]): string {
  const path = (url ?? '').split(/[?#]/)[0];
  const match = modules
    .flatMap((m) => [m, ...(m.children ?? [])])
    .sort((a, b) => b.route.length - a.route.length)
    .find((m) => new RegExp(`(^|/)${m.route}(/|$)`).test(path));
  return match ? match.route : '';
}
