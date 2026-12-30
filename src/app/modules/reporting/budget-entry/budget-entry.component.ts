import { Component, DestroyRef, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { injectFlagEntity } from '../../../core/flag-entity';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, forkJoin } from 'rxjs';
import {
  ButtonComponent, DrawerComponent, FormFieldComponent, FormFieldOptions, ModalService,
  PageComponent, PageHeaderComponent, SelectComponent, SelectOption, StepperComponent,
} from '@khalilrebhiitec/daf360';
import type { DrawerConfig, StepperConfig, StepperStep } from '@khalilrebhiitec/daf360';
import { BudgetActivityComponent } from './budget-activity.component';
import { ClientService } from '../../clients/client.service';
import { PaysRefDto, paysLabel } from '../../affaires/affaire.model';
import { PaysFlagOption } from '../../../shared/pays-flag-select/pays-flag-select.component';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { UserStore } from '../../../core/user.store';
import { BudgetReferenceService } from '../budget-reference.service';
import { plErrorMessage } from '../pl-error';
import { BudgetCellSave, BudgetReferenceDto, BudgetStatus } from '../pl-reporting.model';
import {
  BUDGET_SHEET_ROWS, BudgetCells, BudgetSheetRowDef, hasWrongSign, withComputedRows, yearValue,
} from './budget-sheet';

const MONTH_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

/** Position du circuit pour chaque statut (étape en cours du stepper). */
const STEP_INDEX: Record<BudgetStatus, number> = { DRAFT: 0, SUBMITTED: 1, CD_APPROVED: 2, APPROVED: 2 };

/** Une cellule saisie : le montant tel que tapé, sa devise, et sa valeur EUR. */
interface TypedCell { amount: number; currency: string; eur: number; }
type TypedCells = Record<string, (TypedCell | null)[]>;

/** Une cellule prête à afficher, dans la devise choisie, et son équivalent CHF. */
interface CellView { text: string; chf: string | null; }

interface RowView {
  def: BudgetSheetRowDef;
  cells: CellView[];
  year: CellView;
}

function emptyTyped(): TypedCells {
  const out: TypedCells = {};
  for (const r of BUDGET_SHEET_ROWS) if (!r.computed) out[r.code] = new Array<TypedCell | null>(12).fill(null);
  return out;
}

/**
 * Budget de référence d'un pays pour une année (un seul par pays et par année) : les lignes de
 * l'onglet « Bud 26 EUR » du classeur P&L, saisies et affichées dans la devise choisie en bas
 * du menu, au taux moyen de chaque mois. Le montant tapé est gardé tel quel avec sa devise, à côté
 * de sa valeur EUR (calculée par le serveur). Équivalent CHF pour information, jamais enregistré.
 *
 * Circuit : brouillon → soumis (`FACT_MANAGE_PL_REPORT`) → approuvé CD (`FACT_ENDORSE_PL_REPORT`)
 * → approuvé Groupe (`FACT_ACCEPT_PL_REPORT`), par trois personnes différentes. La grille n'est
 * modifiable qu'en brouillon. Le serveur contrôle tout ; l'écran ne montre que ce qui est permis.
 */
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.PL_BUDGET.${key}_TITLE`, textKey: `GUIDE.PL_BUDGET.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO', 'request_quote'),
  step('FILTERS', 'filter_alt', 'budget-filters'),
  step('CREATE', 'add', 'budget-empty'),
  step('GRID', 'table_chart', 'budget-grid'),
  step('SAVE', 'save', 'budget-save'),
  step('APPROVALS', 'verified', 'budget-approvals'),
  step('END', 'help'),
];

@Component({
  selector: 'app-budget-entry',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent,
    FormFieldComponent, SelectComponent, StepperComponent,
    PageGuideComponent, DrawerComponent, BudgetActivityComponent,
  ],
  host: { class: 'block' },
  templateUrl: './budget-entry.component.html',
})
export class BudgetEntryComponent implements OnInit {

