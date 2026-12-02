import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { injectFlagEntity } from '../../../core/flag-entity';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import {
  ButtonComponent, DrawerComponent, FormFieldComponent, PageComponent, PageHeaderComponent,
  SelectComponent, SelectOption,
} from '@khalilrebhiitec/daf360';
import type { DrawerConfig } from '@khalilrebhiitec/daf360';
import { BudgetActivityComponent } from './budget-activity.component';
import { ClientService } from '../../clients/client.service';
import { AffaireService } from '../../affaires/affaire.service';
import { PaysRefDto, paysLabel } from '../../affaires/affaire.model';
import { PaysFlagOption } from '../../../shared/pays-flag-select/pays-flag-select.component';
import { UserStore } from '../../../core/user.store';
import { BudgetReferenceService } from '../budget-reference.service';
import { GroupCatalogueLineService } from '../group-catalogue-line.service';
import { BudgetLineUpsert, BudgetReferenceDto, GroupCatalogueLineDto } from '../pl-reporting.model';

/**
 * Fallback only for a pays that isn't an ARX entity yet (`reportingCurrency()` below resolves
 * the real per-pays value from `GET /ref/pays/arx-entities` otherwise). Previously this was the
 * unconditional currency saved on every `BudgetLineUpsert` regardless of pays — confirmed a real
 * data bug, not just a display one (see reportingCurrency() below): every Tunisia budget line
 * saved through this screen was stamped `currency='TND'` when the confirmed reporting currency
 * is "EUR". Existing rows are NOT backfilled here (a data decision, not this fix's job) — only
 * newly-saved lines go through the corrected value from this point on.
 */
const DEFAULT_CURRENCY = 'EUR';

const MONTH_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

