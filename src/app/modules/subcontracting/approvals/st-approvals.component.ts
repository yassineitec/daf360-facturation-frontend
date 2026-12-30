import { Component, computed, inject, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { FinancePaths } from '../../../core/finance-paths';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ActionMenuItem, ButtonComponent, DafCellDirective, DataTableComponent, FilterField, FilterResult, FormFieldComponent,
  MetricCardComponent, MetricCardOptions, PageComponent, PageHeaderComponent, PaginationComponent,
  SearchToolbarComponent, SearchToolbarFilterConfig, SortDirection, TabItem, TableColumn, TableConfig, TableRow, TabsComponent,
} from '@khalilrebhiitec/daf360';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { TableSort, delegatedSort, newestFirst, sortTableRows, tableTools, toTableSort } from '../../../shared/table-tools';
import { StWorkflowService } from '../st-workflow.service';
import { fmtAmt, StCircuitPhase, StPendingApprovalDto } from '../subcontracting.model';
import { stCircuitLabel } from '../subcontracting-display';
import { StCounterLinesComponent } from '../workflow/st-counter-lines.component';

type PhaseTab = 'all' | StCircuitPhase;
const PHASES: StCircuitPhase[] = ['INITIALE', 'NEGOCIATION', 'FINALE', 'AVENANT'];

/** Jour local 'YYYY-MM-DD' — jamais `toISOString()`, qui décale d'un jour en UTC. */
function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Valeur(s) d'un filtre multi-sélection (tableau, valeur seule ou vide) → liste de chaînes. */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(x => String(x ?? '')).filter(Boolean);
  return v == null || v === '' ? [] : [String(v)];
}

/**
 * « Sous-traitances à valider » — même gabarit que la validation de facturation
 * (/finance/billing/approval) : en-tête, cartes KPI (total puis une par phase), onglets
 * soulignés par phase, bandeau blanc recherche + filtres + outils du tableau, daf-data-table
 * aux cellules typées (mêmes classes `cell-*`), pagination.
 */
