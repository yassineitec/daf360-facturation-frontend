import { Component, DestroyRef, TemplateRef, computed, inject, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, DafCellDirective, DataTableComponent, FilterField, FilterResult, FormFieldComponent,
  MetricCardComponent, MetricCardOptions, ModalRef, ModalService, PaginationComponent,
  SearchToolbarComponent, SearchToolbarFilterConfig, SortDirection, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { FinancePaths } from '../../../core/finance-paths';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { TableSort, delegatedSort, newestFirst, sortTableRows, tableTools, toTableSort } from '../../../shared/table-tools';
import { StExecutionService } from '../st-execution.service';
import { stErrorText } from '../st-error';
import { fmtAmt, fmtPct, situationPeriodLabel, StPendingSituationDto } from '../subcontracting.model';

type Decision = { kind: 'validate' | 'refuse'; situation: StPendingSituationDto } | null;

/** Valeur(s) d'un filtre multi-sélection (tableau, valeur seule ou vide) → liste de chaînes. */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(x => String(x ?? '')).filter(Boolean);
  return v == null || v === '' ? [] : [String(v)];
}

/**
 * Onglet « Sous-traitance » de « Validation des dépenses » (approval-hub.component.ts) :
 * les situations mensuelles soumises (EN_VALIDATION) de toutes les sous-traitances du
 * périmètre, avec les mêmes décisions que la section Situations de la fiche sous-traitance
 * (valider par montant, refuser avec motif).
 *
 * L'en-tête et le bandeau d'onglets appartiennent à la page : le bandeau est projeté via
 * [approvalTabs] sous les cartes KPI. `firstLoad` et `pageActions` : contrat avec le hub.
 */
