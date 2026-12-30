import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import {
  ButtonComponent, DataTableComponent, DrawerComponent, FieldMessageComponent, MetricCardComponent,
  ModalService, PageComponent, PageHeaderComponent, PaginationComponent,
  SearchToolbarComponent, SectionCardComponent, StatusBadgeComponent, TabsComponent,
  tabParam,
} from '@khalilrebhiitec/daf360';
import type {
  BadgeOptions, BreadcrumbItem, ButtonOptions, DrawerConfig, FilterField, FilterResult,
  MetricCardOptions, MetricDelta, PageHeaderBadge, SearchToolbarFilterConfig,
  TabItem, TableColumn, TableConfig, TableRow, 
} from '@khalilrebhiitec/daf360';

import { SupplierService } from '../supplier.service';
import { SupplierDto, supplierTypeLabel } from '../supplier.model';
import {
  SUPPLIER_STATE_BADGE, SUPPLIER_STATE_LABEL, supplierCode, supplierState,
} from '../supplier-display';
import { fetchAllPages } from '../../../shared/fetch-all-pages.util';
import { PermissionDirective } from '../../../shared/permission.directive';
import { SupplierHistoryComponent } from './supplier-history.component';
import { CostService } from '../../cost/cost.service';
import {
  CostInvoiceDto, SupplierCostSummaryDto, SupplierLedgerDto, SupplierLedgerRowDto, localizedLabel,
} from '../../cost/cost.model';

/**
 * Distinct cost categories of these invoices' lines for a filter: `value` stays the FRENCH
 * label — the filters compare it with `costCategoryLabel` — while the shown label follows
 * the UI language (English name from the admin lists when there is one).
 */
