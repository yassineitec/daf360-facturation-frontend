import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { CountryPickerService } from '../../core/country-picker.service';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, MetricCardComponent, MetricCardOptions, MetricDelta, PageComponent, PageHeaderComponent, TabItem, TabsComponent, tabParam,
} from '@khalilrebhiitec/daf360';
import { catchError, of } from 'rxjs';
import { ClientService } from '../clients/client.service';
import { SousTraitantsTabComponent } from './tabs/sous-traitants-tab.component';
// Onglets masqués pour le moment (voir TAB_IDS) :
// import { OrdresStTabComponent } from './tabs/ordres-st-tab.component';
// import { CoutsAnalyseTabComponent } from './tabs/couts-analyse-tab.component';
// import { StSyntheseTabComponent } from './tabs/st-synthese-tab.component';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';
import { HeaderPaysService } from '../../core/header-pays.service';
import { CurrencyRateService } from '../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../core/monthly-currency-rate.service';
import { CurrencyDisplayService } from '../../core/currency-display.service';
import { ActivatedRoute, Router } from '@angular/router';
import { PermissionDirective } from '../../shared/permission.directive';
import { StExecutionService } from './st-execution.service';
import { fmtAmt, StSyntheseDto } from './subcontracting.model';

/** Une carte KPI au-dessus des onglets. */
interface StKpi { label: string; value: string; delta: MetricDelta | null; options: MetricCardOptions; }

type TabId = 'synthese' | 'st' | 'ordres' | 'analyse';
/** Masqués pour le moment (2026-12-14) : seuls les Sous-traitants sont affichés.
 *  Liste complète : ['synthese', 'st', 'ordres', 'analyse'] (défaut 'synthese'). */
const TAB_IDS: TabId[] = ['st' /* , 'synthese', 'ordres', 'analyse' */];