/**
 * P&L Reporting (F.08, Task 3.3) — Budget Reference entry: pays + year selector, then a
 * 13-catalogue-line x 12-month editable grid, batch-saved in one `upsertLines` call.
 *
 * The 13 catalogue lines (REVENUE + the 12 COST_CATEGORY codes, V98 seed) are global
 * (`pays_id IS NULL`) reference data, loaded once from `GET /group-catalogue-lines`
 * (`GroupCatalogueLineService`) — a real read id + labels, not a hardcoded mirror of the
 * migration's seed values and not dependent on any `PlReport`/`BudgetLine` already existing
 * (a brand-new `BudgetReference` from `createOrGet` comes back with `lines: []`, so the grid
 * must be able to render and save against catalogue lines before any budget line exists for
 * this pays/year — which this endpoint makes possible).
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
    ReactiveFormsModule, TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent,
    FormFieldComponent, SelectComponent,
    PageGuideComponent, DrawerComponent, BudgetActivityComponent,
  ],
  host: { class: 'block' },
  templateUrl: './budget-entry.component.html',
})
export class BudgetEntryComponent implements OnInit {

  readonly guideSteps = GUIDE_STEPS;
  private readonly budgetSvc = inject(BudgetReferenceService);
  private readonly catalogueSvc = inject(GroupCatalogueLineService);
  private readonly clientSvc  = inject(ClientService);
  private readonly affaireSvc = inject(AffaireService);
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
  private readonly fb = inject(FormBuilder);

  catalogueLines = signal<GroupCatalogueLineDto[]>([]);
  readonly monthIndexes = MONTH_INDEXES;
  readonly catalogueLineIdByCode = computed(() =>
    new Map(this.catalogueLines().map(l => [l.code, l.id])));

  // ── Pays selector — same pattern as reporting-list.component.ts ────────────
  paysList = signal<PaysRefDto[]>([]);
  paysId   = signal<number>(0);

  /** Real per-pays reporting currency (`pays_ref.devise`, via `GET /ref/pays/arx-entities` —
   *  `paysList` above never carries it, see `PaysRefDto.devise`'s doc comment). */
  private readonly entities = signal<PaysRefDto[]>([]);
  readonly reportingCurrency = computed(() =>
    this.entities().find(e => e.id === this.paysId())?.devise ?? DEFAULT_CURRENCY);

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
  /** Changement de drapeaux : l'écran passe à la nouvelle entité. */
  private readonly followFlags = effect(() => {
    const id = this.flagEntity();
    untracked(() => {
      if (!this.flagsReady || id <= 0 || id === this.paysId()) return;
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
    [this.currentYear - 1, this.currentYear, this.currentYear + 1]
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

  readonly canManage = computed(() => this.userStore.hasPermission('FACT_MANAGE_PL_REPORT'));
  readonly canAdmin  = computed(() => this.userStore.hasPermission('FACT_ADMIN_PL_REPORT'));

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

  readonly approvedCdText = computed(() => {
    this.translate.currentLang();
    const ref = this.budgetRef();
    if (!ref?.approvedBy) return this.translate.instant('REPORTING.BUDGET.NOT_APPROVED_CD');
    return this.translate.instant('REPORTING.BUDGET.APPROVED_CD', {
      date: this.formatDate(ref.approvalDate), id: ref.approvedBy,
    });
  });

  readonly approvedGroupText = computed(() => {
    this.translate.currentLang();
    const ref = this.budgetRef();
    if (!ref?.groupApprovedBy) return this.translate.instant('REPORTING.BUDGET.NOT_APPROVED_GROUP');
    return this.translate.instant('REPORTING.BUDGET.APPROVED_GROUP', {
      date: this.formatDate(ref.approvalDate), id: ref.groupApprovedBy,
    });
  });

  // ── Form: one row per catalogue line x 12 month controls ────────────────
  form = this.fb.group({ grid: this.fb.array<FormGroup>([]) });

  private buildGrid(): FormArray {
    return this.fb.array(this.catalogueLines().map(() => this.fb.group({
      months: this.fb.array(MONTH_INDEXES.map(() => this.fb.control<number | null>(null))),
    })));
  }

  get gridArray(): FormArray { return this.form.get('grid') as FormArray; }

  private monthsArray(rowIndex: number): FormArray {
    return (this.gridArray.at(rowIndex) as FormGroup).get('months') as FormArray;
  }

  monthControl(rowIndex: number, monthIndex: number) {
    return this.monthsArray(rowIndex).at(monthIndex);
  }

  setMonthValue(rowIndex: number, monthIndex: number, raw: string | number | null): void {
    this.monthControl(rowIndex, monthIndex).setValue(raw === '' || raw == null ? null : Number(raw));
  }

  private resetGrid(): void {
    this.form.setControl('grid', this.buildGrid());
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────
  ngOnInit(): void {
    this.firstLoad.set(true);
    forkJoin({
      myPays:    this.clientSvc.getMyPays(),
      allPays:   this.clientSvc.getPays(),
      paysInUse: this.clientSvc.getPaysInUse(),
      catalogueLines: this.catalogueSvc.list(),
      entities:  this.affaireSvc.getArxEntities(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ myPays, allPays, paysInUse, catalogueLines, entities }) => {
        this.entities.set(entities);
        const inUseIds = new Set(paysInUse.map(p => p.id));
        const pays = [
          ...allPays.filter(p => inUseIds.has(p.id)),
          ...allPays.filter(p => !inUseIds.has(p.id)),
        ];
        this.paysList.set(pays);
        this.catalogueLines.set([...catalogueLines].sort((a, b) => a.sortOrder - b.sortOrder));
        this.ownPaysId.set(myPays ?? (pays.length > 0 ? pays[0].id : 0));
        const resolved = this.flagEntity();
        this.flagsReady = true;
        if (resolved > 0) {
          this.paysId.set(resolved);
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

  lineLabel(meta: GroupCatalogueLineDto): string {
    return this.translate.currentLang() === 'en' ? meta.labelEn : meta.labelFr;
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
    this.loading.set(true);
    this.error.set(null);
    this.successMessage.set(null);
    this.budgetChecked.set(false);
    this.budgetSvc.getByPaysAndYear(paysId, this.year())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ref => {
          this.budgetRef.set(ref);
          this.budgetChecked.set(true);
          this.loading.set(false);
          this.firstLoad.set(false);
          if (ref) this.populateGridFrom(ref); else this.resetGrid();
        },
        error: () => {
          this.error.set(this.translate.instant('REPORTING.BUDGET.LOAD_ERROR'));
          this.loading.set(false);
          this.firstLoad.set(false);
          this.budgetChecked.set(true);
        },
      });
  }

  createBudget(): void {
    const paysId = this.paysId();
    if (!paysId) return;
    this.saving.set(true);
    this.error.set(null);
    this.budgetSvc.createOrGet(paysId, this.year())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ref => {
          this.budgetRef.set(ref);
          this.saving.set(false);
          this.populateGridFrom(ref);
        },
        error: () => {
          this.saving.set(false);
          this.error.set(this.translate.instant('REPORTING.BUDGET.LOAD_ERROR'));
        },
      });
  }

  private populateGridFrom(ref: BudgetReferenceDto): void {
    this.resetGrid();
    if (!ref.lines.length) return;
    const codeById = new Map<number, string>();
    this.catalogueLines().forEach(l => codeById.set(l.id, l.code));
    for (const line of ref.lines) {
      const code = codeById.get(line.catalogueLineId);
      if (!code) continue;
      const rowIndex = this.catalogueLines().findIndex(c => c.code === code);
      if (rowIndex === -1) continue;
      this.monthControl(rowIndex, line.month - 1).setValue(line.amountLocal);
    }
  }

  // ── Save / approve ───────────────────────────────────────────────────────
  save(): void {
    const ref = this.budgetRef();
    const idByCode = this.catalogueLineIdByCode();
    if (!ref || idByCode.size === 0) return;
    this.saving.set(true);
    this.error.set(null);
    this.successMessage.set(null);

    const lines: BudgetLineUpsert[] = [];
    this.catalogueLines().forEach((meta, rowIndex) => {
      const catalogueLineId = idByCode.get(meta.code);
      if (catalogueLineId == null) return;
      for (const m of MONTH_INDEXES) {
        const raw = this.monthControl(rowIndex, m).value;
        lines.push({
          catalogueLineId,
          month: m + 1,
          amountLocal: raw == null ? 0 : Number(raw),
          currency: this.reportingCurrency(),
        });
      }
    });

    this.budgetSvc.upsertLines(ref.id, { lines })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: updatedLines => {
          this.budgetRef.update(r => (r ? { ...r, lines: updatedLines } : r));
          this.saving.set(false);
          this.successMessage.set(this.translate.instant('REPORTING.BUDGET.SAVE_SUCCESS'));
        },
        error: () => {
          this.saving.set(false);
          this.error.set(this.translate.instant('REPORTING.BUDGET.SAVE_ERROR'));
        },
      });
  }

  approveCd(): void {
    const ref = this.budgetRef();
    if (!ref) return;
    this.budgetSvc.approveCd(ref.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => this.budgetRef.set(r),
      error: () => this.error.set(this.translate.instant('REPORTING.BUDGET.SAVE_ERROR')),
    });
  }

  approveGroup(): void {
    const ref = this.budgetRef();
    if (!ref) return;
    this.budgetSvc.approveGroup(ref.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => this.budgetRef.set(r),
      error: () => this.error.set(this.translate.instant('REPORTING.BUDGET.SAVE_ERROR')),
    });
  }
}
