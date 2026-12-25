import { DestroyRef } from '@angular/core';
import { CountryPickerService } from '../../../core/country-picker.service';
import { Component, OnInit, TemplateRef, inject, signal, computed, effect, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  selectSelectedCountryId,
  ButtonComponent, CardComponent, ChipGroupComponent, ChipOption, FieldMessageComponent, FilterField,
  FilterResult, FormFieldComponent, MetricCardOptions, ModalRef, ModalService,
  MultiDatePickerComponent, MultiDatePickerConfig, PageComponent, PageHeaderComponent,
  PaginationComponent, SearchToolbarComponent, SearchToolbarFilterConfig, SelectComponent,
  SelectOption, SortDirection, ToolbarToggleOption, DrawerComponent, DrawerConfig,
} from '@khalilrebhiitec/daf360';
import { EmployeeCostActivityComponent } from './employee-cost-activity.component';

import { AffaireService } from '../../affaires/affaire.service';
import { UserRefDto } from '../../affaires/affaire.model';
import { EmployeeCostService } from './employee-cost.service';
import {
  EmployeeCostDto, EmployeeCostDriverField, deriveEmployeeCostFields, latestCostFor, nextPeriodAfter,
} from './employee-cost.model';
import { displayName, formatAmount, formatDate } from './employee-cost-display';
import { EmployeeCostTableSectionComponent } from './employee-cost-table-section.component';
import { EmployeeCostCardsSectionComponent } from './employee-cost-cards-section.component';
import { FactListService } from '../../../core/fact-list.service';
import { ListValueDto, localizedLabel } from '../cost.model';
import { ClientService } from '../../clients/client.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { CurrencyDisplayService, SUPPORTED_CURRENCIES } from '../../../core/currency-display.service';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { EmployeeCostListStateService } from './employee-cost-list-state.service';
import { ExportService } from '../../../core/export.service';
import { injectHeaderRhPays } from '../../../core/header-rh-pays';

type ViewMode = 'list' | 'grid';

import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.EMPLOYEE_COSTS.${key}_TITLE`, textKey: `GUIDE.EMPLOYEE_COSTS.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'badge'),
  step('KPIS', 'monitoring', 'ec-kpis'),
  step('TOOLBAR', 'search', 'ec-toolbar'),
  step('LIST', 'grid_view', 'ec-list'),
  step('ACTIONS', 'bolt', 'ec-list'),
  step('ADD', 'add', 'ec-add'),
  step('EXPORT', 'download', 'ec-export'),
  step('END', 'help'),
];