/** Guide de la page — `target` = un `data-guide` du gabarit, `tab` = l'onglet à ouvrir. */
const step = (key: string, icon: string, target?: string, tab?: TabId): GuideStep => ({
  icon, titleKey: `GUIDE.SUBCONTRACTING.${key}_TITLE`, textKey: `GUIDE.SUBCONTRACTING.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO',    'handshake'),
  // Barre d'onglets masquée pour le moment :
  // step('TABS',     'tab',        'sc-tabs',  'st'),
  // Même parcours que /finance/clients : nouveau, KPI, recherche, liste.
  step('NEW',      'person_add', 'sc-new'),
  step('KPIS',     'monitoring', 'sc-kpis'),
  step('TOOLBAR',  'search',     'sc-toolbar'),
  step('LIST',     'groups',     'sc-list'),
  // Plus d'étape « ENTITY » : le sélecteur d'entité est remplacé par le drapeau de la navbar.
  // Étapes des onglets masqués pour le moment :
  // step('ORDERS',   'assignment', 'sc-panel', 'ordres'),
  // step('COSTS',    'payments',   'sc-panel', 'ordres'),
  // step('ANALYSIS', 'bar_chart',  'sc-panel', 'analyse'),
  step('END',      'help'),
];

@Component({
  selector: 'app-subcontracting',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, MetricCardComponent, // TabsComponent : barre d'onglets masquée
    ButtonComponent, PermissionDirective,
    SousTraitantsTabComponent, PageGuideComponent,
    // Onglets masqués pour le moment : StSyntheseTabComponent, OrdresStTabComponent, CoutsAnalyseTabComponent,
  ],
  host: { class: 'block' },
  // Conversion du P&L pour les trois onglets : chaque coût au taux moyen de son mois, les totaux
  // convertis par le serveur (voir MonthlyCurrencyRateService).
  providers: [{ provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './subcontracting.component.html',
})
export class SubcontractingComponent {
  /** Sélecteur de pays : seulement les pays qui ont des sous-traitants ou des ordres de sous-traitance (liste complète rendue en quittant la page). */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    picker.restrictWhileAlive(this, picker.usedPays('subcontracting'), inject(DestroyRef));
  })();

  private readonly translate  = inject(TranslateService);

  /** Adossé au paramètre d'URL : voir tabParam. Survit au rechargement et au précédent. */
  activeTab      = tabParam<TabId>(TAB_IDS, 'st' /* défaut d'origine : 'synthese' */);

  /**
   * Le pays de l'utilisateur côté FINANCE (`/ref/me`) — et non celui du jeton, qui est un id
   * RH et ne désigne pas le même pays dans `pays_ref`.
   */
  private readonly ownPaysId = toSignal(
    inject(ClientService).getMyPays().pipe(catchError(() => of(null))),
    { initialValue: null },
  );

  /** Ids FINANCE de tous les drapeaux cochés (`178,63`) ; undefined = « Tous les pays ». */
  private readonly headerPaysList = inject(HeaderPaysService).paysList;

  /**
   * Les entités LISTÉES (onglet Sous-traitants) : tous les drapeaux cochés ; null = « Tous
   * les pays » (le serveur applique alors le périmètre du rôle).
   */
  readonly listPays = computed<string | null>(() => this.headerPaysList() ?? null);

  /**
   * L'entité d'un NOUVEAU sous-traitant (et des onglets qui n'en prennent qu'une) : un
   * seul pays — le drapeau s'il n'y en a qu'un ; sinon le pays de l'utilisateur s'il est
   * coché (ou si rien n'est coché), sinon le premier coché. Le sélecteur « Entité » de la
   * page est retiré — il démarrait sur le premier des 194 pays de `pays_ref`.
   */
  readonly selectedPaysId = computed<number | null>(() => {
    const ids = (this.listPays() ?? '').split(',').map(Number).filter(id => Number.isInteger(id) && id > 0);
    const own = this.ownPaysId() ?? null;
    if (ids.length === 1) return ids[0];
    if (!ids.length || (own != null && ids.includes(own))) return own;
    return ids[0];
  });

  /** Plus de requête propre à la page (la liste des pays servait le sélecteur retiré). */
  firstLoad = signal(false);

  readonly guideSteps = GUIDE_STEPS;

  /** L'onglet de l'utilisateur, rendu à la fermeture du guide (qui ouvre ceux qu'il explique). */
  private tabBeforeGuide: TabId | null = null;

  onGuideTab(tab: string): void {
    this.tabBeforeGuide ??= this.activeTab();
    this.activeTab.set(tab as TabId);
  }

  onGuideClosed(): void {
    if (this.tabBeforeGuide) this.activeTab.set(this.tabBeforeGuide);
    this.tabBeforeGuide = null;
  }

  private readonly router = inject(Router);
  private readonly route  = inject(ActivatedRoute);

  /** « Nouveau sous-traitant » : assistant subcontracting/new, dans l'entité de la page. */
  openNewSousTraitant(): void {
    const paysId = this.selectedPaysId();
    this.router.navigate(['new'], { relativeTo: this.route, queryParams: paysId != null ? { paysId } : {} });
  }

  // ── Cartes KPI : totaux de la synthèse (sous-traitants engagés), quel que soit l'onglet ──
  private readonly exec = inject(StExecutionService);
  private readonly displayCurrency = inject(CurrencyDisplayService);
  private readonly kpiData = signal<StSyntheseDto | null>(null);
  /** Réponses périmées ignorées (drapeaux / devise changés pendant un chargement). */
  private kpiSeq = 0;

  /** Rechargées quand les drapeaux ou la devise d'affichage changent. */
  private readonly kpiReload = effect(() => {
    const pays = this.listPays();
    const cur = this.displayCurrency.selectedCurrency();
    untracked(() => {
      const seq = ++this.kpiSeq;
      this.exec.synthese(pays, cur).subscribe({
        next: d => { if (seq === this.kpiSeq) this.kpiData.set(d); },
        error: () => { if (seq === this.kpiSeq) this.kpiData.set(null); },
      });
    });
  });

  /** Ids de la liste filtrée de l'onglet Sous-traitants (`null` = aucune recherche ni filtre). */
  readonly visibleStIds = signal<number[] | null>(null);

  /**
   * Synthèse affichée par les tuiles : celle du serveur sans recherche ni filtre ; sinon ses
   * seules lignes des sous-traitants de la liste filtrée, totaux refaits — les tuiles suivent
   * la liste au lieu de rester sur tout le périmètre.
   */
  private readonly shownSynthese = computed<StSyntheseDto | null>(() => {
    const d = this.kpiData();
    const ids = this.visibleStIds();
    if (!d || ids === null) return d;
    const keep = new Set(ids);
    const rows = d.sousTraitants.filter(r => keep.has(r.sousTraitantId));
    const sum = (k: 'budget' | 'valide' | 'paye' | 'resteAFacturer' | 'resteAPayer') =>
      rows.reduce((s, r) => s + (Number(r.montants?.[k]) || 0), 0);
    return {
      ...d,
      sousTraitants: rows,
      total: {
        budget: sum('budget'), valide: sum('valide'), paye: sum('paye'),
        resteAFacturer: sum('resteAFacturer'), resteAPayer: sum('resteAPayer'),
        pctAvancement: d.total.pctAvancement,
      },
    };
  });

  readonly kpis = computed<StKpi[]>(() => {
    this.translate.currentLang();
    const t = (key: string, p?: object) => this.translate.instant(`SUBCONTRACTING.KPI.${key}`, p);
    const d = this.shownSynthese();
    const cur = d?.currency ?? this.displayCurrency.selectedCurrency() ?? 'EUR';
    const tot = d?.total;
    const amt = (v: number | undefined) => (d ? (d.fxApproximate ? '≈ ' : '') + fmtAmt(v ?? 0, cur) : '—');
    return [
      { label: t('ENGAGED'), value: d ? String(d.sousTraitants.length) : '—',
        delta: null,
        options: { icon: 'groups', iconColor: 'text-primary', iconBg: 'bg-primary/10', help: t('ENGAGED_HELP') } },
      { label: t('BUDGET'), value: amt(tot?.budget), delta: null,
        options: { icon: 'account_balance_wallet', iconColor: 'text-primary', iconBg: 'bg-primary/10', help: t('BUDGET_HELP') } },
      { label: t('VALIDE'), value: amt(tot?.valide),
        delta: null,
        options: { icon: 'task_alt', iconColor: 'text-teal', iconBg: 'bg-teal/10', valueColor: 'text-primary', help: t('VALIDE_HELP') } },
      { label: t('PAYE'), value: amt(tot?.paye),
        delta: null,
        options: { icon: 'payments', iconColor: 'text-secondary', iconBg: 'bg-secondary/10', valueColor: 'text-secondary', help: t('PAYE_HELP') } },
      { label: t('RESTE_FACTURER'), value: amt(tot?.resteAFacturer), delta: null,
        options: { icon: 'pending_actions', iconColor: 'text-warning', iconBg: 'bg-warning/10', help: t('RESTE_FACTURER_HELP') } },
      { label: t('RESTE_PAYER'), value: amt(tot?.resteAPayer), delta: null,
        options: { icon: 'schedule', iconColor: 'text-error', iconBg: 'bg-error/10', help: t('RESTE_PAYER_HELP') } },
    ];
  });

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      // Masqués pour le moment (voir TAB_IDS) :
      // { id: 'synthese', label: t('SUBCONTRACTING.TABS.SYNTHESIS'),      icon: 'summarize'   },
      { id: 'st',      label: t('SUBCONTRACTING.TABS.SUBCONTRACTORS'), icon: 'groups'      },
      // { id: 'ordres',  label: t('SUBCONTRACTING.TABS.ORDERS'),         icon: 'assignment'  },
      // { id: 'analyse', label: t('SUBCONTRACTING.TABS.COST_ANALYSIS'),  icon: 'bar_chart'   },
    ];
  });


}