  readonly guideSteps = GUIDE_STEPS;
  private readonly budgetSvc = inject(BudgetReferenceService);
  private readonly clientSvc  = inject(ClientService);
  private readonly fx     = inject(CurrencyRateService);
  /** La devise choisie dans l'application : celle de la saisie et de l'affichage. */
  readonly currency = inject(CurrencyDisplayService).selectedCurrency;
  private readonly modals = inject(ModalService);
  private readonly userStore = inject(UserStore);
  private readonly translate = inject(TranslateService);

  /** Panneau « Activité » du budget affiché. */
  readonly activityLogOpen = signal(false);
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('REPORTING.BUDGET.ACTIVITY_TITLE'),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('REPORTING.BUDGET.ACTIVITY'),
      showToggle: false,
    };
  });
  private readonly destroyRef = inject(DestroyRef);

  readonly monthIndexes = MONTH_INDEXES;

  // ── Pays selector — same pattern as reporting-list.component.ts ────────────
  paysList = signal<PaysRefDto[]>([]);
  paysId   = signal<number>(0);

  readonly paysOptions = computed<PaysFlagOption[]>(() =>
    this.paysList().map(p => ({
      value: String(p.id),
      label: `${paysLabel(p, this.translate.currentLang())} (${p.isoCode})`,
      isoCode: p.isoCode,
    })));

  readonly paysSelectLabel = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('REPORTING.PAYS.LABEL');
  });

  readonly paysSelectPlaceholder = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('REPORTING.PAYS.SEARCH');
  });

  onPaysSelected(values: string[]): void {
    const id = Number(values[0]);
    if (Number.isFinite(id) && id > 0 && id !== this.paysId()) {
      this.paysId.set(id);
      this.loadBudget();
    }
  }

  /** Le pays de l'utilisateur (`/ref/me`) — 0 tant qu'il n'est pas connu. */
  private readonly ownPaysId = signal(0);
  /** L'entité tirée des drapeaux (une seule) — remplace le sélecteur de pays de la page. */
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  private flagsReady = false;
  /** Dernière entité suivie : seul un vrai changement de drapeau remplace le pays affiché. */
  private lastFlag = 0;
  private readonly route  = inject(ActivatedRoute);
  private readonly router = inject(Router);
  /** Changement de drapeaux : l'écran passe à la nouvelle entité. */
  private readonly followFlags = effect(() => {
    const id = this.flagEntity();
    untracked(() => {
      if (!this.flagsReady || id <= 0 || id === this.lastFlag) return;
      this.lastFlag = id;
      if (id === this.paysId()) return;
      this.paysId.set(id);
      this.loadBudget();
    });
  });
  /** Le pays affiché (drapeau + nom) à la place de l'ancien sélecteur. */
  readonly currentPays = computed(() =>
    this.paysOptions().find(o => o.value === String(this.paysId())) ?? null);


  // ── Year selector — "current year ± 1" per Task 3.3's brief ────────────────
  private readonly currentYear = new Date().getFullYear();
  year = signal<number>(this.currentYear);

  readonly yearOptions = computed<SelectOption[]>(() =>
    [...new Set([this.currentYear - 1, this.currentYear, this.currentYear + 1, this.year()])].sort((a, b) => a - b)
      .map(y => ({ value: String(y), label: String(y) })));

  onYearSelected(values: string[]): void {
    const y = Number(values[0]);
    if (Number.isFinite(y) && y !== this.year()) {
      this.year.set(y);
      this.loadBudget();
    }
  }

  // ── State ────────────────────────────────────────────────────────────────
  firstLoad = signal(true);
  loading   = signal(false);
  saving    = signal(false);
  error     = signal<string | null>(null);
  successMessage = signal<string | null>(null);

  budgetRef     = signal<BudgetReferenceDto | null>(null);
  budgetChecked = signal(false);

  private readonly status = computed<BudgetStatus | null>(() => this.budgetRef()?.status ?? null);

  // ── Droits, étape par étape ──────────────────────────────────────────────
  readonly canManage = computed(() => this.userStore.hasPermission('FACT_MANAGE_PL_REPORT'));
  private readonly canEndorse = computed(() => this.userStore.hasPermission('FACT_ENDORSE_PL_REPORT'));
  private readonly canAccept  = computed(() => this.userStore.hasPermission('FACT_ACCEPT_PL_REPORT'));

  readonly canEdit  = computed(() => this.status() === 'DRAFT' && this.canManage());
  /** Pas de taux pour la devise choisie : les montants seraient faux, donc pas de saisie. */
  readonly noRate   = computed(() => MONTH_INDEXES.some(m => !this.hasRate(this.currency(), m)));
  readonly noChf    = computed(() => MONTH_INDEXES.every(m => !this.hasRate('CHF', m)));
  readonly editable = computed(() => this.canEdit() && !this.noRate());
  /** Le budget attend une approbation que ce rôle peut donner. */
  readonly myTurn = computed(() =>
    (this.status() === 'SUBMITTED' && this.canEndorse()) || (this.status() === 'CD_APPROVED' && this.canAccept()));
  /** La même personne ne fait pas deux étapes. */
  readonly alreadyActed = computed(() => {
    const me = this.userStore.user()?.userId;
    const ref = this.budgetRef();
    return !!ref && me != null && (ref.submittedBy === me || ref.approvedBy === me);
  });

  // ── Circuit : saisie et soumission → Directeur de pays → Groupe ───────────
  readonly stepIndex = computed(() => STEP_INDEX[this.status() ?? 'DRAFT']);

  readonly stepperConfig = computed<StepperConfig>(() => {
    this.translate.currentLang();
    return {
      chrome: 'header-only',
      labelDensity: 'quiet',
      stepperLabel:     this.translate.instant('REPORTING.BUDGET.STEPS.LABEL'),
      completedLabel:   this.translate.instant('REPORTING.BUDGET.STEPS.DONE'),
      currentStepLabel: this.translate.instant('REPORTING.BUDGET.STEPS.CURRENT'),
    };
  });

  readonly steps = computed<StepperStep[]>(() => {
    this.translate.currentLang();
    const r = this.budgetRef();
    if (!r) return [];
    const t = (k: string) => this.translate.instant('REPORTING.BUDGET.' + k) as string;
    const approved = r.status === 'APPROVED';
    const step = (key: string, icon: string, done: boolean, by: string | null, at: string | null, waiting: string): StepperStep => ({
      title: t('STEPS.' + key), icon, completed: done,
      subtitle: done ? [by, at ? this.formatDate(at) : null].filter(Boolean).join(' · ') || t('STEPS.DONE') : waiting,
    });
    const pending = t('PENDING');
    return [
      step('SUBMIT', 'edit_document', r.status !== 'DRAFT', r.submittedByName, r.submittedAt, t('STATUS.DRAFT')),
      step('APPROVE_CD', 'approval', r.status === 'CD_APPROVED' || approved, r.approvedByName, r.cdApprovedAt, pending),
      step('APPROVE_GROUP', 'verified', approved, r.groupApprovedByName, r.groupApprovedAt, pending),
    ];
  });

  readonly showEmptyState = computed(() =>
    !this.loading() && this.budgetChecked() && !this.budgetRef());

  readonly emptyStateText = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('REPORTING.BUDGET.EMPTY', { year: this.year() });
  });

  readonly createButtonLabel = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('REPORTING.BUDGET.CREATE', { year: this.year() });
  });

  // ── Grille ───────────────────────────────────────────────────────────────
  private readonly saved = signal<TypedCells>(emptyTyped());
  private readonly typed = signal<TypedCells>(emptyTyped());

  /** Cellules différentes de ce qui est enregistré. */
  private readonly changes = computed<BudgetCellSave[]>(() => {
    const out: BudgetCellSave[] = [];
    const now = this.typed(), before = this.saved();
    for (const code of Object.keys(now)) {
      now[code].forEach((c, m) => {
        if (c !== before[code][m]) out.push({ rowCode: code, month: m + 1, amount: c?.amount ?? null, currency: c?.currency ?? 'EUR' });
      });
    }
    return out;
  });
  readonly dirty = computed(() => this.changes().length > 0);

  /** Les cellules dans la devise choisie. Tapée dans cette devise, une cellule est rendue telle quelle. */
  readonly cells = computed<BudgetCells>(() => {
    const target = this.currency();
    return this.mapCells((def, c, m) => {
      if (def.kind !== 'money' || c.currency === target) return c.amount;
      return Math.round(this.fx.convert(c.eur, 'EUR', target, this.monthKey(m)) * 100) / 100;
    });
  });

  /** Les mêmes, en CHF ; seulement pour l'affichage. */
  private readonly chfCells = computed<BudgetCells>(() =>
    this.mapCells((def, c, m) => def.kind === 'money' ? this.fx.convert(c.eur, 'EUR', 'CHF', this.monthKey(m)) : c.amount));

  private mapCells(f: (def: BudgetSheetRowDef, c: TypedCell, m: number) => number): BudgetCells {
    const typed = this.typed();
    const out: BudgetCells = {};
    for (const def of BUDGET_SHEET_ROWS) {
      if (!def.computed) out[def.code] = typed[def.code].map((c, m) => (c ? f(def, c, m) : null));
    }
    return out;
  }

  readonly hasErrors = computed(() => BUDGET_SHEET_ROWS.some(r =>
    !r.computed && this.cells()[r.code].some(v => hasWrongSign(r, v))));

  readonly isEmpty = computed(() => Object.values(this.typed()).every(row => row.every(c => !c?.amount)));

  readonly rows = computed<RowView[]>(() => {
    const all = withComputedRows(this.cells());
    const chf = withComputedRows(this.chfCells());
    const showChf = !this.noChf() && this.currency() !== 'CHF';
    return BUDGET_SHEET_ROWS.map(def => {
      const chfText = (value: number | null, months: readonly number[]): string | null => {
        if (!showChf || def.kind !== 'money' || value == null) return null;
        // Un mois sans taux CHF : pas de montant, il serait faux.
        if (months.some(m => !this.hasRate('CHF', m))) return '— CHF';
        return (months.some(m => this.fx.needsFallbackRate('CHF', this.monthKey(m))) ? '≈ ' : '') + this.number(value, 0) + ' CHF';
      };
      const year = yearValue(def, all);
      const filled = MONTH_INDEXES.filter(m => !!chf[def.code][m]);
      return {
        def,
        cells: MONTH_INDEXES.map(m => ({ text: this.format(def, all[def.code][m]), chf: chfText(chf[def.code][m], [m]) })),
        year: { text: this.format(def, year), chf: year == null ? null : chfText(yearValue(def, chf), filled) },
      };
    });
  });

  private monthKey(m: number): string {
    return this.year() + '-' + String(m + 1).padStart(2, '0');
  }

  /** Le service rend 1 pour une devise sans aucun taux. */
  private hasRate(code: string, m: number): boolean {
    const at = this.monthKey(m);
    return code === 'EUR' || !this.fx.needsFallbackRate(code, at) || this.fx.convert(1, 'EUR', code, at) !== 1;
  }

  private format(def: BudgetSheetRowDef, v: number | null): string {
    if (v == null) return '—';
    return def.kind === 'percent' ? this.number(v * 100, 1) + ' %' : this.number(v, def.kind === 'count' ? 1 : 2);
  }

  private number(v: number, digits: number): string {
    // « + 0 » : pas de « -0 ».
    return (v + 0).toLocaleString(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR', { maximumFractionDigits: digits });
  }

  // Options partagées par toutes les cellules : une nouvelle référence par cellule et par rendu coûterait cher.
  private readonly fieldOk:    FormFieldOptions = { type: 'number', align: 'end' };
  private readonly fieldError: FormFieldOptions = { type: 'number', align: 'end', error: ' ' };

  fieldOptions(def: BudgetSheetRowDef, m: number): FormFieldOptions {
    return hasWrongSign(def, this.cells()[def.code][m]) ? this.fieldError : this.fieldOk;
  }

  setCell(def: BudgetSheetRowDef, m: number, raw: string | number | null): void {
    const n = raw === '' || raw == null ? null : Number(raw);
    const value = n == null || !Number.isFinite(n) ? null : n;
    const code = def.code;
    if (this.cells()[code][m] === value) return;
    const currency = def.kind === 'money' ? this.currency() : 'EUR';
    const before = this.saved()[code][m];
    let next: TypedCell | null = null;
    if (value != null) {
      // Retour au montant enregistré : ce n'est plus une modification.
      next = before && before.currency === currency && before.amount === value ? before
        : { amount: value, currency, eur: this.fx.convert(value, currency, 'EUR', this.monthKey(m)) };
    }
    this.typed.update(all => ({ ...all, [code]: all[code].map((c, i) => (i === m ? next : c)) }));
  }

  private show(ref: BudgetReferenceDto | null): void {
    const typed = emptyTyped();
    for (const a of ref?.rows ?? []) {
      if (!typed[a.rowCode]) continue;
      const eur = Number(a.amount);
      typed[a.rowCode][a.month - 1] = a.enteredCurrency
        ? { amount: Number(a.enteredAmount), currency: a.enteredCurrency, eur }
        : { amount: eur, currency: 'EUR', eur };
    }
    this.budgetRef.set(ref);
    this.saved.set(typed);
    this.typed.set(typed);
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────
  ngOnInit(): void {
    this.firstLoad.set(true);
    forkJoin({
      myPays:    this.clientSvc.getMyPays(),
      allPays:   this.clientSvc.getPays(),
      paysInUse: this.clientSvc.getPaysInUse(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ myPays, allPays, paysInUse }) => {
        const inUseIds = new Set(paysInUse.map(p => p.id));
        const pays = [
          ...allPays.filter(p => inUseIds.has(p.id)),
          ...allPays.filter(p => !inUseIds.has(p.id)),
        ];
        this.paysList.set(pays);
        this.ownPaysId.set(myPays ?? (pays.length > 0 ? pays[0].id : 0));
        const resolved = this.flagEntity();
        this.lastFlag = resolved;
        this.flagsReady = true;
        if (resolved > 0) this.paysId.set(resolved);
        // Lien d'une notification (?paysId=…&year=…) : ce pays et cette année, une seule fois.
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
          const pays = Number(q.get('paysId')), year = Number(q.get('year'));
          if (!this.paysList().some(p => p.id === pays) || !Number.isInteger(year) || year < 2000) return;
          this.paysId.set(pays);
          this.year.set(year);
          this.loadBudget();
          this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
        });
        // Déjà chargé (ou en cours) quand on arrive par ce lien.
        if (this.loading()) return;
        if (resolved > 0) {
          this.loadBudget();
        } else {
          this.firstLoad.set(false);
          this.error.set(this.translate.instant('REPORTING.ERROR_PAYS'));
        }
      },
      error: () => {
        this.firstLoad.set(false);
        this.error.set(this.translate.instant('REPORTING.ERROR_PAYS'));
      },
    });
  }

  readonly monthLabels = computed(() => {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return MONTH_INDEXES.map(i => {
      const label = new Date(2000, i, 1).toLocaleDateString(locale, { month: 'short' });
      return label.charAt(0).toUpperCase() + label.slice(1);
    });
  });

  formatDate(iso: string | null | undefined): string {
    if (!iso) return '—';
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return new Date(iso).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });
  }

  // ── Data ─────────────────────────────────────────────────────────────────
  loadBudget(): void {
    const paysId = this.paysId();
    if (!paysId) return;
    const year = this.year();
    this.loading.set(true);
    this.error.set(null);
    this.successMessage.set(null);
    this.budgetChecked.set(false);
    this.budgetSvc.getByPaysAndYear(paysId, year)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ref => {
          // Réponse arrivée après un changement de pays ou d'année : ignorée.
          if (paysId !== this.paysId() || year !== this.year()) return;
          this.show(ref);
          this.budgetChecked.set(true);
          this.loading.set(false);
          this.firstLoad.set(false);
        },
        error: (err: unknown) => {
          if (paysId !== this.paysId() || year !== this.year()) return;
          this.show(null);
          this.error.set(plErrorMessage(err, this.translate, 'REPORTING.BUDGET.LOAD_ERROR'));
          this.loading.set(false);
          this.firstLoad.set(false);
        },
      });
  }

  createBudget(): void {
    const paysId = this.paysId();
    if (paysId) this.run(this.budgetSvc.createOrGet(paysId, this.year()), null);
  }

  // ── Enregistrer, soumettre, approuver, renvoyer ──────────────────────────
  save(): void {
    const ref = this.budgetRef();
    if (!ref || !this.dirty() || this.hasErrors()) return;
    this.run(this.budgetSvc.saveCells(ref.id, this.changes()), 'SAVE_SUCCESS');
  }

  submit(): void {
    const ref = this.budgetRef();
    if (!ref || this.dirty()) return;
    this.confirm('SUBMIT', () => this.run(this.budgetSvc.submit(ref.id), 'SUBMIT_SUCCESS'));
  }

  approve(): void {
    const ref = this.budgetRef();
    if (!ref) return;
    if (ref.status === 'SUBMITTED') {
      this.confirm('APPROVE_CD', () => this.run(this.budgetSvc.approveCd(ref.id), 'APPROVE_SUCCESS'));
    } else if (ref.status === 'CD_APPROVED') {
      this.confirm('APPROVE_GROUP', () => this.run(this.budgetSvc.approveGroup(ref.id), 'APPROVE_SUCCESS'));
    }
  }

  private readonly reasonTpl = viewChild.required<TemplateRef<unknown>>('reasonTpl');
  readonly reasonText = signal('');
  readonly reasonOptions = computed<FormFieldOptions>(() => {
    this.translate.currentLang();
    return {
      type: 'textarea', rows: 3, maxLength: 500, fullWidth: true, required: true,
      label: this.translate.instant('REPORTING.BUDGET.RETURN_REASON'),
    };
  });

  onReasonChange(value: string | number | null): void {
    this.reasonText.set(String(value ?? ''));
  }

  returnToDraft(): void {
    const ref = this.budgetRef();
    if (!ref) return;
    this.reasonText.set('');
    this.modals.open({
      title: this.translate.instant('REPORTING.BUDGET.RETURN'),
      size: 'md',
      body: this.reasonTpl(),
      buttons: [
        { label: this.translate.instant('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('REPORTING.BUDGET.RETURN'), variant: 'primary',
          action: r => {
            const reason = this.reasonText().trim();
            if (!reason) return;
            r.close();
            this.run(ref.status === 'SUBMITTED'
              ? this.budgetSvc.returnCd(ref.id, reason)
              : this.budgetSvc.returnGroup(ref.id, reason), 'RETURN_SUCCESS');
          },
        },
      ],
    });
  }

  private confirm(key: string, action: () => void): void {
    this.modals.open({
      title: this.translate.instant('REPORTING.BUDGET.' + key),
      size: 'sm',
      body: this.translate.instant('REPORTING.BUDGET.' + key + '_CONFIRM'),
      buttons: [
        { label: this.translate.instant('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: this.translate.instant('REPORTING.BUDGET.' + key), variant: 'primary', action: r => { r.close(); action(); } },
      ],
    });
  }

  private run(call: Observable<BudgetReferenceDto>, successKey: string | null): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.successMessage.set(null);
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ref => {
        this.saving.set(false);
        if (ref.paysId !== this.paysId() || ref.year !== this.year()) return;
        this.show(ref);
        if (successKey) this.successMessage.set(this.translate.instant('REPORTING.BUDGET.' + successKey));
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.error.set(plErrorMessage(err, this.translate, 'REPORTING.BUDGET.SAVE_ERROR'));
      },
    });
  }
}