function categoryFilterOptions(invoices: CostInvoiceDto[], lang: string | null | undefined): { value: string; label: string }[] {
  const byFr = new Map<string, string>();
  for (const l of invoices.flatMap(inv => inv.lines ?? [])) {
    if (l.costCategoryLabel && !byFr.has(l.costCategoryLabel)) {
      byFr.set(l.costCategoryLabel, localizedLabel(l.costCategoryLabel, l.costCategoryLabelEn, lang)!);
    }
  }
  return [...byFr].map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** true when at least one line of the invoice carries this (French) category label. */
function invoiceHasCategory(inv: CostInvoiceDto | undefined, category: string): boolean {
  return !!inv && (inv.lines ?? []).some(l => l.costCategoryLabel === category);
}
import { STATUS_BADGE_VARIANT, statusKey } from '../../cost/cost-display';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { ExportService } from '../../../core/export.service';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { costPeriod } from '../../cost/tabs/cost-invoice-display';
import { TableSort, delegatedSort, sortTableRows, tableTools, toTableSort } from '../../../shared/table-tools';
/**
 * Une ligne clé/valeur du panneau de détails. `label` est toujours une clé i18n.
 *
 * `ok` transforme la valeur en ÉTAT (point + texte) plutôt qu'en donnée — même
 * convention que `contratRows()` sur la fiche affaire : le texte reste la source,
 * le point n'est qu'un renfort, d'où son `aria-hidden` dans le gabarit.
 */
interface DetailField { label: string; value: string; ok?: boolean; }

/** Même forme que dans les fiches client et affaire, d'où les tuiles sont reprises. */
interface KpiTile {
  label:   string;
  value:   string;
  delta:   MetricDelta | null;
  options: MetricCardOptions;
}

/**
 * Deux onglets, et plus d'onglet « Informations » : identité, fiscal et bancaire
 * vivent désormais dans le panneau de gauche, comme sur la fiche affaire où la colonne
 * gauche porte TOUS les détails et la droite les données rattachées. Un onglet
 * « Informations » à côté d'un panneau qui dit la même chose était une redite.
 */
type SupplierTab = 'costs' | 'ledger';

/**
 * Taille des pages lues pour l'onglet Factures. TOUTES les pages sont chargées
 * (`fetchAllPages`) : l'onglet cherche, filtre, compte et exporte côté navigateur, et ne
 * voyait auparavant que les 200 premières factures.
 */
const SUPPLIER_COST_PAGE_SIZE = 200;

/** `YYYY-MM-DD` en heure LOCALE — `toISOString()` décalerait la journée d'un fuseau. */
function toIsoDay(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Fiche fournisseur — `/finance/suppliers/:id`.
 *
 * Elle remplace le panneau de droite du panneau scindé de la liste. Ce n'est pas qu'un
 * déplacement : la fiche y était coincée dans un tiers de largeur, n'avait pas d'URL —
 * donc pas de partage ni de rafraîchissement possible — et disparaissait dès qu'on
 * paginait. Elle suit maintenant le squelette des fiches facture, client et
 * recouvrement : deux colonnes, la gauche sticky, en **flex inline** (le `styles.css`
 * d'un remote ne contient que les classes que Tailwind a déjà vues).
 *
 * Ce qui a disparu au passage : les bordures et fonds en `rgba()` en dur, le vert
 * `#006b58` répété six fois, et les `<button class="decision-btn">` maison.
 */
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';

/** Guide de la page — `target` = un `data-guide` du gabarit, `tab` = l'onglet à ouvrir. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.SUPPLIER_DETAIL.${key}_TITLE`, textKey: `GUIDE.SUPPLIER_DETAIL.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'store'),
  step('HEADER', 'label', 'supplier-header'),
  step('IDENTITY', 'badge', 'supplier-identity'),
  step('ACTIONS', 'bolt', 'supplier-actions'),
  step('DEACTIVATE', 'block', 'supplier-actions'),
  step('KPIS', 'monitoring', 'supplier-kpis'),
  step('TABS', 'tab', 'supplier-tabs'),
  step('COSTS', 'receipt_long', 'supplier-panel', 'costs'),
  step('LEDGER', 'account_balance_wallet', 'supplier-panel', 'ledger'),
  step('END', 'help'),
];

@Component({
  selector: 'app-supplier-detail',
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, PermissionDirective,
    PageComponent, PageHeaderComponent, SectionCardComponent, MetricCardComponent,
    TabsComponent, DataTableComponent, ButtonComponent, FieldMessageComponent,
    StatusBadgeComponent, SearchToolbarComponent, PaginationComponent,
    PageGuideComponent, DrawerComponent, SupplierHistoryComponent,
  ],
  // Conversion du P&L : chaque facture au taux moyen du mois de sa période comptable (comme la
  // page coûts, voir MonthlyCurrencyRateService) ; le total TTC est converti par le serveur.
  providers: [DisplayCurrencyPipe, { provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  host: { class: 'block' },
  templateUrl: './supplier-detail.component.html',
  /*
   * Styles de COMPOSANT et non classes utilitaires, repris de la fiche affaire pour
   * les mêmes deux raisons :
   *
   * 1. la maquette demande des tailles que l'échelle de la lib ne porte pas (9 px pour
   *    les micro-libellés, 12,5 px pour les valeurs) et un interlettrage précis ;
   * 2. les écrire en classes Tailwind arbitraires (`text-[12.5px]`, `tracking-[.14em]`)
   *    les ferait dépendre du scan de l'app CONSOMMATRICE — le piège du remote (voir
   *    l'encadré du gabarit). Les styles de composant, eux, sont compilés avec le
   *    composant et voyagent avec lui.
   *
   * C'est aussi ce qui permet la GRILLE ci-dessous : le gabarit n'a plus à mettre son
   * flex en style en ligne pour survivre au styles.css du remote.
   */
  styles: [`
    /* ── Les deux colonnes ─────────────────────────────────────────────────── */
    .detail-split {
      display:     flex;
      flex-wrap:   wrap;
      gap:         2rem;
      align-items: flex-start;
    }

    /* Bornée en dur : au-delà de 420 px le panneau d'informations n'a plus rien à
       faire de la largeur, autant la rendre aux tableaux. */
    .detail-aside {
      flex:      0 1 30%;
      min-width: 320px;
      max-width: 420px;
    }

    .detail-main {
      flex:           1 1 480px;
      min-width:      0;
      display:        flex;
      flex-direction: column;
      gap:            1.5rem;
    }

    /* Une GRILLE, pas un flex-wrap : les quatre indicateurs passent de 4 à 3 puis 2
       colonnes ÉGALES, jamais une orpheline pleine largeur. */
    .kpi-row {
      display:             grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap:                 1.5rem;
      align-items:         stretch;
    }

    /* min-width:0 : un montant large ne doit pas pousser sa cellule au-delà de son
       1fr — c'est ce qui fait déborder une grille. */
    .kpi-cell {
      display:        flex;
      flex-direction: column;
      min-width:      0;
      min-height:     118px;
    }

    @media (max-width: 1400px) {
      .detail-split { gap: 1.5rem; }
      .detail-aside { min-width: 300px; max-width: 360px; }
    }

    /* Sous ~1150 px il n'y a plus de place pour deux colonnes : le panneau passe
       pleine largeur et son sticky n'a plus de sens (il serait collé en haut devant
       le contenu qu'on lit). */
    @media (max-width: 1150px) {
      .detail-aside {
        flex:      1 1 100%;
        max-width: none;
        min-width: 0;
      }
      .detail-aside > div { position: static !important; }
    }

    @media (max-width: 640px) {
      .kpi-row { gap: 1rem; }
    }

    /* ══ PANNEAU DE DÉTAILS (colonne gauche) ════════════════════════════════
       Mêmes classes et mêmes valeurs que la fiche affaire : les deux panneaux
       doivent se lire pareil. Toutes les couleurs viennent des jetons de la lib,
       avec un repli en dur si la feuille de la lib n'est pas encore chargée.
       ═════════════════════════════════════════════════════════════════════ */

    .dp {
      display:        flex;
      flex-direction: column;
      gap:            12px;
    }

    /* La SURFACE (fond, bordure, rayon, survol) vient de daf-section-card, comme
       toutes les autres cartes de la page — ce conteneur ne fait que la colonne de
       blocs et leurs séparateurs. */
    .dp-card {
      display:        flex;
      flex-direction: column;
    }

    .dp-block {
      display:        flex;
      flex-direction: column;
      gap:            8px;
      padding:        14px 16px;
    }

    .dp-block__head {
      display:         flex;
      align-items:     center;
      justify-content: space-between;
      gap:             8px;
    }

    /* LE style de libellé du panneau — il n'y en a pas d'autre. Toute autre taille
       ou graisse pour un libellé de section rouvrirait la hiérarchie floue que
       cette refonte supprime. */
    .dp-label {
      margin:         0;
      font-size:      9px;
      font-weight:    700;
      letter-spacing: .14em;
      text-transform: uppercase;
      color:          var(--color-on-surface-variant, #44474c);
    }

    /* 1 px = séparateur interne ; 2 px = séparateur de section majeure. C'est le
       trait qui porte le groupement, pas le blanc : dans 320 px de large, doubler
       les marges pour séparer coûte un écran de haut. */
    .dp-rule {
      height:     1px;
      background: var(--color-outline-variant, #c5c6cd);
      opacity:    .55;
    }
    .dp-rule--major { height: 2px; opacity: .4; }

    .dp-rows { margin: 0; }

    .dp-row {
      display:         flex;
      align-items:     baseline;
      justify-content: space-between;
      gap:             12px;
      padding:         6px 0;
      border-bottom:   1px solid var(--color-outline-variant, #c5c6cd);
    }
    /* Le filet de la dernière ligne doublerait le séparateur de section juste en
       dessous. */
    .dp-row--last { border-bottom: 0; padding-bottom: 0; }

    .dp-row__key {
      margin:    0;
      font-size: 12px;
      color:     var(--color-on-surface-variant, #44474c);
    }
    .dp-row__val {
      margin:      0;
      font-size:   12.5px;
      font-weight: 600;
      color:       var(--color-on-surface, #191c1e);
      text-align:  right;
    }

    /* État plutôt que valeur : le texte reste la source, le point n'est qu'un
       renfort — d'où aria-hidden sur le point dans le gabarit. */
    .dp-flag {
      display:     inline-flex;
      align-items: center;
      gap:         6px;
      font-weight: 600;
      color:       var(--color-on-surface-variant, #44474c);
    }
    .dp-flag__dot {
      width:         6px;
      height:        6px;
      border-radius: 50%;
      background:    var(--color-outline, #75777d);
      flex-shrink:   0;
    }
    .dp-flag--ok               { color: var(--color-tertiary, #00c1ad); }
    .dp-flag--ok .dp-flag__dot { background: var(--color-tertiary, #00c1ad); }

    /* L'IBAN : une seule valeur, en chiffres, qu'on lit caractère par caractère pour
       la comparer à un relevé — d'où la tabulaire et la coupure autorisée. */
    .dp-iban {
      margin:      0;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size:   12.5px;
      font-weight: 600;
      color:       var(--color-on-surface, #191c1e);
      word-break:  break-all;
    }
  `],
})
export class SupplierDetailComponent implements OnInit {

  readonly guideSteps = GUIDE_STEPS;

  /** L'onglet de l'utilisateur, rendu à la fermeture du guide (qui ouvre ceux qu'il explique). */
  private tabBeforeGuide: string | null = null;

  onGuideTab(tab: string): void {
    this.tabBeforeGuide ??= this.activeTab();
    this.activeTab.set(tab as never);
  }

  onGuideClosed(): void {
    if (this.tabBeforeGuide) this.activeTab.set(this.tabBeforeGuide as never);
    this.tabBeforeGuide = null;
  }
  private readonly svc       = inject(SupplierService);
  private readonly costSvc   = inject(CostService);
  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);
  private readonly currencyContext = inject(CurrencyContextService);
  /** Export Excel en cours (factures ou relevé) — grise les boutons d'export. */
  readonly exporting = signal(false);
  private readonly modals    = inject(ModalService);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly displayCurrency = inject(CurrencyDisplayService);
  private summaryCurrencyAsked: string | null = null;
  /** Total TTC converti côté serveur : changer de devise le redemande. */
  private readonly reloadSummaryOnCurrency = effect(() => {
    const cur = this.displayCurrency.selectedCurrency();
    if (this.summaryCurrencyAsked === null || cur === this.summaryCurrencyAsked) return;
    untracked(() => {
      const sup = this.supplier();
      if (!sup?.paysId) return;
      const asked = this.askSummaryCurrency();
      this.costSvc.getCostInvoicesBySupplier(sup.paysId, asked).subscribe(summaries => {
        if (asked !== this.summaryCurrencyAsked || this.supplier()?.id !== sup.id) return;
        this.summary.set(summaries.find(x => x.supplierId === sup.id) ?? null);
      });
    });
  });

  /** Devise d'affichage demandée au serveur pour le total (la dernière demandée fait foi). */
  private askSummaryCurrency(): string {
    this.summaryCurrencyAsked = this.displayCurrency.selectedCurrency();
    return this.summaryCurrencyAsked;
  }

  /**
   * Lu sur `paramMap` plutôt que par `input()` lié à la route : ce remote est monté par
   * le routeur du shell, et `withComponentInputBinding()` est une option du *routeur
   * hôte*. Le paramètre d'URL, lui, est toujours là.
   */
  private readonly supplierId = Number(this.route.snapshot.paramMap.get('id'));

  supplier    = signal<SupplierDto | null>(null);
  loading     = signal(true);
  error       = signal<string | null>(null);
  actionError = signal<string | null>(null);

  isDeactivating = signal(false);

  /** Panneau « Activité » : création, modifications (IBAN compris), désactivation. */
  readonly activityLogOpen = signal(false);
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('SUPPLIERS.DETAIL.ACTIONS.ACTIVITY_TITLE'),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('SUPPLIERS.DETAIL.ACTIONS.ACTIVITY'),
      showToggle: false,
    };
  });

  // ═══ Volet financier ══════════════════════════════════════════════════════
  //
  // La fiche ne montrait que l'identité, l'IBAN et le fiscal : on ne pouvait pas
  // savoir, depuis le référentiel, ce qu'on avait dépensé chez un fournisseur. Ces
  // trois jeux de données viennent du module coûts, qui les expose déjà — c'est la
  // fiche qui n'allait pas les chercher.
  //
  // `paysId` vient du FOURNISSEUR et non de l'utilisateur connecté : on consulte
  // parfois un fournisseur rattaché à une autre entité, et prendre le pays du lecteur
  // afficherait alors zéro ligne sans dire pourquoi.
  summary   = signal<SupplierCostSummaryDto | null>(null);
  /** Les factures de coût du fournisseur (V93 — une facture porte une ou plusieurs lignes). */
  costInvoices = signal<CostInvoiceDto[]>([]);
  ledger    = signal<SupplierLedgerDto | null>(null);
  /** Le volet financier charge après la fiche : il ne doit pas retarder l'identité. */
  loadingFinance = signal(false);

  /**
   * `tabParam` et non un `signal` nu : l'onglet actif vit dans l'URL (`?tab=`), donc
   * un lien vers le relevé d'un fournisseur s'envoie et survit à un rafraîchissement
   * — c'est ce que font déjà les fiches client et ligne de coût.
   */
  activeTab = tabParam<SupplierTab>(
    computed(() => this.tabs().map(t => t.id as SupplierTab)), 'costs');

  // ═══ En-tête ══════════════════════════════════════════════════════════════

  readonly headerSubtitle = computed(() => {
    const s = this.supplier();
    if (!s) return '';
    return [supplierCode(s), s.paysLabel].filter(Boolean).join(' · ');
  });

  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    const s = this.supplier();
    if (!s) return [];
    this.translate.currentLang();
    const state = supplierState(s);
    return [{
      label:   this.translate.instant(SUPPLIER_STATE_LABEL[state]),
      variant: SUPPLIER_STATE_BADGE[state],
      dot:     true,
    }];
  });

  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();
    // Dernier fil = onglet daf-tabs actif ; le nom (sans lien → bouton de la lib) ramène au
    // premier onglet via onCrumb.
    const tab = this.tabs().find(t => t.id === this.activeTab());
    return [
      { label: this.translate.instant('SUPPLIERS.DETAIL.BACK'), link: ['..'] },
      { label: this.supplier()?.name ?? '—' },
      ...(tab ? [{ label: tab.label }] : []),
    ];
  });

  onCrumb(crumb: BreadcrumbItem): void {
    const first = this.tabs()[0]?.id as SupplierTab | undefined;
    if (!crumb.link && first) this.activeTab.set(first);
  }

  // ═══ Contenu ══════════════════════════════════════════════════════════════

  readonly identityFields = computed<DetailField[]>(() => {
    const s = this.supplier();
    if (!s) return [];
    return [
      { label: 'SUPPLIERS.DETAIL.INFO.CODE',       value: supplierCode(s) },
      { label: 'SUPPLIERS.DETAIL.INFO.COUNTRY',    value: s.paysLabel ?? '—' },
      { label: 'SUPPLIERS.DETAIL.INFO.TYPE',       value: supplierTypeLabel(s, this.translate.currentLang()) ?? '—' },
      { label: 'SUPPLIERS.DETAIL.INFO.CREATED_AT', value: this.formatDate(s.createdAt) },
    ];
  });

  /**
   * Fiscal ET bancaire portés en ÉTATS et non en simples valeurs (`ok`) : sans n° de
   * TVA on ne peut pas déclarer, sans IBAN on ne peut pas payer. Un « — » disait
   * seulement « vide » ; ici la ligne dit ce qui manque, du même point coloré que
   * « Budget validé » sur la fiche affaire.
   */
  readonly fiscalFields = computed<DetailField[]>(() => {
    this.translate.currentLang();
    const s = this.supplier();
    if (!s) return [];
    const missing = this.translate.instant('SUPPLIERS.DETAIL.INFO.MISSING');
    return [
      { label: 'SUPPLIERS.DETAIL.INFO.TVA',
        value: s.numeroTva ?? missing, ok: !!s.numeroTva },
      { label: 'SUPPLIERS.DETAIL.INFO.TAX_ID',
        value: s.taxId ?? missing,     ok: !!s.taxId },
    ];
  });

  readonly ibanDisplay = computed(() => this.supplier()?.iban ?? null);

  // ═══ Centre d'actions ═════════════════════════════════════════════════════
  //
  // Trois niveaux, trois traitements visuels — repris de la fiche affaire, où cinq
  // `daf-button` de même taille ne disaient pas par où commencer. La hiérarchie vient
  // des échelons de la lib (`lg` contre `sm`), pas de balisage maison :
  //
  //   1. l'action principale, celle pour laquelle on ouvre la fiche d'un fournisseur :
  //      lui rattacher une dépense ;
  //   2. les deux actions opérationnelles, à largeurs égales sur une ligne ;
  //   3. la rangée de pied — ce qu'on cherche quand on le cherche, pas ce qu'on propose.

  readonly newCostLineOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return {
      variant:   'primary',
      size:      'lg',
      fullWidth: true,
      iconStart: 'add',
      iconEnd:   'arrow_forward',
      label:     this.translate.instant('SUPPLIERS.DETAIL.ACTIONS.NEW_COST_LINE'),
    };
  });

  readonly editButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return {
      variant:   'secondary',
      size:      'sm',
      fullWidth: true,
      iconStart: 'edit_note',
      label:     this.translate.instant('SUPPLIERS.DETAIL.ACTIONS.EDIT'),
    };
  });

  readonly costViewButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return {
      variant:   'secondary',
      size:      'sm',
      fullWidth: true,
      iconStart: 'receipt_long',
      label:     this.translate.instant('SUPPLIERS.DETAIL.ACTIONS.COST_VIEW'),
    };
  });

  /**
   * La pastille de statut de la rangée de pied. Toujours HORS bouton, contrairement à
   * la fiche affaire où le statut ouvre une modale de transition : un fournisseur n'a
   * que deux états et **aucun endpoint ne le réactive**, donc il n'existe aucune
   * transition à proposer. Un bouton désactivé qui montre une donnée utile invite au
   * clic pour rien.
   */
  readonly statusChipLabel = computed(() => {
    this.translate.currentLang();
    const s = this.supplier();
    return s ? this.translate.instant(SUPPLIER_STATE_LABEL[supplierState(s)]) : '';
  });

  readonly statusChipOptions = computed<BadgeOptions>(() => {
    const s = this.supplier();
    return {
      variant: s ? SUPPLIER_STATE_BADGE[supplierState(s)] : 'neutral',
      dot:     true,
      size:    'sm',
    };
  });

  // ═══ Indicateurs ══════════════════════════════════════════════════════════
  //
  // Quatre tuiles, comme les fiches client et affaire. Les deux premières décrivent
  // l'engagement (ce qu'on a commandé), les deux dernières le règlement (ce qu'on a
  // payé et ce qui reste dû) — c'est la distinction que porte tout le module coûts.

  readonly kpiTiles = computed<KpiTile[]>(() => {
    this.translate.currentLang();
    const s = this.summary();
    const rows = this.ledger()?.rows ?? [];
    // Le solde courant est celui de la DERNIÈRE écriture : le back tient un solde
    // progressif, la dernière ligne porte donc la position actuelle du compte.
    const last = rows.length ? rows[rows.length - 1] : null;
    const due  = last?.soldeCrediteur ?? null;   // ce qu'on doit encore
    const over = last?.soldeDebiteur  ?? null;   // ce qu'on a payé en trop

    return [
      {
        label: 'SUPPLIERS.DETAIL.KPI.LINES',
        value: String(s?.invoiceCount ?? 0),
        delta: null,
        options: { icon: 'receipt_long', iconColor: 'text-primary', iconBg: 'bg-primary/10' },
      },
      {
        // TTC, comme la carte fournisseur de la page coûts et la tuile de la fiche
        // ligne de coût : les trois doivent s'accorder sur le total d'un fournisseur.
        label: 'SUPPLIERS.DETAIL.KPI.TOTAL_TTC',
        value: this.currency.transform(s?.totalGrossEur ?? 0, s?.currency ?? 'EUR', undefined, !!s?.fxApproximate),
        delta: null,
        options: { icon: 'euro', iconColor: 'text-teal', iconBg: 'bg-teal/10' },
      },
      {
        label: 'SUPPLIERS.DETAIL.KPI.REGLEMENTS',
        // Relevé classique (V116) : seules les écritures REGLEMENT sont des paiements.
        value: String(rows.filter(r => r.kind === 'REGLEMENT').length),
        delta: null,
        options: { icon: 'payments', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' },
      },
      {
        label: over != null ? 'SUPPLIERS.DETAIL.KPI.OVERPAID' : 'SUPPLIERS.DETAIL.KPI.BALANCE',
        value: this.fmtAmount(over ?? due ?? 0),
        delta: null,
        options: {
          icon: 'account_balance_wallet',
          iconColor: over != null ? 'text-warning' : 'text-on-surface-variant',
          iconBg:    over != null ? 'bg-warning/10' : 'bg-surface-container',
        },
      },
    ];
  });

  // ═══ Onglets ══════════════════════════════════════════════════════════════

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'costs',  label: this.translate.instant('SUPPLIERS.DETAIL.TABS.COSTS'),
        count: this.costInvoices().length || null },
      { id: 'ledger', label: this.translate.instant('SUPPLIERS.DETAIL.TABS.LEDGER'),
        count: (this.ledger()?.rows ?? []).length || null },
    ];
  });

  // ═══ Barre d'outils des deux onglets ══════════════════════════════════════
  //
  // Recherche, filtre et export, comme les onglets « TS », « Factures » et
  // « Paiements » de la fiche affaire — même `daf-search-toolbar`, même action
  // d'export à droite, même `asFilterValue()` pour lire le panneau.
  //
  // Tout se fait CÔTÉ CLIENT : les deux jeux de données sont chargés en entier (toutes
  // les pages des factures, cf. SUPPLIER_COST_PAGE_SIZE ; le relevé en un appel), donc
  // recherche, filtres, compteurs et export portent sur toutes les lignes.

  costSearch = signal('');
  costStatus = signal<string[]>([]);
  /** Catégories de coût (`costCategoryLabel` d'au moins une ligne de la facture) — vide = toutes. */
  costCategory = signal<string[]>([]);
  /** Devises de la facture (`currency`) — vide = toutes. */
  costCurrency = signal<string[]>([]);
  /** Période sur `invoiceDate` — 1 date = une journée, 2 dates = bornes incluses. */
  costPeriod   = signal<Date[] | null>(null);
  costPage     = signal(0);
  costPageSize = signal(10);

  ledgerSearch = signal('');
  ledgerType   = signal('');
  /** Période sur la date du règlement — 1 date = une journée, 2 dates = bornes incluses. */
  ledgerPeriod   = signal<Date[] | null>(null);
  /** Factures de coût d'origine de l'écriture (`costInvoiceId`, en chaîne) — vide = toutes. */
  ledgerInvoice  = signal<string[]>([]);
  /** Catégories des lignes de la facture d'origine, résolues via `costInvoices()` — vide = toutes. */
  ledgerCategory = signal<string[]>([]);
  ledgerPage     = signal(0);
  ledgerPageSize = signal(10);

  /**
   * Un seul `filterConfig` pour les deux panneaux (le gabarit le partage) : les noms de
   * champs sont donc uniques d'un onglet à l'autre, et chaque panneau ne sème que les
   * clés de ses propres champs (`daf-filter` ignore les autres).
   */
  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const one = (v: string) => (v ? [v] : []);
    return {
      title:        t('SUPPLIERS.DETAIL.TOOLBAR.FILTERS'),
      applyLabel:   t('SUPPLIERS.DETAIL.TOOLBAR.APPLY'),
      cancelLabel:  t('SUPPLIERS.DETAIL.TOOLBAR.CANCEL'),
      resetLabel:   t('SUPPLIERS.DETAIL.TOOLBAR.RESET'),
      triggerLabel: t('SUPPLIERS.DETAIL.TOOLBAR.FILTERS'),
      initialValues: {
        status:         this.costStatus(),
        costCategory:   this.costCategory(),
        costCurrency:   this.costCurrency(),
        costPeriod:     this.costPeriod(),
        // Crédit / débit : deux valeurs, les deux cochées = aucun filtre — reste un choix unique.
        type:           one(this.ledgerType()),
        ledgerPeriod:   this.ledgerPeriod(),
        ledgerInvoice:  this.ledgerInvoice(),
        ledgerCategory: this.ledgerCategory(),
      },
    };
  });

  /** `transactionDate` ou date de règlement — les 10 premiers caractères suffisent (ISO). */
  private inPeriod(isoDate: string | null, period: Date[] | null): boolean {
    if (!period || period.length === 0) return true;
    if (!isoDate) return false;
    const day  = isoDate.slice(0, 10);
    const from = toIsoDay(period[0]);
    const to   = toIsoDay(period[period.length - 1]);
    return day >= from && day <= to;
  }

  /** `costInvoiceId` → facture chargée, pour nommer et catégoriser les écritures du relevé. */
  private readonly costInvoiceById = computed(() =>
    new Map(this.costInvoices().map(inv => [inv.id, inv] as const)));

  /**
   * Les statuts RÉELLEMENT présents, pas la liste des huit statuts possibles : proposer
   * « Rejetée » à qui n'a que des factures approuvées offre un filtre qui ne peut que
   * vider le tableau. Même construction que `tsFilterFields()` sur la fiche affaire.
   */
  readonly costFilterFields = computed<FilterField[]>(() => {
    const lang  = this.translate.currentLang();
    const invoices = this.costInvoices();
    const distinct = (values: (string | null | undefined)[]) =>
      [...new Set(values.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
    return [
      {
        name:    'status',
        label:   this.translate.instant('SUPPLIERS.DETAIL.COSTS.COL_STATUS'),
        type:    'multiselect',
        options: [...new Set(invoices.map(inv => inv.status))].sort()
          .map(value => ({ value, label: this.translate.instant(statusKey(value)) })),
      },
      {
        name:       'costCategory',
        label:      this.translate.instant('COST.LINES.CATEGORY_FILTER_LABEL'),
        type:       'multiselect',
        searchable: true,
        options:    categoryFilterOptions(invoices, lang),
      },
      {
        name:    'costCurrency',
        label:   this.translate.instant('SUPPLIERS.DETAIL.EXPORT.CURRENCY'),
        type:    'multiselect',
        options: distinct(invoices.map(inv => inv.currency)).map(v => ({ value: v, label: v })),
      },
      {
        name:  'costPeriod',
        label: this.translate.instant('COST.LINES.DATE_RANGE_FILTER_LABEL'),
        type:  'daterange',
      },
    ];
  });

  /**
   * Le mouvement plutôt que le montant — relevé classique (V116, SupplierLedgerService) :
   * les factures au crédit (ce qui est dû), les règlements au débit (ce qui est payé).
   */
  readonly ledgerFilterFields = computed<FilterField[]>(() => {
    const lang = this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const rows  = this.ledger()?.rows ?? [];
    const byId  = this.costInvoiceById();
    // Les factures réellement présentes dans le relevé, nommées par leur référence (et
    // leur n° fournisseur) quand la facture fait partie des 200 chargées, sinon par leur id.
    const invoiceOptions = [...new Set(rows.map(r => r.costInvoiceId))]
      .map(id => ({ value: String(id), label: this.invoiceName(id) }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const categories = categoryFilterOptions(
      rows.map(r => byId.get(r.costInvoiceId)).filter((inv): inv is CostInvoiceDto => !!inv), lang);
    return [
      {
        name:    'type',
        label:   t('SUPPLIERS.DETAIL.LEDGER.FILTER_TYPE'),
        type:    'select',
        options: [
          { value: 'CREDIT',  label: t('SUPPLIERS.DETAIL.LEDGER.TYPE_CREDIT') },
          { value: 'DEBIT',   label: t('SUPPLIERS.DETAIL.LEDGER.TYPE_DEBIT') },
        ],
      },
      {
        name:  'ledgerPeriod',
        label: t('COST.LINES.DATE_RANGE_FILTER_LABEL'),
        type:  'daterange',
      },
      {
        name:       'ledgerInvoice',
        label:      t('SUPPLIERS.DETAIL.LEDGER.FILTER_INVOICE'),
        type:       'multiselect',
        searchable: true,
        options:    invoiceOptions,
      },
      {
        name:       'ledgerCategory',
        label:      t('COST.LINES.CATEGORY_FILTER_LABEL'),
        type:       'multiselect',
        searchable: true,
        options:    categories,
      },
    ];
  });

  /** Le panneau renvoie `string | string[] | …` selon le type de champ. */
  asFilterValue(result: FilterResult, key: string): string {
    const v = result[key];
    if (Array.isArray(v)) return (v[0] as string) ?? '';
    return typeof v === 'string' ? v : '';
  }

  /** Valeurs d'un champ multi-sélection : tableau, valeur seule ou vide → liste de chaînes. */
  private many(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(x => String(x ?? '')).filter(Boolean);
    return v == null || v === '' ? [] : [String(v)];
  }

  onCostSearch(value: string): void   { this.costSearch.set(value);   this.costPage.set(0); }
  /** Un `daterange` émet `Date[]` (1 ou 2 dates) ; vide ou absent = pas de borne. */
  private asPeriod(result: FilterResult, key: string): Date[] | null {
    const v = result[key];
    return Array.isArray(v) && v.length ? (v as Date[]) : null;
  }

  onCostFilter(result: FilterResult): void {
    this.costStatus.set(this.many(result['status']));
    this.costCategory.set(this.many(result['costCategory']));
    this.costCurrency.set(this.many(result['costCurrency']));
    this.costPeriod.set(this.asPeriod(result, 'costPeriod'));
    this.costPage.set(0);
  }
  onCostFilterReset(): void {
    this.costStatus.set([]);
    this.costCategory.set([]);
    this.costCurrency.set([]);
    this.costPeriod.set(null);
    this.costPage.set(0);
  }

  onLedgerSearch(value: string): void { this.ledgerSearch.set(value); this.ledgerPage.set(0); }
  onLedgerFilter(result: FilterResult): void {
    this.ledgerType.set(this.asFilterValue(result, 'type'));
    this.ledgerPeriod.set(this.asPeriod(result, 'ledgerPeriod'));
    this.ledgerInvoice.set(this.many(result['ledgerInvoice']));
    this.ledgerCategory.set(this.many(result['ledgerCategory']));
    this.ledgerPage.set(0);
  }
  onLedgerFilterReset(): void {
    this.ledgerType.set('');
    this.ledgerPeriod.set(null);
    this.ledgerInvoice.set([]);
    this.ledgerCategory.set([]);
    this.ledgerPage.set(0);
  }


  // ═══ Onglet « Factures » ══════════════════════════════════════════════════

  /** La recherche couvre la référence, le n° de facture fournisseur et les libellés des lignes. */
  readonly filteredCostInvoices = computed<CostInvoiceDto[]>(() => {
    const q = this.costSearch().trim().toLowerCase();
    const status   = this.costStatus();
    const category = this.costCategory();
    const currency = this.costCurrency();
    const period   = this.costPeriod();
    return this.costInvoices().filter(inv =>
      (status.length   === 0 || status.includes(inv.status)) &&
      (category.length === 0 || category.some(c => invoiceHasCategory(inv, c))) &&
      (currency.length === 0 || currency.includes(inv.currency ?? '')) &&
      this.inPeriod(inv.invoiceDate, period) &&
      (!q || [inv.reference, inv.supplierInvoiceNumber, ...(inv.lines ?? []).map(l => l.label)]
        .filter(Boolean).join(' ').toLowerCase().includes(q)));
  });

  readonly costTotalPages = computed(() =>
    Math.ceil(this.filteredCostInvoices().length / this.costPageSize()));

  /**
   * Tri d'en-tête des deux onglets. Les listes sont paginées ici, côté client : le tri
   * porte sur tout le jeu filtré AVANT la découpe (`sortTableRows`), et les configs passent
   * `manualSort` pour que la lib ne retrie pas la seule page affichée.
   */
  readonly costSort   = signal<TableSort | null>(null);
  readonly ledgerSort = signal<TableSort | null>(null);

  onCostSort(event: Parameters<typeof toTableSort>[0]): void {
    this.costSort.set(toTableSort(event));
    this.costPage.set(0);
  }

  onLedgerSort(event: Parameters<typeof toTableSort>[0]): void {
    this.ledgerSort.set(toTableSort(event));
    this.ledgerPage.set(0);
  }

  /** La page `page` de `rows`, bornée : vider un filtre depuis la page 4 laisserait sinon
   *  un tableau vide alors qu'il reste des lignes. Les gestionnaires ci-dessus remettent
   *  déjà la page à 0 sur chaque changement, ceci protège le cas où les DONNÉES
   *  rétrécissent sous la page (une suppression, un rechargement). */
  private pageOf<T>(rows: T[], page: number, size: number): T[] {
    const p = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1));
    return rows.slice(p * size, p * size + size);
  }

  readonly costColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as CostInvoiceDto;
    return [
      { key: 'reference',     label: t('SUPPLIERS.DETAIL.COSTS.COL_REF'),               type: 'text', sortable: true },
      { key: 'supplierNo',    label: t('SUPPLIERS.DETAIL.COSTS.COL_SUPPLIER_INVOICE_NO'), type: 'text', sortable: true },
      { key: 'date',          label: t('SUPPLIERS.DETAIL.COSTS.COL_DATE'),              type: 'text', sortable: true,
        sortAccessor: row => src(row).invoiceDate },
      { key: 'lineCount',     label: t('SUPPLIERS.DETAIL.COSTS.COL_LINES'),             type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (src(row).lines ?? []).length },
      { key: 'net',           label: t('SUPPLIERS.DETAIL.COSTS.COL_NET'),               type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).netAmountLocal },
      { key: 'gross',         label: t('SUPPLIERS.DETAIL.COSTS.COL_GROSS'),             type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).grossAmountLocal },
      { key: 'status',        label: t('SUPPLIERS.DETAIL.COSTS.COL_STATUS'),            type: 'badge', sortable: true },
    ];
  });

  readonly costRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const all = this.filteredCostInvoices().map(inv => ({
      id:         inv.id,
      _source:    inv,
      reference:  inv.reference || '—',
      supplierNo: inv.supplierInvoiceNumber || '—',
      date:       this.formatDate(inv.invoiceDate),
      lineCount:  String((inv.lines ?? []).length),
      net:        this.currency.transform(inv.netAmountLocal, inv.currency || this.currencyContext.defaultCurrency() || 'EUR', costPeriod(inv)),
      gross:      this.currency.transform(inv.grossAmountLocal, inv.currency || this.currencyContext.defaultCurrency() || 'EUR', costPeriod(inv)),
      // Une colonne `badge` attend un objet `{ label, options }` — pas un libellé
      // plus un champ de variante à côté (cf. cost-lines-table-section).
      status: {
        label:   this.translate.instant(statusKey(inv.status)),
        options: { variant: STATUS_BADGE_VARIANT[inv.status] ?? 'neutral', dot: true, size: 'sm' },
      },
    }));
    return this.pageOf(sortTableRows(all, this.costColumns(), this.costSort()),
      this.costPage(), this.costPageSize());
  });

  readonly costConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   true,
      hoverable:    true,
      loading:      this.loadingFinance(),
      // « Aucune ligne » et « aucun résultat » ne veulent pas dire la même chose : le
      // second se corrige en vidant la recherche, le premier non.
      emptyMessage: this.translate.instant(this.costInvoices().length === 0
        ? 'SUPPLIERS.DETAIL.COSTS.EMPTY'
        : 'SUPPLIERS.DETAIL.TOOLBAR.NO_MATCH'),
      ...tableTools(this.translate),
      ...delegatedSort(untracked(this.costSort)),
    };
  });

  // ═══ Onglet « Règlement » ═════════════════════════════════════════════════
  //
  // Le même relevé que l'onglet Règlement de la fiche facture de coût, en lecture
  // seule : créer ou modifier un règlement se fait depuis la facture (un règlement par
  // facture depuis V93), pas depuis le référentiel fournisseur. Un clic sur une
  // écriture ouvre sa facture. Les six colonnes de détail fiscal restent là-bas — ici
  // on montre le mouvement de compte, pas la décomposition de TVA.

  /** Nom lisible d'une facture du relevé : référence (+ n° fournisseur), sinon son id. */
  private invoiceName(id: number): string {
    const inv = this.costInvoiceById().get(id);
    if (!inv) return '#' + id;
    const ref = inv.reference || ('#' + id);
    return inv.supplierInvoiceNumber ? ref + ' (' + inv.supplierInvoiceNumber + ')' : ref;
  }

  readonly ledgerColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Valeurs brutes : les montants sont formatés (« 1 240,500 ») et la date en jj/mm.
    const src = (row: TableRow) => row['_source'] as SupplierLedgerRowDto;
    return [
      { key: 'date',           label: t('SUPPLIERS.DETAIL.LEDGER.COL_DATE'),            type: 'text', sortable: true,
        sortAccessor: row => src(row).date },
      { key: 'kind',           label: t('SUPPLIERS.DETAIL.LEDGER.FILTER_TYPE'),         type: 'text', sortable: true },
      { key: 'invoice',        label: t('SUPPLIERS.DETAIL.LEDGER.COL_INVOICE'),         type: 'text', sortable: true },
      { key: 'label',          label: t('SUPPLIERS.DETAIL.LEDGER.COL_LABEL'),           type: 'text', sortable: true },
      { key: 'debit',          label: t('SUPPLIERS.DETAIL.LEDGER.COL_DEBIT'),           type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).debit },
      { key: 'credit',         label: t('SUPPLIERS.DETAIL.LEDGER.COL_CREDIT'),          type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).credit },
      { key: 'soldeDebiteur',  label: t('SUPPLIERS.DETAIL.LEDGER.COL_SOLDE_DEBITEUR'),  type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).soldeDebiteur },
      { key: 'soldeCrediteur', label: t('SUPPLIERS.DETAIL.LEDGER.COL_SOLDE_CREDITEUR'), type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).soldeCrediteur },
    ];
  });

  readonly filteredLedgerRows = computed(() => {
    const q = this.ledgerSearch().trim().toLowerCase();
    const type     = this.ledgerType();
    const period   = this.ledgerPeriod();
    const invoice  = this.ledgerInvoice();
    const category = this.ledgerCategory();
    const byId     = this.costInvoiceById();
    // Soldes calculés par le serveur dans l'ordre chronologique : seul l'affichage (et
    // l'export, qui suit l'écran) est inversé — l'écriture la plus récente en tête.
    return [...(this.ledger()?.rows ?? [])].reverse().filter(r => {
      if (!this.inPeriod(r.date, period)) return false;
      if (invoice.length && !invoice.includes(String(r.costInvoiceId))) return false;
      // Une écriture dont la facture n'est pas parmi les 200 chargées n'a pas de
      // catégorie connue : elle sort du résultat dès qu'une catégorie est demandée.
      if (category.length && !category.some(c => invoiceHasCategory(byId.get(r.costInvoiceId), c))) return false;
      const matchesType =
        !type ||
        (type === 'CREDIT' && r.kind === 'INVOICE') ||
        (type === 'DEBIT'  && r.kind === 'REGLEMENT');
      return matchesType && (!q || [r.label, this.invoiceName(r.costInvoiceId)]
        .filter(Boolean).join(' ').toLowerCase().includes(q));
    });
  });

  readonly ledgerTotalPages = computed(() =>
    Math.ceil(this.filteredLedgerRows().length / this.ledgerPageSize()));

  /**
   * `id` doit rester l'identifiant de l'ÉCRITURE et non l'index de la page : avec un
   * index, la première ligne de chaque page porterait `id: 0` et le suivi de `daf-data-table`
   * confondrait deux lignes différentes d'une page à l'autre. `rowId` est garanti par le
   * back sur chaque écriture (−id facture / id règlement, V116).
   */
  readonly ledgerRows = computed<TableRow[]>(() => {
    const t = (k: string) => this.translate.instant(k);
    const all = this.filteredLedgerRows().map(r => ({
      id:             r.rowId,
      _source:        r,
      date:           this.formatDate(r.date),
      kind:           t(r.kind === 'REGLEMENT' ? 'SUPPLIERS.DETAIL.LEDGER.KIND_REGLEMENT' : 'SUPPLIERS.DETAIL.LEDGER.KIND_INVOICE'),
      invoice:        this.invoiceName(r.costInvoiceId),
      label:          r.label ?? '—',
      debit:          this.fmtAmount(r.debit),
      credit:         this.fmtAmount(r.credit),
      soldeDebiteur:  this.fmtAmount(r.soldeDebiteur),
      soldeCrediteur: this.fmtAmount(r.soldeCrediteur),
    }));
    return this.pageOf(sortTableRows(all, this.ledgerColumns(), this.ledgerSort()),
      this.ledgerPage(), this.ledgerPageSize());
  });

  readonly ledgerConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   true,
      // Survol actif : une écriture ouvre sa facture de coût (rowClick).
      hoverable:    true,
      loading:      this.loadingFinance(),
      emptyMessage: this.translate.instant((this.ledger()?.rows ?? []).length === 0
        ? 'SUPPLIERS.DETAIL.LEDGER.EMPTY'
        : 'SUPPLIERS.DETAIL.TOOLBAR.NO_MATCH'),
      ...tableTools(this.translate),
      ...delegatedSort(untracked(this.ledgerSort)),
    };
  });

  /**
   * `SupplierLedgerRowDto` ne porte aucune devise — mêmes raisons et même formatage
   * que la fiche ligne de coût : un nombre nu, pas de passage par
   * `DisplayCurrencyPipe`, qui exige un code devise que ce DTO n'a pas.
   */
  private fmtAmount(v: number | null): string {
    if (v == null) return '—';
    return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(v);
  }

  // ═══ Export ═══════════════════════════════════════════════════════════════
  //
  // L'ensemble FILTRÉ, pas la page affichée : on exporte ce qu'on a demandé, pas ce
  // qui tient à l'écran. Fichiers générés par le backend (CostExportController) à
  // partir des ids de ces lignes — remplacent les anciens CSV faits ici. Le relevé est
  // le même export que sur la fiche d'une facture de coût (toutes les colonnes).

  exportCostInvoices(): void {
    const s = this.supplier();
    if (!s?.paysId) return;
    this.exportSvc.download(
      this.exportSvc.supplierInvoices(s.id, s.paysId, this.filteredCostInvoices().map(inv => inv.id)),
      `FOURNISSEUR_${supplierCode(s)}_FACTURES.xlsx`, this.exporting);
  }

  exportLedger(): void {
    const s = this.supplier();
    if (!s) return;
    this.exportSvc.download(
      this.exportSvc.supplierLedger(s.id, this.filteredLedgerRows().map(r => r.rowId)),
      `Releve_${supplierCode(s).replace(/[^A-Za-z0-9-]+/g, '_')}.xlsx`, this.exporting);
  }

  // ═══ Chargement ═══════════════════════════════════════════════════════════

  ngOnInit(): void {
    if (!this.supplierId) {
      this.loading.set(false);
      this.error.set(this.translate.instant('SUPPLIERS.DETAIL.LOAD_ERROR'));
      return;
    }
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc.getSupplier(this.supplierId).subscribe({
      next: s => {
        this.supplier.set(s);
        this.loading.set(false);
        this.loadFinance(s);
      },
      error: () => {
        this.error.set(this.translate.instant('SUPPLIERS.DETAIL.LOAD_ERROR'));
        this.loading.set(false);
      },
    });
  }

  /**
   * Le volet financier, en second temps et sans bloquer la fiche : l'identité est ce
   * qu'on vient lire, elle ne doit pas attendre trois appels au module coûts.
   *
   * Aucune erreur remontée à l'écran ici : les trois méthodes de `CostService`
   * utilisées rattrapent déjà leurs échecs et renvoient un résultat vide (`[]` /
   * `{ supplier: null, rows: [] }`). Un fournisseur sans dépense et un module coûts
   * injoignable se présentent donc de la même façon — c'est le compromis de ces
   * `catchError`, pas un oubli d'ici.
   */
  private loadFinance(s: SupplierDto): void {
    const paysId = s.paysId;
    if (!paysId) return;

    this.loadingFinance.set(true);
    forkJoin({
      summaries: this.costSvc.getCostInvoicesBySupplier(paysId, this.askSummaryCurrency()),
      invoices:  fetchAllPages<CostInvoiceDto>((page, size) =>
        this.costSvc.getCostInvoices({ paysId, supplierId: s.id, page, size }), SUPPLIER_COST_PAGE_SIZE),
      ledger:    this.costSvc.getLedgerForSupplier(s.id),
    }).subscribe({
      next: ({ summaries, invoices, ledger }) => {
        this.summary.set(summaries.find(x => x.supplierId === s.id) ?? null);
        this.costInvoices.set(invoices);
        this.ledger.set(ledger);
        this.loadingFinance.set(false);
      },
      error: () => this.loadingFinance.set(false),
    });
  }

  /**
   * La vue fournisseur du module coûts, qui porte ce que cette fiche ne fait que
   * résumer : les lignes avec leurs actions (soumettre, régler, éditer) et le relevé
   * complet avec sa décomposition fiscale.
   */
  goToCostView(): void {
    this.router.navigate(['/finance/cost/supplier', this.supplierId]);
  }

  /** `/finance/cost/:id` est la fiche de la FACTURE de coût depuis V93. */
  openInvoice(invoiceId: number | null | undefined): void {
    if (invoiceId == null) return;
    this.router.navigate(['/finance/cost', invoiceId]);
  }

  onCostRowClick(row: TableRow): void {
    this.openInvoice((row['_source'] as CostInvoiceDto | undefined)?.id);
  }

  onLedgerRowClick(row: TableRow): void {
    this.openInvoice((row['_source'] as SupplierLedgerRowDto | undefined)?.costInvoiceId);
  }

  /**
   * Le formulaire de création d'une facture de coût, fournisseur et pays préremplis via
   * les paramètres de requête — le même point d'entrée que le bouton de la vue
   * fournisseur du module coûts (`CostFormComponent.prefillFromQueryParams()`), pour
   * ne pas avoir à rechercher au clavier le fournisseur qu'on a sous les yeux.
   */
  goToNewCostLine(): void {
    const s = this.supplier();
    if (!s) return;
    this.router.navigate(['/finance/cost/new'], {
      queryParams: { paysId: s.paysId, supplierId: s.id },
    });
  }

  // ═══ Actions ══════════════════════════════════════════════════════════════

  /** `/finance/suppliers/:id/edit` — l'assistant de création en mode modification. */
  goToEdit(): void { this.router.navigate(['edit'], { relativeTo: this.route }); }

  openDeactivate(): void {
    const s = this.supplier();
    if (!s) return;
    this.actionError.set(null);
    this.modals.open({
      title:           this.translate.instant('SUPPLIERS.DETAIL.DEACTIVATE_TITLE'),
      // `icon` + le corps du message portent la gravité : `ModalButton.variant` ne
      // connaît que `primary` et `secondary`, il n'y a pas de bouton rouge en modale.
      icon:            'block',
      body:            this.translate.instant('SUPPLIERS.DETAIL.DEACTIVATE_MSG', { name: s.name }),
      size:            'sm',
      closeOnBackdrop: true,
      buttons: [
        { label: this.translate.instant('SUPPLIERS.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label:   this.translate.instant('SUPPLIERS.DETAIL.DEACTIVATE_CONFIRM'),
          variant: 'primary',
          icon:    'block',
          action:  r => { r.close(); this.confirmDeactivate(); },
        },
      ],
    });
  }

  /**
   * Après désactivation, retour à la liste : ni `GET /suppliers` ni `/search` ne
   * renvoient les inactifs, donc rester sur une fiche que la liste ne référence plus
   * n'apprendrait rien. Et il n'y a pas de réactivation — aucun endpoint ne remet
   * `isActive` à vrai.
   */
  confirmDeactivate(): void {
    this.isDeactivating.set(true);
    this.svc.deactivate(this.supplierId).subscribe({
      next: () => {
        this.isDeactivating.set(false);
        this.router.navigate(['..'], { relativeTo: this.route });
      },
      error: err => {
        this.isDeactivating.set(false);
        this.actionError.set(err?.error?.message
          ?? this.translate.instant('SUPPLIERS.DETAIL.ACTION_ERROR'));
      },
    });
  }

  formatDate(d: string | null): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString(
      this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR',
      { day: '2-digit', month: 'short', year: 'numeric' });
  }
}