@Component({
  selector: 'app-situation-approval-queue',
  imports: [TranslatePipe, RouterLink, ActionMenuComponent, DafCellDirective, DataTableComponent, FormFieldComponent,
            MetricCardComponent, PaginationComponent, SearchToolbarComponent,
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
  /** Validation par montant seulement (le mode pourcentage n'est plus proposé). */
  validation: { montant: number | null } = { montant: null };
  motif = '';

  optNum(v: unknown): number | null {
    return v == null || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null);
  }

  /** Touches qui donneraient un montant négatif ou en notation scientifique : ignorées. */
  blockSign(e: KeyboardEvent): void {
    if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') e.preventDefault();
  }
  /** Montant vide, nul ou négatif (collé) : erreur sous le champ, validation refusée. */
  amountInvalid(): boolean {
    const m = this.validation.montant;
    return m == null || !(Number(m) > 0);
  }

  /** Montant qui sera validé (le serveur recalcule). */
  validationPreview(s: StPendingSituationDto): number {
    return Number(this.validation.montant) || 0;
  }

  /** Budget restant après cette validation (RG-12 : ne doit pas devenir négatif). */
  remainingAfter(s: StPendingSituationDto): number {
    return (Number(s.montantBudget) || 0) - (Number(s.cumulValide) || 0) - this.validationPreview(s);
  }

  /** Pastille du mode de sous-traitance (colonne « Type »). */
  typeClass(t: string): string {
    return t === 'REGIE' ? 'bg-primary/10 text-primary'
      : t === 'LIVRABLE' ? 'bg-warning/10 text-warning' : 'bg-teal/10 text-teal';
  }
  typeIcon(t: string): string {
    return t === 'REGIE' ? 'schedule' : t === 'LIVRABLE' ? 'inventory_2' : 'payments';
  }

  /** Écart entre le montant validé et le montant soumis (négatif = réduction). */
  gapToSubmitted(s: StPendingSituationDto): number {
    return Math.round((this.validationPreview(s) - (Number(s.montantInitial) || 0)) * 1000) / 1000;
  }
  fmtGap(v: number, devise: string): string {
    return (v > 0 ? '+' : '\u2212') + this.fmtAmt(Math.abs(v), devise);
  }
  /** Largeur (%) d'un segment de la jauge budget, après `offset` déjà occupé. */
  barPct(s: StPendingSituationDto, value: number, offset = 0): number {
    const budget = Number(s.montantBudget) || 0;
    if (budget <= 0) return 0;
    const start = Math.min(100, Math.max(0, (Number(offset) || 0) / budget * 100));
    const w = Math.max(0, (Number(value) || 0) / budget * 100);
    return Math.min(100 - start, w);
  }

  // ── KPI ─────────────────────────────────────────────────────────────────
  readonly kpis = computed<{ label: string; value: number; options: MetricCardOptions }[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Après recherche et filtres : les tuiles suivent la liste affichée.
    const l = this.filtered();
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
  readonly filterSt = signal<string[]>([]);
  readonly filterAffaire = signal<string[]>([]);
  readonly filterType = signal<string[]>([]);

  onSearch(v: string): void { this.search.set(v); this.page.set(0); }

  private uniqueOptions(values: (string | null | undefined)[]) {
    return [...new Set(values.map(v => (v ?? '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b)).map(v => ({ value: v, label: v }));
  }

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { name: 'st', label: t('SUBCONTRACTING.SIT_QUEUE.COL.ST'), type: 'multiselect', searchable: true,
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'), options: this.uniqueOptions(this.rows().map(r => r.sousTraitantName)) },
      { name: 'affaire', label: t('SUBCONTRACTING.SIT_QUEUE.COL.AFFAIRE'), type: 'multiselect', searchable: true,
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'), options: this.uniqueOptions(this.rows().map(r => r.affaireReference)) },
      { name: 'type', label: t('SUBCONTRACTING.SIT_QUEUE.COL.TYPE'), type: 'multiselect',
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'),
        options: (['FORFAIT', 'REGIE', 'LIVRABLE'] as const)
          .filter(v => this.rows().some(r => r.typeContrat === v))
          .map(v => ({ value: v, label: t('SUBCONTRACTING.WF.TYPE.' + v) })) },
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
        st:      this.filterSt(),
        affaire: this.filterAffaire(),
        type:    this.filterType(),
      },
    };
  });

  onFilterApply(r: FilterResult): void {
    this.filterSt.set(many(r['st']));
    this.filterAffaire.set(many(r['affaire']));
    this.filterType.set(many(r['type']));
    this.page.set(0);
  }

  readonly filtered = computed<StPendingSituationDto[]>(() => {
    const q = this.search().trim().toLowerCase();
    const st = this.filterSt();
    const aff = this.filterAffaire();
    const type = this.filterType();
    return this.rows().filter(r => {
      if (st.length && !st.includes((r.sousTraitantName ?? '').trim())) return false;
      if (aff.length && !aff.includes(r.affaireReference ?? '')) return false;
      if (type.length && !type.includes(r.typeContrat ?? '')) return false;
      if (!q) return true;
      const typeLabel = r.typeContrat ? this.translate.instant('SUBCONTRACTING.WF.TYPE.' + r.typeContrat) : '';
      return [r.affaireReference, r.sousTraitantName, r.referenceOst, r.titre, typeLabel, this.month(r), r.createdByName]
        .some(v => (v ?? '').toLowerCase().includes(q));
    });
  });

  // ── Pagination (côté client : la file arrive entière) ───────────────────
  readonly page = signal(0);
  readonly pageSize = signal(10);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  /** Situations de la page affichée, dans l'ordre du tri (cf. `tableRows`). */
  readonly paged = computed(() => this.tableRows().map(r => r['_raw'] as StPendingSituationDto));

  /** Tri d'en-tête : appliqué à TOUTE la file filtrée avant la découpe en pages. */
  readonly sort = signal<TableSort | null>(null);

  onSortChange(key: string, dir: SortDirection): void {
    this.sort.set(toTableSort({ key, dir }));
    this.page.set(0);
  }

  // ── Tableau ─────────────────────────────────────────────────────────────
  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('SUBCONTRACTING.SIT_QUEUE.COL.' + k);
    const raw = (row: TableRow) => row['_raw'] as StPendingSituationDto;
    return [
      { key: 'affaire',   label: t('AFFAIRE'),   type: 'custom', sortable: true, sortAccessor: r => raw(r).affaireReference },
      { key: 'ost',       label: t('OST'),       type: 'custom', sortable: true, sortAccessor: r => raw(r).referenceOst },
      { key: 'type',      label: t('TYPE'),      type: 'custom', sortable: true, sortAccessor: r => raw(r).typeContrat ?? '' },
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

  /**
   * Page affichée : toutes les lignes filtrées, triées, PUIS découpées — la lib ne trie
   * plus elle-même (`manualSort`), sinon elle ne réordonnait que les lignes de la page.
   */
  protected readonly tableRows = computed<TableRow[]>(() => {
    const sorted = sortTableRows(this.allTableRows(), this.columns(), this.sort());
    const start = Math.min(this.page(), this.totalPages() - 1) * this.pageSize();
    return sorted.slice(start, start + this.pageSize());
  });

  private readonly allTableRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    return this.filtered().map(r => ({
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
    ...delegatedSort(untracked(this.sort)),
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
    this.validation = { montant: s.montantInitial };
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
    if (this.amountInvalid()) {
      this.decisionError.set(this.translate.instant('SUBCONTRACTING.SIT.MONTANT_POSITIF'));
      return;
    }
    this.run(this.exec.validateSituation(s.id, { mode: 'MONTANT', montant: Number(this.validation.montant) }));
  }

  /** Ouvre la sous-traitance dans l'onglet Sous-traitance de son affaire. */
  open(r: StPendingSituationDto): void {
    this.router.navigate(this.paths.affaire(r.affaireId) as string[], { queryParams: { tab: 'sous-traitance' } });
  }

  load(): void {
    this.loading.set(true);
    this.exec.pendingSituations().subscribe({
      next: r => { this.rows.set(newestFirst(r, x => x.submittedAt, x => x.id)); this.loading.set(false); this.firstLoad.set(false); },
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