@Component({
  selector: 'app-st-approvals',
  imports: [TranslatePipe, RouterLink, StCounterLinesComponent, ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent,
            MetricCardComponent, PageComponent, PageHeaderComponent, PaginationComponent, SearchToolbarComponent,
            TabsComponent, RowActionsMenuComponent, DisplayCurrencyPipe],
  // Devise d'affichage comme les autres pages Finance : chaque montant converti au taux moyen
  // du mois de sa soumission (taux mensuels du P&L), « ≈ » si le taux est provisoire.
  providers: [DatePipe, { provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './st-approvals.component.html',
  // Mêmes classes de cellules que la file de validation de facturation.
  styleUrl: '../../affaires/billing/approval-queue.component.scss',
})
export class StApprovalsComponent {
  private readonly wf = inject(StWorkflowService);
  private readonly router = inject(Router);
  protected readonly paths = inject(FinancePaths);
  private readonly translate = inject(TranslateService);
  private readonly display = inject(CurrencyDisplayService);
  /** Devise d'affichage (sélecteur « Devise » de la barre latérale). */
  readonly currency = computed(() => this.display.selectedCurrency());

  readonly rows = signal<StPendingApprovalDto[]>([]);
  readonly loading = signal(true);
  readonly rejecting = signal<number | null>(null);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  readonly fmtAmt = fmtAmt;
  reason = '';
  /** Refus d'une proposition du sous-traitant (phase NEGOCIATION) : contre-proposition d'ARX. */
  newAmount = 0;
  private readonly date = inject(DatePipe);

  /** Le tableau rendu — passé à la barre de recherche (`[table]`) pour ses outils. */
  readonly mainTable = viewChild(DataTableComponent);

  /** Ligne dont le refus attend son motif (panneau au-dessus du tableau). */
  readonly rejectingRow = computed(() => this.rows().find(r => r.stepId === this.rejecting()) ?? null);

  // ── KPI ─────────────────────────────────────────────────────────────────
  /** Compteurs sur la file APRÈS recherche et filtres (toutes phases) : ils suivent la liste. */
  private count(p: StCircuitPhase): number { return this.filteredAllPhases().filter(r => r.phase === p).length; }

  readonly kpis = computed<{ label: string; value: number; options: MetricCardOptions }[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { label: t('SUBCONTRACTING.APPROVALS.KPI_TOTAL'), value: this.filteredAllPhases().length,
        options: { icon: 'pending_actions', iconColor: 'text-primary', iconBg: 'bg-primary/10' } },
      { label: t('SUBCONTRACTING.WF.PHASE.INITIALE'), value: this.count('INITIALE'),
        options: { icon: 'fact_check', iconColor: 'text-teal', iconBg: 'bg-teal/10' } },
      { label: t('SUBCONTRACTING.WF.PHASE.NEGOCIATION'), value: this.count('NEGOCIATION'),
        options: { icon: 'handshake', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' } },
      { label: t('SUBCONTRACTING.WF.PHASE.FINALE'), value: this.count('FINALE'),
        options: { icon: 'task_alt', iconColor: 'text-warning', iconBg: 'bg-warning/10' } },
      // Avenants masqués pour l'instant (demande du 2026-12-15) — décommenter pour les réafficher
      // (et repasser la grille des cartes à xl:grid-cols-5 dans le gabarit).
      // { label: t('SUBCONTRACTING.APPROVALS.KPI_AVENANTS'), value: this.count('AVENANT'),
      //   options: { icon: 'post_add', iconColor: 'text-error', iconBg: 'bg-error/10' } },
    ];
  });

  // ── Onglets par phase ───────────────────────────────────────────────────
  readonly activeTab = signal<PhaseTab>('all');

  readonly tabItems = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'all',         label: t('SUBCONTRACTING.APPROVALS.TAB_ALL') },
      { id: 'INITIALE',    label: t('SUBCONTRACTING.WF.PHASE.INITIALE') },
      { id: 'NEGOCIATION', label: t('SUBCONTRACTING.WF.PHASE.NEGOCIATION') },
      { id: 'FINALE',      label: t('SUBCONTRACTING.WF.PHASE.FINALE') },
      // Onglet Avenants masqué pour l'instant (demande du 2026-12-15).
      // { id: 'AVENANT',     label: t('SUBCONTRACTING.APPROVALS.KPI_AVENANTS') },
    ];
  });

  onTabChange(id: string): void {
    this.activeTab.set((PHASES as string[]).includes(id) ? id as StCircuitPhase : 'all');
    this.page.set(0);
  }

  // ── Recherche + filtres ─────────────────────────────────────────────────
  readonly search = signal('');
  readonly filterSt = signal<string[]>([]);
  readonly filterAffaire = signal<string[]>([]);
  readonly filterSubmitted = signal<Date[] | null>(null);

  onSearch(v: string): void { this.search.set(v); this.page.set(0); }

  private uniqueOptions(values: (string | null | undefined)[]) {
    return [...new Set(values.map(v => (v ?? '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b)).map(v => ({ value: v, label: v }));
  }

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { name: 'st', label: t('SUBCONTRACTING.APPROVALS.COL.ST'), type: 'multiselect', searchable: true,
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'), options: this.uniqueOptions(this.rows().map(r => r.sousTraitantName)) },
      { name: 'affaire', label: t('SUBCONTRACTING.APPROVALS.COL.AFFAIRE'), type: 'multiselect', searchable: true,
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'), options: this.uniqueOptions(this.rows().map(r => r.affaireReference)) },
      { name: 'submitted', label: t('SUBCONTRACTING.APPROVALS.COL.SUBMITTED'), type: 'daterange' },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      title:        t('SUBCONTRACTING.APPROVALS.FILTER_TITLE'),
      applyLabel:   t('SUBCONTRACTING.ST.FILTER_APPLY'),
      cancelLabel:  t('SUBCONTRACTING.ST.MODAL.CANCEL'),
      resetLabel:   t('SUBCONTRACTING.ST.FILTER_RESET'),
      triggerLabel: t('SUBCONTRACTING.ST.FILTERS'),
      initialValues: {
        st:        this.filterSt(),
        affaire:   this.filterAffaire(),
        submitted: this.filterSubmitted(),
      },
    };
  });

  onFilterApply(r: FilterResult): void {
    this.filterSt.set(many(r['st']));
    this.filterAffaire.set(many(r['affaire']));
    const d = r['submitted'];
    this.filterSubmitted.set(Array.isArray(d) && d.length ? d as Date[] : null);
    this.page.set(0);
  }

  /** Lignes de l'onglet actif, après recherche et filtres. */
  readonly filtered = computed<StPendingApprovalDto[]>(() => {
    const tab = this.activeTab();
    return this.filteredAllPhases().filter(r => tab === 'all' || r.phase === tab);
  });

  /** Recherche et filtres appliqués, toutes phases : base des KPI et compteurs d'onglets. */
  readonly filteredAllPhases = computed<StPendingApprovalDto[]>(() => {
    const q = this.search().trim().toLowerCase();
    const st = this.filterSt();
    const aff = this.filterAffaire();
    const range = this.filterSubmitted();
    const from = range?.length ? isoDay(range[0]) : null;
    const to = range?.length ? isoDay(range[1] ?? range[0]) : null;
    return this.rows().filter(r => {
      if (st.length && !st.includes((r.sousTraitantName ?? '').trim())) return false;
      if (aff.length && !aff.includes(r.affaireReference ?? '')) return false;
      if (from && to) {
        const day = (r.submittedAt ?? '').slice(0, 10);
        if (!day || day < from || day > to) return false;
      }
      if (!q) return true;
      return [r.affaireReference, r.sousTraitantName, r.referenceOst, r.titre, r.roleCode, this.phaseLabel(r)]
        .some(v => (v ?? '').toLowerCase().includes(q));
    });
  });

  // ── Pagination (côté client : la file arrive entière) ───────────────────
  readonly page = signal(0);
  readonly pageSize = signal(10);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));

  // ── Tableau ─────────────────────────────────────────────────────────────
  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'affaire',   label: t('SUBCONTRACTING.APPROVALS.COL.AFFAIRE'), type: 'custom', sortable: true,
        sortAccessor: row => (row['_raw'] as StPendingApprovalDto).affaireReference },
      { key: 'ost',       label: t('SUBCONTRACTING.APPROVALS.COL.OST'),     type: 'custom', sortable: true,
        sortAccessor: row => (row['_raw'] as StPendingApprovalDto).referenceOst },
      { key: 'st',        label: t('SUBCONTRACTING.APPROVALS.COL.ST'),      type: 'text', sortable: true },
      { key: 'phase',     label: t('SUBCONTRACTING.APPROVALS.COL.PHASE'),   type: 'custom', sortable: true,
        sortAccessor: row => row['phase'] as string },
      { key: 'montant',   label: t('SUBCONTRACTING.APPROVALS.COL.MONTANT'), type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as StPendingApprovalDto).montantEur },
      { key: 'step',      label: t('SUBCONTRACTING.APPROVALS.COL.STEP'),    type: 'custom' },
      { key: 'submitted', label: t('SUBCONTRACTING.APPROVALS.COL.SUBMITTED'), type: 'custom', sortable: true,
        sortAccessor: row => (row['_raw'] as StPendingApprovalDto).submittedAt ?? '' },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
  });

  /** Entrées du menu ⋮ — les mêmes sur chaque ligne ; valider / refuser grisés pendant un appel. */
  protected readonly rowMenu = computed<ActionMenuItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const busy = this.busy();
    return [
      { id: 'approve', icon: 'task_alt',    label: t('SUBCONTRACTING.WF.ACTION.APPROVE'), disabled: busy },
      { id: 'reject',  icon: 'block',       label: t('SUBCONTRACTING.WF.ACTION.REJECT'),  disabled: busy, variant: 'danger' },
      { id: 'open',    icon: 'open_in_new', label: t('SUBCONTRACTING.APPROVALS.OPEN') },
    ];
  });

  protected onRowMenu(r: StPendingApprovalDto, item: ActionMenuItem): void {
    switch (item.id) {
      case 'approve': this.approve(r); break;
      case 'reject':  this.startReject(r); break;
      case 'open':    this.open(r); break;
    }
  }

  /** Tri d'en-tête : appliqué à TOUTE la file filtrée avant la découpe en pages. */
  readonly sort = signal<TableSort | null>(null);

  onSortChange(key: string, dir: SortDirection): void {
    this.sort.set(toTableSort({ key, dir }));
    this.page.set(0);
  }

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
      id:        r.stepId,
      st:        r.sousTraitantName ?? '—',
      phase:     this.phaseLabel(r),
      // Montant d'origine rappelé sous le montant converti quand les devises diffèrent.
      origin:    r.devise.toUpperCase() === this.currency().toUpperCase() ? '' : fmtAmt(r.montant, r.devise),
      step:      `${r.roleCode} (${r.stepOrder}/${r.stepCount})`,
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
      ? 'SUBCONTRACTING.APPROVALS.EMPTY_FILTERED' : 'SUBCONTRACTING.APPROVALS.EMPTY'),
    ...tableTools(this.translate),
    ...delegatedSort(untracked(this.sort)),
  }));

  constructor() { this.load(); }

  protected raw(row: TableRow): StPendingApprovalDto { return row['_raw'] as StPendingApprovalDto; }

  startReject(r: StPendingApprovalDto): void { this.rejecting.set(r.stepId); this.reason = ''; this.newAmount = 0; this.error.set(null); }

  asNum(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  load(): void {
    this.loading.set(true);
    this.wf.pending().subscribe({ next: r => { this.rows.set(newestFirst(r, x => x.submittedAt, x => x.stepId)); this.loading.set(false); }, error: e => { this.loading.set(false); this.fail(e); } });
  }

  approve(r: StPendingApprovalDto): void {
    this.error.set(null);
    this.busy.set(true);
    this.wf.approve(r.ordreId, r.stepId).subscribe({ next: () => { this.busy.set(false); this.load(); }, error: e => this.fail(e) });
  }

  confirmReject(r: StPendingApprovalDto): void {
    const nego = r.phase === 'NEGOCIATION';
    if (nego && !(Number(this.newAmount) > 0)) {
      this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_NOUVEAU_MONTANT')); return;
    }
    if (!nego && !this.reason.trim()) { this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_REFUS_MOTIF')); return; }
    this.error.set(null);
    this.busy.set(true);
    const call = nego ? this.wf.reject(r.ordreId, r.stepId, this.reason.trim() || null, Number(this.newAmount))
                      : this.wf.reject(r.ordreId, r.stepId, this.reason.trim());
    call.subscribe({
      next: () => { this.busy.set(false); this.rejecting.set(null); this.reason = ''; this.load(); },
      error: e => this.fail(e),
    });
  }

  open(r: StPendingApprovalDto): void {
    this.router.navigate(this.paths.affaire(r.affaireId) as string[], { queryParams: { tab: 'sous-traitance' } });
  }

  /** « Validation finale », « Avenant n°2 », « Validation de la proposition — tour 3 »… */
  phaseLabel(r: StPendingApprovalDto): string { return stCircuitLabel(this.translate, r); }

  /** 422 → libellé de la règle s'il existe, sinon `detail` ; 403 → accès refusé. */
  private fail(e: unknown): void {
    this.busy.set(false);
    const { key, detail } = StWorkflowService.errorKey(e);
    const translated = key ? this.translate.instant(key) : null;
    if (translated && translated !== key) { this.error.set(translated); return; }
    const status = (e as { status?: number })?.status;
    this.error.set(status === 403 ? this.translate.instant('ERRORS.FORBIDDEN')
      : detail || this.translate.instant('ERRORS.SERVER'));
  }
}
