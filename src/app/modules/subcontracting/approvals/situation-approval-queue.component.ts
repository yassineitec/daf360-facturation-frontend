import { Component, DestroyRef, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, DafCellDirective, DataTableComponent, FilterField, FilterResult, FormFieldComponent,
  MetricCardComponent, MetricCardOptions, ModalRef, ModalService, PaginationComponent, RadioGroupComponent, RadioOption,
  SearchToolbarComponent, SearchToolbarFilterConfig, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { FinancePaths } from '../../../core/finance-paths';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { tableTools } from '../../../shared/table-tools';
import { StExecutionService } from '../st-execution.service';
import { stErrorText } from '../st-error';
import { fmtAmt, fmtPct, forfaitAmount, situationPeriodLabel, StPendingSituationDto } from '../subcontracting.model';

type Decision = { kind: 'validate' | 'refuse'; situation: StPendingSituationDto } | null;

/**
 * Onglet « Sous-traitance » de « Validation des dépenses » (approval-hub.component.ts) :
 * les situations mensuelles soumises (EN_VALIDATION) de toutes les sous-traitances du
 * périmètre, avec les mêmes décisions que la section Situations de la fiche sous-traitance
 * (valider par montant ou pourcentage du budget, refuser avec motif).
 *
 * L'en-tête et le bandeau d'onglets appartiennent à la page : le bandeau est projeté via
 * [approvalTabs] sous les cartes KPI. `firstLoad` et `pageActions` : contrat avec le hub.
 */
@Component({
  selector: 'app-situation-approval-queue',
  imports: [TranslatePipe, RouterLink, ActionMenuComponent, DafCellDirective, DataTableComponent, FormFieldComponent,
            MetricCardComponent, PaginationComponent, RadioGroupComponent, SearchToolbarComponent,
            DisplayCurrencyPipe],
  // Devise d'affichage comme les autres onglets : montant converti au taux moyen du mois de la situation.
  providers: [DatePipe, { provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './situation-approval-queue.component.html',
  styleUrl: '../../affaires/billing/approval-queue.component.scss',
  host: { class: 'block' },
})
export class SituationApprovalQueueComponent {
  private readonly exec = inject(StExecutionService);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly date = inject(DatePipe);
  protected readonly paths = inject(FinancePaths);

  readonly fmtAmt = fmtAmt;
  readonly fmtPct = fmtPct;

  /** Contrat avec approval-hub : squelette pleine page jusqu'au premier chargement… */
  readonly firstLoad = signal(true);
  /** …et boutons d'en-tête de l'onglet (aucun). */
  readonly pageActions = signal<TemplateRef<unknown> | null>(null);

  readonly rows = signal<StPendingSituationDto[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly mainTable = viewChild(DataTableComponent);

  // ── Décision : fenêtre modale de la lib (pas de confirm() natif dans l'iframe MFE) ──
  private readonly modal = inject(ModalService);
  private readonly decisionTpl = viewChild.required<TemplateRef<unknown>>('decisionTpl');
  private modalRef: ModalRef | null = null;
  readonly decision = signal<Decision>(null);
  /** Erreur affichée dans la fenêtre (422 RG-12, motif manquant…) ; `error` reste celle de la liste. */
  readonly decisionError = signal<string | null>(null);
  validation: { mode: 'MONTANT' | 'POURCENTAGE'; montant: number | null; pourcentage: number | null } =
    { mode: 'MONTANT', montant: null, pourcentage: null };
  motif = '';

  readonly modeOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    return (['MONTANT', 'POURCENTAGE'] as const)
      .map(v => ({ value: v, label: this.translate.instant('SUBCONTRACTING.SIT.MODE.' + v) }));
  });

  optNum(v: unknown): number | null {
    return v == null || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null);
  }

  /** Montant qui sera validé (le serveur recalcule). */
  validationPreview(s: StPendingSituationDto): number {
    return this.validation.mode === 'POURCENTAGE'
      ? forfaitAmount(s.montantBudget, this.validation.pourcentage)
      : Number(this.validation.montant) || 0;
  }

  /** Budget restant après cette validation (RG-12 : ne doit pas devenir négatif). */
  remainingAfter(s: StPendingSituationDto): number {
    return (Number(s.montantBudget) || 0) - (Number(s.cumulValide) || 0) - this.validationPreview(s);
  }

  // ── KPI ─────────────────────────────────────────────────────────────────
  readonly kpis = computed<{ label: string; value: number; options: MetricCardOptions }[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const l = this.rows();
    return [
      { label: t('SUBCONTRACTING.SIT_QUEUE.KPI_COUNT'), value: l.length,
        options: { icon: 'pending_actions', iconColor: 'text-warning', iconBg: 'bg-warning/10' } },
      { label: t('SUBCONTRACTING.SIT_QUEUE.KPI_OST'), value: new Set(l.map(r => r.ordreId)).size,
        options: { icon: 'assignment', iconColor: 'text-teal', iconBg: 'bg-teal/10' } },
      { label: t('SUBCONTRACTING.SIT_QUEUE.KPI_ST'), value: new Set(l.map(r => r.sousTraitantName ?? '')).size,
        options: { icon: 'group', iconColor: 'text-primary', iconBg: 'bg-primary/10' } },
    ];
  });

  // ── Recherche + filtres ─────────────────────────────────────────────────
  readonly search = signal('');
  readonly filterSt = signal('');
  readonly filterAffaire = signal('');

  onSearch(v: string): void { this.search.set(v); this.page.set(0); }

  private uniqueOptions(values: (string | null | undefined)[]) {
    return [...new Set(values.map(v => (v ?? '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b)).map(v => ({ value: v, label: v }));
  }

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { name: 'st', label: t('SUBCONTRACTING.SIT_QUEUE.COL.ST'), type: 'select', searchable: true,
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'), options: this.uniqueOptions(this.rows().map(r => r.sousTraitantName)) },
      { name: 'affaire', label: t('SUBCONTRACTING.SIT_QUEUE.COL.AFFAIRE'), type: 'select', searchable: true,
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'), options: this.uniqueOptions(this.rows().map(r => r.affaireReference)) },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      title:        t('SUBCONTRACTING.SIT_QUEUE.FILTER_TITLE'),
      applyLabel:   t('SUBCONTRACTING.ST.FILTER_APPLY'),
      cancelLabel:  t('SUBCONTRACTING.ST.MODAL.CANCEL'),
      resetLabel:   t('SUBCONTRACTING.ST.FILTER_RESET'),
      triggerLabel: t('SUBCONTRACTING.ST.FILTERS'),
      initialValues: {
        st:      this.filterSt() ? [this.filterSt()] : [],
        affaire: this.filterAffaire() ? [this.filterAffaire()] : [],
      },
    };
  });

  onFilterApply(r: FilterResult): void {
    this.filterSt.set((r['st'] as string | null) ?? '');
    this.filterAffaire.set((r['affaire'] as string | null) ?? '');
    this.page.set(0);
  }

  readonly filtered = computed<StPendingSituationDto[]>(() => {
    const q = this.search().trim().toLowerCase();
    const st = this.filterSt();
    const aff = this.filterAffaire();
    return this.rows().filter(r => {
      if (st && (r.sousTraitantName ?? '').trim() !== st) return false;
      if (aff && r.affaireReference !== aff) return false;
      if (!q) return true;
      return [r.affaireReference, r.sousTraitantName, r.referenceOst, r.titre, this.month(r), r.createdByName]
        .some(v => (v ?? '').toLowerCase().includes(q));
    });
  });

  // ── Pagination (côté client : la file arrive entière) ───────────────────
  readonly page = signal(0);
  readonly pageSize = signal(10);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  readonly paged = computed(() => {
    const start = Math.min(this.page(), this.totalPages() - 1) * this.pageSize();
    return this.filtered().slice(start, start + this.pageSize());
  });

  // ── Tableau ─────────────────────────────────────────────────────────────
  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('SUBCONTRACTING.SIT_QUEUE.COL.' + k);
    const raw = (row: TableRow) => row['_raw'] as StPendingSituationDto;
    return [
      { key: 'affaire',   label: t('AFFAIRE'),   type: 'custom', sortable: true, sortAccessor: r => raw(r).affaireReference },
      { key: 'ost',       label: t('OST'),       type: 'custom', sortable: true, sortAccessor: r => raw(r).referenceOst },
      { key: 'st',        label: t('ST'),        type: 'text',   sortable: true },
      { key: 'mois',      label: t('MOIS'),      type: 'custom', sortable: true, sortAccessor: r => raw(r).dateDebut ?? raw(r).periode },
      { key: 'pct',       label: t('PCT'),       type: 'text',   align: 'right', sortable: true,
        sortAccessor: r => raw(r).pctAvancement ?? 0 },
      { key: 'montant',   label: t('MONTANT'),   type: 'custom', align: 'right', sortable: true,
        sortAccessor: r => raw(r).montantInitial },
      { key: 'submitted', label: t('SUBMITTED'), type: 'custom', sortable: true, sortAccessor: r => raw(r).submittedAt ?? '' },
      { key: '_actions',  label: '', align: 'right', width: '4rem' },
    ];
  });

  protected readonly tableRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    return this.paged().map(r => ({
      id:        r.id,
      st:        r.sousTraitantName ?? '—',
      pct:       r.pctAvancement != null ? fmtPct(r.pctAvancement, 2) : '—',
      submitted: this.date.transform(r.submittedAt, 'dd/MM/yyyy') ?? '',
      _raw:      r,
    }));
  });

  protected readonly config = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    loading:      this.loading(),
    skeletonRows: 5,
    emptyMessage: this.translate.instant(this.rows().length
      ? 'SUBCONTRACTING.SIT_QUEUE.EMPTY_FILTERED' : 'SUBCONTRACTING.SIT_QUEUE.EMPTY'),
    ...tableTools(this.translate),
  }));

  constructor() {
    this.load();
    // Onglet quitté avec la fenêtre ouverte : elle est attachée à l'application, pas à l'onglet.
    inject(DestroyRef).onDestroy(() => this.modalRef?.close());
  }

  protected raw(row: TableRow): StPendingSituationDto { return row['_raw'] as StPendingSituationDto; }

  /** Période de la ligne de facturation : « 15/03/2026 → 12/04/2026 » (V166). */
  month(r: StPendingSituationDto): string { return situationPeriodLabel(r); }

  /** Validation et saisie : sous-traitance ACTIVE seulement ; refus aussi si SUSPENDUE (règles du serveur). */
  canValidate(r: StPendingSituationDto): boolean { return r.ordreStatut === 'ACTIVE'; }
  canRefuse(r: StPendingSituationDto): boolean { return r.ordreStatut === 'ACTIVE' || r.ordreStatut === 'SUSPENDUE'; }

  /** Menus « Actions » des lignes affichées, par id de situation : calculés une fois (même
   *  tableau d'un rendu à l'autre tant que rien ne change, sinon NG0100 en dev). */
  readonly rowMenus = computed(() => {
    this.translate.currentLang();
    this.busy();
    return new Map(this.paged().map(r => [r.id, this.rowMenu(r)]));
  });

  /** Menu « Actions » d'une ligne : valider, refuser, ouvrir la sous-traitance. */
  private rowMenu(r: StPendingSituationDto): ActionMenuItem[] {
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'validate', icon: 'task_alt', disabled: this.busy() || !this.canValidate(r),
        label: t(this.canValidate(r) ? 'SUBCONTRACTING.SIT.ACTION.VALIDATE' : 'SUBCONTRACTING.SIT_QUEUE.VALIDATE_NOT_ACTIVE') },
      { id: 'refuse', icon: 'block', variant: 'danger', disabled: this.busy() || !this.canRefuse(r),
        label: t('SUBCONTRACTING.SIT.ACTION.REFUSE') },
      { id: 'open', icon: 'open_in_new', label: t('SUBCONTRACTING.APPROVALS.OPEN') },
    ];
  }

  onRowMenu(item: ActionMenuItem, r: StPendingSituationDto): void {
    if (item.id === 'open') this.open(r);
    else if (item.id === 'validate' || item.id === 'refuse') this.openDecision(item.id, r);
  }

  openDecision(kind: 'validate' | 'refuse', s: StPendingSituationDto): void {
    const t = (k: string) => this.translate.instant(k);
    this.decisionError.set(null);
    this.motif = '';
    this.validation = { mode: 'MONTANT', montant: s.montantInitial, pourcentage: null };
    this.decision.set({ kind, situation: s });
    this.modalRef?.close();
    this.modalRef = this.modal.open({
      title: t(kind === 'validate' ? 'SUBCONTRACTING.SIT_QUEUE.MODAL_VALIDATE' : 'SUBCONTRACTING.SIT_QUEUE.MODAL_REFUSE'),
      subtitle: `${s.affaireReference} · ${s.referenceOst} · ${this.month(s)}`,
      icon: kind === 'validate' ? 'task_alt' : 'block',
      body: this.decisionTpl(),
      size: 'md',
      closeOnBackdrop: false,
      // Comme les autres pop-ups de l'app (app-daf-modal) : redimensionnable et agrandissable.
      resizable: true, maximizable: true, minWidth: '360px', minHeight: '260px',
      buttons: [
        { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: r => this.closeDecision(r) },
        { label: t(kind === 'validate' ? 'SUBCONTRACTING.SIT.ACTION.VALIDATE' : 'SUBCONTRACTING.SIT.ACTION.REFUSE'),
          variant: 'primary', icon: kind === 'validate' ? 'task_alt' : 'block', action: () => this.confirm() },
      ],
    });
  }

  private closeDecision(ref: ModalRef | null = this.modalRef): void {
    ref?.close();
    this.modalRef = null;
    this.decision.set(null);
  }

  confirm(): void {
    const d = this.decision();
    if (!d || this.busy()) return;
    const s = d.situation;
    if (d.kind === 'refuse') {
      if (!this.motif.trim()) {
        this.decisionError.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_SITUATION_MOTIF'));
        return;
      }
      this.run(this.exec.refuseSituation(s.id, this.motif.trim()));
      return;
    }
    this.run(this.exec.validateSituation(s.id, this.validation.mode === 'POURCENTAGE'
      ? { mode: 'POURCENTAGE', pourcentage: Number(this.validation.pourcentage) }
      : { mode: 'MONTANT', montant: Number(this.validation.montant) }));
  }

  /** Ouvre la sous-traitance dans l'onglet Sous-traitance de son affaire. */
  open(r: StPendingSituationDto): void {
    this.router.navigate(this.paths.affaire(r.affaireId) as string[], { queryParams: { tab: 'sous-traitance' } });
  }

  load(): void {
    this.loading.set(true);
    this.exec.pendingSituations().subscribe({
      next: r => { this.rows.set(r); this.loading.set(false); this.firstLoad.set(false); },
      error: e => {
        this.loading.set(false);
        this.firstLoad.set(false);
        this.error.set(stErrorText(this.translate, e));
      },
    });
  }

  private run(obs: ReturnType<StExecutionService['validateSituation']>): void {
    this.busy.set(true);
    this.decisionError.set(null);
    obs.subscribe({
      next: () => { this.busy.set(false); this.closeDecision(); this.load(); },
      // Fenêtre laissée ouverte : le valideur corrige (montant, motif) et réessaie.
      error: e => { this.busy.set(false); this.decisionError.set(stErrorText(this.translate, e)); },
    });
  }
}