@Component({
  selector: 'app-employee-cost',
  standalone: true,
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, ButtonComponent, CardComponent, ChipGroupComponent,
    FieldMessageComponent, FormFieldComponent, MultiDatePickerComponent, PageComponent, PageHeaderComponent,
    PaginationComponent, SearchToolbarComponent, SelectComponent, EmployeeCostTableSectionComponent,
    EmployeeCostCardsSectionComponent,
    PageGuideComponent, DrawerComponent, EmployeeCostActivityComponent,
  ],
  // Moyennes des tuiles dans la devise d'affichage au taux mensuel du mois en cours (taux du P&L,
  // voir MonthlyCurrencyRateService) : ce sont des coûts actuels.
  providers: [{ provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  // Barre de boutons sous la recherche : mêmes boutons segmentés que le planning des stages
  // (/rh/internships, vue Calendrier), redessinés à partir du balisage de daf-chip-group.
  styles: [`
    .seg-chips ::ng-deep .flex-wrap { gap: 2px !important; padding: 3px; border-radius: 10px; }
    .seg-chips ::ng-deep button {
      border: 1.5px solid transparent !important; border-radius: 8px !important; padding: 5px 12px !important; gap: 6px !important;
      background: transparent !important; box-shadow: none !important; font-size: 13px !important; font-weight: 500 !important;
      color: var(--color-on-surface-variant, #44474e) !important;
    }
    .seg-chips ::ng-deep button:hover { color: var(--color-on-surface, #1d2b3e) !important; }
    .seg-chips ::ng-deep button .material-symbols-outlined { display: none; }
    .seg-status ::ng-deep .flex-wrap { background: var(--color-surface-container-low, #f1f3f5); }
    .seg-status ::ng-deep button.bg-tertiary-container {
      background: #fff !important; font-weight: 600 !important; color: var(--color-on-surface, #1d2b3e) !important;
      border-color: var(--color-on-surface, #1d2b3e) !important;
    }

    /* ‹ mois › + « Aujourd'hui » : mêmes règles que le calendrier des stages. */
    .cal-nav { display: inline-flex; align-items: center; gap: 4px; padding: 3px;
      border: 1px solid var(--color-outline-variant, #c4c6cd); border-radius: 10px; background: #fff; }
    .cal-nav-btn { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px;
      border: 0; border-radius: 8px; background: transparent; cursor: pointer; color: var(--color-on-surface, #1d2b3e); }
    .cal-nav-btn:hover { background: var(--color-surface-container-low, #f3f4f6); }
    .cal-nav-btn .material-symbols-outlined { font-size: 20px; }
    .cal-nav-clear .material-symbols-outlined { font-size: 16px; }
    .cal-nav-month { min-width: 140px; margin: 0; text-align: center; font-size: 15px; font-weight: 700; color: var(--color-on-surface, #1d2b3e); }
    .cal-today-btn { height: 38px; padding: 0 14px; border-radius: 10px; cursor: pointer; background: #fff;
      border: 1px solid var(--color-outline-variant, #c4c6cd); font-size: 13px; font-weight: 600; color: var(--color-on-surface, #1d2b3e); }
    .cal-today-btn:hover { background: var(--color-surface-container-low, #f3f4f6); }
  `],
  templateUrl: './employee-cost.component.html',
})
export class EmployeeCostComponent implements OnInit {
  /** Sélecteur de pays : seulement les pays qui ont des collaborateurs avec un coût (liste complète rendue en quittant la page). */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    picker.restrictWhileAlive(this, picker.usedPays('employee-costs'), inject(DestroyRef));
  })();

  readonly guideSteps = GUIDE_STEPS;

  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(EmployeeCostTableSectionComponent);

  private readonly svc        = inject(EmployeeCostService);
  private readonly translate  = inject(TranslateService);
  private readonly exportSvc  = inject(ExportService);
  /** Export Excel en cours — état de chargement du bouton. */
  readonly exporting = signal(false);
  private readonly modals     = inject(ModalService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly listSvc    = inject(FactListService);
  private readonly clientSvc  = inject(ClientService);
  private readonly ratesSvc   = inject(CurrencyRateService);
  private readonly displaySvc = inject(CurrencyDisplayService);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly router     = inject(Router);

  rows          = signal<EmployeeCostDto[]>([]);
  isLoading     = signal(false);
  hasLoadedOnce = signal(false);
  serverError   = signal<string | null>(null);
  actionError   = signal<string | null>(null);

  /** Drives `daf-page`'s full-page skeleton — only ever true before the *first* load
   * resolves. A save/delete triggers `load()` again, and that reload must not blank
   * the page out from under someone who is mid-edit; `daf-data-table` /
   * `daf-entity-card`'s own (much smaller) skeletons cover that case instead, via
   * `isLoading()` passed straight to the active section below. */
  readonly firstLoad = computed(() => this.isLoading() && !this.hasLoadedOnce());

  searchText   = signal('');
  statusFilter = signal<'all' | 'current' | 'expired'>('all');
  costMin      = signal<number | null>(null);
  costMax      = signal<number | null>(null);
  /** Emails (en minuscules) des collaborateurs cochés — vide = tous. */
  employeeFilter = signal<string[]>([]);
  /** Mois choisi (« yyyy-MM ») : seuls les coûts valides à un moment de ce mois — null = tous les mois. */
  monthFilter    = signal<string | null>(null);
  /** Valeur passée aux boutons de statut — un nouveau tableau à chaque clic, pour que
   *  « Tous » recliqué (que daf-chip-group décoche) se réaffiche coché. */
  readonly statusChipSel = signal<string[]>(['all']);
  /** Plage `[début, fin]` émise par le `daterange` du panneau, ou null. */
  periodFilter   = signal<Date[] | null>(null);
  viewMode    = signal<ViewMode>('grid');

  page = signal(0);
  size = signal(25);

  /** Owned here, not inside the table section, so a sort reorders the FULL filtered
   * set before pagination slices it — sorting only the current page's 25 rows would
   * be wrong (see employee-cost-table-section.component.ts's class doc comment). */
  sortKey = signal<string | null>(null);
  sortDir = signal<SortDirection>(null);
  /** Graine de la flèche du tableau quand il est (re)créé (retour de la vue cartes). */
  readonly currentSort = computed(() => {
    const key = this.sortKey();
    const dir = this.sortDir();
    return key && dir ? { key, dir } : null;
  });

  private readonly listState = inject(EmployeeCostListStateService);

  /**
   * Chaque changement de filtre, de tri, de page ou de vue est mémorisé, pour que le
   * retour depuis l'historique d'un coût retrouve la liste telle qu'on l'a quittée. Le
   * premier passage a lieu après `ngOnInit`, donc après la restauration : il réécrit
   * l'état restauré, sans l'écraser par des valeurs vides.
   */
  private readonly persistState = effect(() => {
    this.listState.save({
      searchText:   this.searchText(),
      statusFilter: this.statusFilter(),
      costMin:      this.costMin(),
      costMax:      this.costMax(),
      employees:    this.employeeFilter(),
      month:        this.monthFilter(),
      period:       this.periodFilter(),
      viewMode:     this.viewMode(),
      sortKey:      this.sortKey(),
      sortDir:      this.sortDir(),
      page:         this.page(),
      size:         this.size(),
    });
  });

  /**
   * Avant le premier rendu : `daf-filter` ne lit `initialValues` qu'une fois, le panneau
   * doit donc naître avec les valeurs restaurées. Une page devenue hors limites est
   * ramenée sur la dernière par `load()`.
   */
  private restoreState(): void {
    const s = this.listState.restore();
    if (!s) return;
    this.searchText.set(s.searchText);
    this.statusFilter.set(s.statusFilter);
    this.statusChipSel.set([s.statusFilter]);
    this.costMin.set(s.costMin);
    this.costMax.set(s.costMax);
    this.employeeFilter.set(s.employees);
    this.monthFilter.set(s.month ?? null);
    this.periodFilter.set(s.period);
    this.viewMode.set(s.viewMode);
    this.sortKey.set(s.sortKey);
    this.sortDir.set(s.sortDir);
    this.page.set(s.page);
    this.size.set(s.size);
  }

  isSaving   = signal(false);
  saveError  = signal<string | null>(null);
  editingId  = signal<number | null>(null);

  private readonly formTpl = viewChild.required<TemplateRef<unknown>>('formTpl');
  private modalRef?: ModalRef;

  currencies = signal<ListValueDto[]>([]);

  /** Same reasoning as wizard-step-info.component.ts's own currencyOptions (show a real
   * backend-driven list when available, degrade to a known-good hardcoded set if the
   * configurable-list call fails or returns empty) — but the fallback labels here are bare
   * currency codes rather than the wizard's translated descriptions ("EUR — Euro"), since
   * a code alone is enough context in this drawer's compact currency field. The backend
   * labels follow the UI language (`currentLang()` read). The fallback set itself comes from
   * SUPPORTED_CURRENCIES (currency-display.service.ts) rather than its own copy, so it can't
   * drift out of date the way the old local TND/EUR/USD/MAD list had (missing EGP/SAR/AED). */
  readonly currencyOptions = computed<SelectOption[]>(() => {
    const lang = this.translate.currentLang();
    const list = this.currencies();
    if (list.length > 0) {
      return list.map(c => ({ value: c.code, label: `${c.code} — ${localizedLabel(c.labelFr, c.labelEn, lang) ?? c.code}` }));
    }
    return SUPPORTED_CURRENCIES.map(c => ({ value: c, label: c }));
  });

  /** `daf-multi-date-picker` travaille en `Date` ; le formulaire stocke l'ISO (yyyy-MM-dd)
   * qu'attend l'API, même pattern que expense-form.component.ts / wizard-step-planning
   * .component.ts — un champ `type: 'date'` retombait sur le calendrier natif du
   * navigateur, hors charte. */
  private toDate(iso: string | null | undefined): Date | null {
    if (!iso) return null;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d;
  }

  private toIso(v: Date | Date[] | null): string {
    const d = Array.isArray(v) ? v[0] : v;
    if (!d) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  get dateDebutValue(): Date | Date[] | null { return this.toDate(this.newRecord.dateDebut); }
  set dateDebutValue(v: Date | Date[] | null) { this.newRecord.dateDebut = this.toIso(v); }

  get dateFinValue(): Date | Date[] | null { return this.toDate(this.newRecord.dateFin); }
  set dateFinValue(v: Date | Date[] | null) { this.newRecord.dateFin = this.toIso(v); }

  readonly dateDebutConfig = computed<MultiDatePickerConfig>(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('COST.EMPLOYEE_COST.DATE_DEBUT'),
      selectionMode: 'single',
      required: true,
      allowPastDays: true,
      allowWeekends: true,
      fullWidth: true,
    };
  });

  readonly dateFinConfig = computed<MultiDatePickerConfig>(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('COST.EMPLOYEE_COST.DATE_FIN'),
      selectionMode: 'single',
      required: true,
      allowPastDays: true,
      allowWeekends: true,
      fullWidth: true,
    };
  });

  /** The drawer's employee picker. A signal of its own, not a `newRecord` field like
   * the rest of the form — `userOptions` below needs to react to it (to keep an
   * edited row's email selectable even when it's missing from `users()`, see the
   * fallback-option comment there), and a `computed()` only tracks real signal reads,
   * never a plain-object property mutated in place. */
  selectedEmail = signal('');

  /** Every user with an email, for the drawer's searchable picker — the same
   * `/ref/users` list the affaire wizard's own collaborator picker uses
   * (wizard-step-tm.component.ts), reused here via AffaireService rather than
   * duplicating a second "list employees" endpoint. */
  users        = signal<UserRefDto[]>([]);
  usersLoading = signal(false);

  readonly currentYear = new Date().getFullYear();

  newRecord = {
    driver: 'basic' as EmployeeCostDriverField,
    basicCost: null as number | null,
    internalSellingCost: null as number | null,
    externalSellingCost: null as number | null,
    currency: 'EUR',
    dateDebut: `${this.currentYear}-01-01`,
    dateFin: `${this.currentYear}-12-31`,
  };

  /** Sorted for a picker someone scans by eye; the value is always the email —
   * that's the one field the backend actually keys a cost record on. */
  readonly userOptions = computed<SelectOption[]>(() => {
    const options = this.users()
      .slice()
      .sort((a, b) => a.fullName.localeCompare(b.fullName))
      .map(u => ({ value: u.email, label: `${u.fullName} (${u.email})` }));

    // An edited row's email can be absent from the current /ref/users list (e.g. a
    // deactivated account, or one of the emails imported straight from DAF_ODS that
    // never resolved to a user_ref_id) — without this the picker would show the field
    // as empty even though a value is genuinely selected.
    const current = this.selectedEmail();
    if (current && !options.some(o => o.value === current)) {
      options.unshift({ value: current, label: current });
    }
    return options;
  });

  /** En création seulement : le dernier coût déjà enregistré pour le collaborateur choisi,
   * affiché sous le sélecteur pour que la personne sache quelle période est déjà couverte.
   * Lu dans `rows()` (déjà chargé par la page) — aucun appel réseau en plus. */
  readonly latestCost = computed<EmployeeCostDto | null>(() =>
    this.editingId() === null ? latestCostFor(this.rows(), this.selectedEmail()) : null);

  readonly latestCostHint = computed(() => {
    this.translate.currentLang();
    const c = this.latestCost();
    if (!c) return '';
    return this.translate.instant('COST.EMPLOYEE_COST.LATEST_COST_HINT', {
      amount: formatAmount(c.basicCost, c.currency),
      debut:  formatDate(c.dateDebut),
      fin:    formatDate(c.dateFin),
    });
  });

  // ── KPIs — counted over every loaded row, unaffected by the search box below, same
  // reasoning as cost-lines.component.ts's draftCount/pendingCount/approvedCount. ──
  readonly totalCount   = computed(() => this.rows().length);
  readonly activeCount  = computed(() => this.rows().filter(r => r.sourceStatus === 'Current').length);
  readonly expiredCount = computed(() => this.rows().filter(r => r.sourceStatus === 'Expired').length);

  /** TEST : 1re carte — mêmes 2 sous-affichages empilés à droite que les cartes 3/4
   * (ligne verticale, `border-l-2`) : part des collaborateurs actifs / expirés dans
   * le total suivi à gauche. */
  readonly activePercent = computed(() => {
    const total = this.totalCount();
    return total === 0 ? '—' : `${((this.activeCount() / total) * 100).toFixed(1)}%`;
  });

  readonly expiredPercent = computed(() => {
    const total = this.totalCount();
    return total === 0 ? '—' : `${((this.expiredCount() / total) * 100).toFixed(1)}%`;
  });

  private avgOf(selector: (r: EmployeeCostDto) => number): number | null {
    const target = this.displaySvc.selectedCurrency();
    const rows = this.rows().filter(r => r.basicCost > 0);
    if (rows.length === 0) return null;
    return rows.reduce((sum, r) => sum + this.ratesSvc.convert(selector(r), r.currency, target), 0) / rows.length;
  }

  /** « ≈ » quand une des devises converties n'a qu'un taux provisoire pour le mois en cours. */
  private readonly avgPrefix = computed(() => {
    const target = this.displaySvc.selectedCurrency();
    const approx = this.rows().some(r => r.basicCost > 0 && r.currency && r.currency.toUpperCase() !== target.toUpperCase()
      && (this.ratesSvc.needsFallbackRate(r.currency) || this.ratesSvc.needsFallbackRate(target)));
    return approx ? '≈ ' : '';
  });

  /** CORRIGÉ : "interne" = `basicCost` (la base la plus basse), pas
   * `internalSellingCost` — sinon les marges de la carte 4 (interne vs interco/
   * externe) ressortent négatives, ce qui n'a aucun sens pour "mesurer la
   * rentabilité". `internalSellingCost`/`externalSellingCost` sont les deux prix de
   * vente (×1,1 et ×1,2), tous deux calculés AU-DESSUS de ce coût de base. */
  readonly avgInternalCost = computed(() => {
    const target = this.displaySvc.selectedCurrency();
    const avg = this.avgOf(r => r.basicCost);
    return avg === null ? '—' : this.avgPrefix() + formatAmount(avg, target);
  });

  /** "interco" = `internalSellingCost` (×1,1) — le champ que le code appelle déjà
   * "internal", "interco" en étant juste le nom métier. */
  readonly avgIntercoCost = computed(() => {
    const target = this.displaySvc.selectedCurrency();
    const avg = this.avgOf(r => r.internalSellingCost);
    return avg === null ? '—' : this.avgPrefix() + formatAmount(avg, target);
  });

  readonly avgExternalCost = computed(() => {
    const target = this.displaySvc.selectedCurrency();
    const avg = this.avgOf(r => r.externalSellingCost);
    return avg === null ? '—' : this.avgPrefix() + formatAmount(avg, target);
  });

  /** TEST : 4e carte — les 2 marges de rentabilité de la maquette, même disposition
   * que la carte 3 (une 3e valeur combinée à gauche, les 2 marges empilées à
   * droite). "Interne" = basicCost, cohérent avec avgInternalCost/avgIntercoCost
   * ci-dessus — sinon ces marges ressortent négatives (voir la note plus haut). */
  readonly marginInterneInterco = computed(() => {
    const interne = this.avgOf(r => r.basicCost);
    const interco = this.avgOf(r => r.internalSellingCost);
    if (interne === null || interco === null || interco === 0) return '—';
    return `${(((interco - interne) / interco) * 100).toFixed(1)}%`;
  });

  readonly marginInterneExterne = computed(() => {
    const interne = this.avgOf(r => r.basicCost);
    const externe = this.avgOf(r => r.externalSellingCost);
    if (interne === null || externe === null || externe === 0) return '—';
    return `${(((externe - interne) / externe) * 100).toFixed(1)}%`;
  });

  /** Proven token pairs already in use elsewhere in this app (client-list's kpiTotal,
   * cost-lines' kpiApproved, sous-traitants-tab's kpiInactive) — reused rather than
   * invented, so nothing here risks a Tailwind class the app has never generated. */
  readonly kpiExpired   : MetricCardOptions = { icon: 'history',      iconColor: 'text-outline', iconBg: 'bg-surface-container' };

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('COST.EMPLOYEE_COST.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('COST.EMPLOYEE_COST.VIEW_LIST') },
    ];
  });

  /** Status (3-way, not a binary "include expired" checkbox — "expired only" has no
   * way to ask for it otherwise) and a basic-cost range live *inside* the filter
   * panel rather than loose controls beside the search box — same call as cost-lines
   * putting status there (§1): one control, one place a person learns to look for
   * every list filter. */
  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      {
        name: 'employees',
        label: t('COST.EMPLOYEE_COST.FILTER_EMPLOYEE_LABEL'),
        type: 'multiselect',
        placeholder: t('COST.EMPLOYEE_COST.FILTER_EMPLOYEE_PLACEHOLDER'),
        searchable: true,
        options: this.employeeOptions(),
      },
      {
        name: 'costMin',
        label: t('COST.EMPLOYEE_COST.FILTER_COST_MIN_LABEL'),
        type: 'text',
        placeholder: t('COST.EMPLOYEE_COST.FILTER_COST_MIN_PLACEHOLDER'),
      },
      {
        name: 'costMax',
        label: t('COST.EMPLOYEE_COST.FILTER_COST_MAX_LABEL'),
        type: 'text',
        placeholder: t('COST.EMPLOYEE_COST.FILTER_COST_MAX_PLACEHOLDER'),
      },
      {
        name: 'period',
        label: t('COST.EMPLOYEE_COST.FILTER_PERIOD_LABEL'),
        type: 'daterange',
      },
    ];
  });

  /** Un collaborateur par email (nom affiché tiré de ses lignes), trié par nom — tiré
   * des lignes chargées, comme le reste du filtrage. */
  readonly employeeOptions = computed(() => {
    const byEmail = new Map<string, string>();
    for (const r of this.rows()) byEmail.set(r.employeeEmail.toLowerCase(), displayName(r));
    return [...byEmail]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'fr'));
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('COST.EMPLOYEE_COST.FILTER_TITLE'),
      applyLabel:   t('COST.EMPLOYEE_COST.FILTER_APPLY'),
      cancelLabel:  t('COST.EMPLOYEE_COST.FILTER_CANCEL'),
      resetLabel:   t('COST.EMPLOYEE_COST.FILTER_RESET'),
      triggerLabel: t('COST.EMPLOYEE_COST.FILTERS'),
      // Le statut n'est plus dans le panneau : il a ses boutons sous la recherche.
      initialValues: {
        costMin: this.costMin() != null ? String(this.costMin()) : '',
        costMax: this.costMax() != null ? String(this.costMax()) : '',
        employees:  this.employeeFilter(),
        period:     this.periodFilter(),
      },
    };
  });

  /** Search + status + cost range, all client-side over the full loaded set —
   * `list()` has no server-side query params to push either into (unlike cost-lines,
   * whose status filter re-fetches). Basic cost is compared in its own original
   * currency (not display-converted) — min/max are numbers someone typed with a
   * currency in mind, converting the row instead of the bound would silently move it
   * across the threshold every time the radial menu changes. */
  /** Tous les filtres sauf le statut — base du compteur de la barre sous la recherche
   *  (combien d'actifs / d'expirés dans ce qui est filtré), puis de `filteredRows`. */
  private readonly rowsBeforeStatus = computed<EmployeeCostDto[]>(() => {
    const q      = this.searchText().toLowerCase().trim();
    const min    = this.costMin();
    const max    = this.costMax();
    const employees  = new Set(this.employeeFilter());
    const [from, to] = this.periodBounds();
    const [mFrom, mTo] = this.monthBounds();
    return this.rows()
      // Mois de la barre : même règle de chevauchement que la période du panneau.
      .filter(r => !mFrom || !mTo || ((!r.dateFin || r.dateFin >= mFrom) && (!r.dateDebut || r.dateDebut <= mTo)))
      .filter(r => !employees.size || employees.has(r.employeeEmail.toLowerCase()))
      // Chevauchement : le coût est valide à un moment de la plage choisie.
      .filter(r => (!from || !r.dateFin || r.dateFin >= from) && (!to || !r.dateDebut || r.dateDebut <= to))
      .filter(r => min == null || r.basicCost >= min)
      .filter(r => max == null || r.basicCost <= max)
      .filter(r => !q || displayName(r).toLowerCase().includes(q) || r.employeeEmail.toLowerCase().includes(q));
  });

  readonly filteredRows = computed<EmployeeCostDto[]>(() => {
    const status = this.statusFilter();
    return this.rowsBeforeStatus()
      .filter(r => status === 'all' || (status === 'current' ? r.sourceStatus === 'Current' : r.sourceStatus === 'Expired'));
  });

  // ── Barre sous la recherche : compteur + boutons Statut / Devise ───────────────
  /** « N coût(s) · X actif(s) · Y expiré(s) » sur les lignes filtrées (hors statut). */
  readonly segCount = computed(() => {
    const rows = this.rowsBeforeStatus();
    return {
      total:   rows.length,
      active:  rows.filter(r => r.sourceStatus === 'Current').length,
      expired: rows.filter(r => r.sourceStatus === 'Expired').length,
    };
  });

  readonly statusChips = computed<ChipOption[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { value: 'all',     label: t('COST.EMPLOYEE_COST.SEG_ALL') },
      { value: 'current', label: t('COST.EMPLOYEE_COST.SEG_CURRENT') },
      { value: 'expired', label: t('COST.EMPLOYEE_COST.SEG_EXPIRED') },
    ];
  });

  onStatusChips(values: string[]): void {
    const v = values[0];
    const status = v === 'current' || v === 'expired' ? v : 'all';
    this.statusFilter.set(status);
    this.statusChipSel.set([status]);
    this.page.set(0);
  }

  // ── Mois (‹ mois › + « Aujourd'hui »), comme le calendrier des stages ──────────
  private static currentMonth(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  /** Premier et dernier jour (yyyy-MM-dd) du mois choisi, comparables aux dates ISO des coûts. */
  private monthBounds(): [string | null, string | null] {
    const m = this.monthFilter();
    if (!m) return [null, null];
    const [y, mo] = m.split('-').map(Number);
    const last = new Date(y, mo, 0).getDate();
    return [`${m}-01`, `${m}-${String(last).padStart(2, '0')}`];
  }

  /** « décembre 2026 » dans la langue de l'interface, ou « Tous les mois ». */
  readonly monthLabel = computed(() => {
    const lang = this.translate.currentLang() ?? 'fr';
    const m = this.monthFilter();
    if (!m) return this.translate.instant('COST.EMPLOYEE_COST.SEG_ALL_MONTHS');
    const [y, mo] = m.split('-').map(Number);
    return new Date(y, mo - 1, 1).toLocaleDateString(lang, { month: 'long', year: 'numeric' });
  });

  /** ‹ / › : depuis le mois choisi, ou depuis le mois en cours quand aucun n'est choisi. */
  shiftMonth(delta: number): void {
    const [y, mo] = (this.monthFilter() ?? EmployeeCostComponent.currentMonth()).split('-').map(Number);
    const d = new Date(y, mo - 1 + delta, 1);
    this.monthFilter.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    this.page.set(0);
  }

  goToCurrentMonth(): void {
    this.monthFilter.set(EmployeeCostComponent.currentMonth());
    this.page.set(0);
  }

  clearMonth(): void {
    this.monthFilter.set(null);
    this.page.set(0);
  }

  /** Bornes yyyy-MM-dd (date locale, pour qu'aucun fuseau ne décale le jour) de la plage
   * choisie, comparables directement aux chaînes ISO `dateDebut` / `dateFin`. */
  private periodBounds(): [string | null, string | null] {
    const range = this.periodFilter();
    if (!range || range.length < 2 || !range[0] || !range[1]) return [null, null];
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return [iso(new Date(range[0])), iso(new Date(range[1]))];
  }

  /** Raw-value comparator per sort key — plain fields sort correctly as strings
   * (ISO dates), numbers need a numeric comparison rather than `basicCost.toString()`
   * lexical order (which would put 100 before 20). */
  // Montants comparés une fois ramenés en EUR au taux mensuel du mois en cours : l'ordre suit
  // ce que le tableau affiche dans la devise choisie (l'ordre ne dépend pas de cette devise).
  private readonly toEur = (value: number, currency: string) =>
    currency ? this.ratesSvc.convert(value, currency, 'EUR') : value;

  private readonly sortAccessors: Record<string, (r: EmployeeCostDto) => string | number> = {
    employee: r => displayName(r).toLowerCase(),
    basic:    r => this.toEur(r.basicCost, r.currency),
    internal: r => this.toEur(r.internalSellingCost, r.currency),
    external: r => this.toEur(r.externalSellingCost, r.currency),
    period:   r => r.dateDebut,
    status:   r => r.sourceStatus ?? '',
  };

  readonly sortedRows = computed<EmployeeCostDto[]>(() => {
    const key = this.sortKey();
    const dir = this.sortDir();
    const accessor = key ? this.sortAccessors[key] : null;
    if (!accessor || !dir) return this.filteredRows();
    return [...this.filteredRows()].sort((a, b) => {
      const av = accessor(a);
      const bv = accessor(b);
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv), undefined, { numeric: true });
      return dir === 'asc' ? cmp : -cmp;
    });
  });

  readonly totalPagesCount = computed(() => Math.ceil(this.sortedRows().length / this.size()) || 1);

  readonly pagedRows = computed<EmployeeCostDto[]>(() => {
    const start = this.page() * this.size();
    return this.sortedRows().slice(start, start + this.size());
  });

  onSort(event: { key: string; dir: SortDirection }): void {
    this.sortKey.set(event.dir ? event.key : null);
    this.sortDir.set(event.dir);
    this.page.set(0);
  }

  // ── Pays : le drapeau de la navbar (store partagé avec le shell) ───────────
  /**
   * Ids RH de tous les drapeaux cochés (`179,64`) ; null = « Tous les pays ». Filtre sur le
   * pays de l'EMPLOYÉ (`users_ref.pays_id`), borné par le serveur au périmètre du rôle.
   */
  private readonly headerRhPays = injectHeaderRhPays();
  readonly paysId = computed<string | null>(() => this.headerRhPays() ?? null);
  private loadedPaysId: string | null | undefined = undefined;
  /** Changement de drapeau : coûts rechargés, retour à la première page. */
  private readonly followHeaderCountry = effect(() => {
    const paysId = this.paysId();
    untracked(() => {
      if (paysId === this.loadedPaysId) return;
      this.loadedPaysId = paysId;
      this.page.set(0);
      this.load();
    });
  });

  ngOnInit(): void {
    this.restoreState();
    this.loadedPaysId = this.paysId();
    this.load();
    this.usersLoading.set(true);
    this.affaireSvc.getUsers().subscribe({
      next:  u  => { this.users.set(u); this.usersLoading.set(false); },
      error: () => this.usersLoading.set(false),
    });
    // Le pays de l'utilisateur, pas `0` : avec `0` seules les valeurs globales semées
    // revenaient, et ce qui était paramétré dans Finance → Admin n'arrivait jamais ici.
    this.clientSvc.getMyPays().subscribe(paysId => {
      if (!paysId) return;
      this.listSvc.getListValues('CURRENCY', paysId).subscribe({
        next: c => this.currencies.set(c),
        error: () => this.currencies.set([]),
      });
    });
  }

  private load(): void {
    const paysId = this.paysId();
    this.isLoading.set(true);
    this.serverError.set(null);
    this.svc.list(paysId).subscribe({
      next: list => {
        if (paysId !== this.paysId()) return;   // réponse de l'ancien pays
        this.rows.set(list);
        this.isLoading.set(false);
        this.hasLoadedOnce.set(true);
        // A delete can empty out the page someone was looking at (e.g. the last row on
        // the last page) — land back on the new last page instead of a page that no
        // longer has any rows in it.
        if (this.page() >= this.totalPagesCount()) {
          this.page.set(Math.max(0, this.totalPagesCount() - 1));
        }
      },
      error: err => {
        this.serverError.set(err.error?.detail ?? this.translate.instant('COST.EMPLOYEE_COST.LOAD_ERROR'));
        this.isLoading.set(false);
        this.hasLoadedOnce.set(true);
      },
    });
  }

  onSearch(value: string): void {
    this.searchText.set(value);
    this.page.set(0);
  }

  applyFilters(result: FilterResult): void {
    const min = Number(result['costMin']);
    const max = Number(result['costMax']);
    this.costMin.set(result['costMin'] && !isNaN(min) ? min : null);
    this.costMax.set(result['costMax'] && !isNaN(max) ? max : null);

    const employees = result['employees'];
    this.employeeFilter.set(Array.isArray(employees) ? employees as string[] : []);
    this.periodFilter.set((result['period'] as Date[] | null) ?? null);

    this.page.set(0);
  }

  goToPage(p: number): void {
    if (p < 0 || p >= this.totalPagesCount()) return;
    this.page.set(p);
  }

  /** `pageSizeChange` fires alone — the page decides to go back to the first page,
   * same convention as cost-lines.component.ts (§7). */
  onPageSize(size: number): void {
    this.size.set(size);
    this.page.set(0);
  }

  openAdd(): void {
    this.editingId.set(null);
    this.saveError.set(null);
    this.selectedEmail.set('');
    this.resetNewRecord();
    this.openModal(this.translate.instant('COST.EMPLOYEE_COST.ADD_TITLE'));
  }

  /** Popup, not a side drawer — the form + audit history live in one `<ng-template>`
   * body (buttons included), since `ModalConfig.buttons` is a non-reactive snapshot
   * and this form needs `isSaving()` to keep driving the Save button's spinner. */
  private openModal(title: string): void {
    this.modalRef = this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title,
      icon: 'badge',
      body: this.formTpl(),
      size: 'lg',
      closeOnBackdrop: false,
    });
  }

  closeDrawer(): void {
    this.modalRef?.close();
  }

  /** En création, la période proposée suit le dernier coût du collaborateur (lendemain de
   * sa date de fin → 31/12) au lieu de l'année en cours entière, qui chevauchait presque
   * toujours un coût existant et faisait refuser l'enregistrement (RG_EMPLOYEE_COST_OVERLAP).
   * Sans coût existant, retour aux valeurs par défaut (01/01 → 31/12 de l'année en cours). */
  onEmployeeSelect(values: string[]): void {
    this.selectedEmail.set(values[0] ?? '');
    if (this.editingId() !== null) return;

    const latest = this.latestCost();
    const period = latest
      ? nextPeriodAfter(latest.dateFin)
      : { dateDebut: `${this.currentYear}-01-01`, dateFin: `${this.currentYear}-12-31` };
    this.newRecord.dateDebut = period.dateDebut;
    this.newRecord.dateFin = period.dateFin;
  }

  onCurrencyChange(values: string[]): void {
    this.newRecord.currency = values[0] ?? this.currencyContext.defaultCurrency() ?? 'EUR';
  }

  /** Whichever field the person types into becomes the driver. For "basic"/"internal" the
   * other two immediately recompute — impossible to save numbers that don't satisfy the
   * fixed 1.1 / 1.2 markup formula. "external" is independent of that formula (see the
   * backend's CreateEmployeeCostRequest/UpdateEmployeeCostRequest): editing it must NOT
   * move basicCost/internalSellingCost, on screen or once saved. */
  onFieldInput(driver: EmployeeCostDriverField, value: number | null): void {
    this.newRecord.driver = driver;
    if (value === null || value === undefined) {
      this.newRecord.basicCost = null;
      this.newRecord.internalSellingCost = null;
      this.newRecord.externalSellingCost = null;
      return;
    }
    if (driver === 'external') {
      this.newRecord.externalSellingCost = value;
      return;
    }
    const derived = deriveEmployeeCostFields(driver, value);
    this.newRecord.basicCost = derived.basicCost;
    this.newRecord.internalSellingCost = derived.internalSellingCost;
    this.newRecord.externalSellingCost = derived.externalSellingCost;

    // Le champ en cours de saisie garde exactement ce qui a été tapé : le recalcul aller-
    // retour (ex. interne 10,5 → base 9,55 → interne 10,51) le réécrivait sous les doigts.
    // Seuls les deux AUTRES champs sont recalculés.
    if (driver === 'internal') this.newRecord.internalSellingCost = value;
  }

  save(): void {
    const invalid = this.validationError();
    const basicCost = this.newRecord.basicCost;
    if (invalid || basicCost === null) {
      this.saveError.set(this.translate.instant(invalid ?? 'COST.EMPLOYEE_COST.FIELDS_REQUIRED'));
      return;
    }
    this.isSaving.set(true);
    this.saveError.set(null);

    const req = {
      basicCost,
      internalSellingCost: this.newRecord.internalSellingCost,
      externalSellingCost: this.newRecord.externalSellingCost,
      currency: this.newRecord.currency,
      dateDebut: this.newRecord.dateDebut,
      dateFin: this.newRecord.dateFin,
    };

    const request$ = this.editingId() !== null
      ? this.svc.update(this.editingId()!, req)
      : this.svc.create({ employeeEmail: this.selectedEmail(), ...req });

    request$.subscribe({
      next: () => {
        this.isSaving.set(false);
        this.modalRef?.close();
        this.editingId.set(null);
        this.resetNewRecord();
        this.load();
      },
      error: err => {
        this.saveError.set(this.saveErrorMessage(err));
        this.isSaving.set(false);
      },
    });
  }

  /** Mêmes règles que le backend (@NotNull/@Positive des DTO, RG_EMPLOYEE_COST_DATE_RANGE),
   * vérifiées avant l'appel : sinon une date vidée part en `""` et revient en 400 opaque.
   * Renvoie la clé i18n du premier problème, ou null si le formulaire est valide. */
  private validationError(): string | null {
    const r = this.newRecord;
    if (!this.selectedEmail() || r.basicCost === null) return 'COST.EMPLOYEE_COST.FIELDS_REQUIRED';
    if (r.basicCost <= 0) return 'COST.EMPLOYEE_COST.ERRORS.BASIC_COST_POSITIVE';
    if (!r.dateDebut || !r.dateFin) return 'COST.EMPLOYEE_COST.ERRORS.DATES_REQUIRED';
    // Comparaison de chaînes ISO yyyy-MM-dd = ordre chronologique.
    if (r.dateFin < r.dateDebut) return 'COST.EMPLOYEE_COST.ERRORS.RG_EMPLOYEE_COST_DATE_RANGE';
    return null;
  }

  /** Le `detail` du ProblemDetail est un texte technique en anglais — jamais affiché tel
   * quel. Une règle métier connue (`rule`, ex. RG_EMPLOYEE_COST_OVERLAP) a son propre
   * message traduit ; sinon le statut HTTP choisit un message générique. */
  private saveErrorMessage(err: { status?: number; error?: { rule?: string } }): string {
    const rule = err.error?.rule;
    if (rule) {
      const key = `COST.EMPLOYEE_COST.ERRORS.${rule}`;
      const msg = this.translate.instant(key);
      if (msg !== key) return msg; // instant() renvoie la clé elle-même quand elle est absente
    }
    switch (err.status) {
      case 400: return this.translate.instant('COST.EMPLOYEE_COST.ERRORS.INVALID_DATA');
      case 403: return this.translate.instant('COST.EMPLOYEE_COST.ERRORS.FORBIDDEN');
      case 404: return this.translate.instant('COST.EMPLOYEE_COST.ERRORS.NOT_FOUND');
      default:  return this.translate.instant('COST.EMPLOYEE_COST.SAVE_ERROR');
    }
  }

  edit(row: EmployeeCostDto): void {
    this.editingId.set(row.id);
    this.saveError.set(null); // don't carry a stale error banner over from a prior Add attempt
    this.selectedEmail.set(row.employeeEmail);
    this.newRecord = {
      driver: 'basic',
      basicCost: row.basicCost,
      internalSellingCost: row.internalSellingCost,
      externalSellingCost: row.externalSellingCost,
      currency: row.currency,
      dateDebut: row.dateDebut,
      dateFin: row.dateFin,
    };
    this.openModal(this.translate.instant('COST.EMPLOYEE_COST.EDIT_TITLE'));
  }

  /** Navigates to the dedicated history page instead of opening a popup — `name`/`email`
   * are passed as query params purely to label that page without a second network call
   * (see EmployeeCostHistoryComponent's own doc comment for why it moved out of a popup
   * in the first place). */
  viewHistory(row: EmployeeCostDto): void {
    // Fil « Activité » en panneau latéral (la page « Historique » reste joignable par son URL).
    this.activityRow.set(row);
  }

  /** Coût employé dont le panneau « Activité » est ouvert ; null = fermé. */
  readonly activityRow = signal<EmployeeCostDto | null>(null);
  readonly activityName = computed(() => {
    const r = this.activityRow();
    return r ? displayName(r) : null;
  });
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    const name = this.activityName();
    return {
      title:      this.translate.instant('COST.EMPLOYEE_COST.ACTIVITY_TITLE') + (name ? ' — ' + name : ''),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('COST.ACTIVITY.BUTTON'),
      showToggle: false,
    };
  });
  /** Lien bidirectionnel du drawer : le fermer remet la ligne à null. */
  get activityLogOpen(): boolean { return this.activityRow() !== null; }
  set activityLogOpen(open: boolean) { if (!open) this.activityRow.set(null); }

  /** A destructive action gets a confirmation, unlike the plain-HTML version this
   * screen used to render straight to a `<button (click)="remove(row)">` — the
   * library's own documented use for `ModalService` is exactly this dialog. */
  remove(row: EmployeeCostDto): void {
    const name = displayName(row);
    this.modals.open({
      title: this.translate.instant('COST.EMPLOYEE_COST.DELETE_CONFIRM_TITLE'),
      icon:  'delete',
      body:  this.translate.instant('COST.EMPLOYEE_COST.DELETE_CONFIRM_BODY', { name }),
      buttons: [
        { label: this.translate.instant('COST.EMPLOYEE_COST.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('COST.EMPLOYEE_COST.DELETE'),
          variant: 'primary',
          action: r => {
            this.actionError.set(null);
            this.svc.delete(row.id).subscribe({
              next:  () => { r.close(); this.load(); },
              error: err => {
                r.close();
                this.actionError.set(err.error?.detail ?? this.translate.instant('COST.EMPLOYEE_COST.DELETE_ERROR'));
              },
            });
          },
        },
      ],
    });
  }

  /** Export généré par le backend (CostExportController) : les coûts visibles (recherche +
   * filtres appliqués, pagination ignorée — un export est un extrait complet), dans l'ordre
   * de l'écran. */
  exportExcel(): void {
    const rows = this.filteredRows();
    if (!rows.length) return;
    this.exportSvc.download(
      this.exportSvc.employeeCosts(rows.map(r => r.id)),
      `Couts_Collaborateurs_${new Date().toISOString().slice(0, 10)}.xlsx`, this.exporting);
  }

  private resetNewRecord(): void {
    this.newRecord = {
      driver: 'basic',
      basicCost: null,
      internalSellingCost: null,
      externalSellingCost: null,
      currency: 'EUR',
      dateDebut: `${this.currentYear}-01-01`,
      dateFin: `${this.currentYear}-12-31`,
    };
  }

}
