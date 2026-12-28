import { Component, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  DafCellDirective, DataTableComponent, StatusBadgeComponent, ButtonComponent, FieldMessageComponent, MetricCardComponent, ModalRef, ModalService,
  PageComponent, PageHeaderComponent, SearchToolbarComponent, SectionCardComponent, TabsComponent, tabParam,
} from '@khalilrebhiitec/daf360';
import type {
  ActionMenuItem, BadgeCell, BreadcrumbItem, MetricCardOptions, MetricDelta, PageHeaderBadge, TabItem,
  TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { tableTools } from '../../../shared/table-tools';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { FinancePaths } from '../../../core/finance-paths';
import { UserStore } from '../../../core/user.store';
import { StContactService } from '../st-contact.service';
import { StExecutionService } from '../st-execution.service';
import { stErrorText } from '../st-error';
import { SubcontractingService } from '../subcontracting.service';
import {
  fmtAmt, fmtPct, SousTraitantDto, StContactDto, StSyntheseDetailDto,
} from '../subcontracting.model';

interface DetailField { label: string; value: string; href?: string; }
interface KpiTile { label: string; value: string; delta: MetricDelta | null; options: MetricCardOptions; }

/**
 * Fiche sous-traitant (`subcontracting/:id?tab=overview`) — même squelette que la fiche
 * client : à gauche (30 %, sticky) le titre, l'identité et les actions ; à droite les KPI,
 * puis les onglets Vue générale (synthèse par affaire et sous-traitance), Contacts, Suivi.
 *
 * Les montants viennent de GET /sous-traitants/{id}/synthese (déjà convertis par le serveur
 * dans la devise d'affichage, taux mensuels du P&L). Il n'y a pas d'appel « un sous-traitant » :
 * la fiche est prise dans la liste du périmètre du rôle.
 */
@Component({
  selector: 'app-st-detail',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, SectionCardComponent, MetricCardComponent,
    TabsComponent, ButtonComponent, StatusBadgeComponent, FieldMessageComponent,
    DataTableComponent, DafCellDirective, RowActionsMenuComponent, SearchToolbarComponent,
  ],
  providers: [{ provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './st-detail.component.html',
})
export class StDetailComponent implements OnInit {
  private readonly svc        = inject(SubcontractingService);
  private readonly exec       = inject(StExecutionService);
  private readonly contactSvc = inject(StContactService);
  private readonly display    = inject(CurrencyDisplayService);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly paths      = inject(FinancePaths);
  private readonly modal      = inject(ModalService);
  private readonly userStore  = inject(UserStore);
  private readonly translate  = inject(TranslateService);

  readonly fmtAmt = fmtAmt;
  readonly fmtPct = fmtPct;

  readonly id          = signal<number | null>(null);
  readonly st          = signal<SousTraitantDto | null>(null);
  readonly isLoading   = signal(true);
  readonly loadError   = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);

  readonly synthese        = signal<StSyntheseDetailDto | null>(null);
  readonly syntheseLoading = signal(false);
  readonly contacts        = signal<StContactDto[]>([]);
  readonly contactsLoading = signal(false);

  readonly canManage = computed(() => this.userStore.hasPermission('FACT_MANAGE_ST'));
  readonly currency  = computed(() => this.display.selectedCurrency());

  // ── Onglets ─────────────────────────────────────────────────────────────
  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(`SUBCONTRACTING.ST.DETAIL.TABS.${k}`);
    return [
      { id: 'overview', label: t('OVERVIEW') },
      { id: 'contact',  label: t('CONTACT')  },
      { id: 'trace',    label: t('TRACE')    },
    ];
  });
  /** Adossé à ?tab= : survit au rechargement et au précédent. */
  activeTab = tabParam(computed(() => this.tabs().map(t => t.id)), 'overview');

  /** Synthèse rechargée quand la devise d'affichage change. */
  private synSeq = 0;
  private readonly synReload = effect(() => {
    const id = this.id();
    const cur = this.currency();
    if (id == null) return;
    untracked(() => {
      const seq = ++this.synSeq;
      this.syntheseLoading.set(true);
      this.exec.syntheseDetail(id, cur).subscribe({
        next: d => { if (seq === this.synSeq) { this.synthese.set(d); this.syntheseLoading.set(false); } },
        error: e => {
          if (seq !== this.synSeq) return;
          this.syntheseLoading.set(false);
          this.actionError.set(stErrorText(this.translate, e));
        },
      });
    });
  });

  ngOnInit(): void {
    const id = Number(this.route.snapshot.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      this.loadError.set(this.translate.instant('SUBCONTRACTING.ST.DETAIL.NOT_FOUND'));
      this.isLoading.set(false);
      return;
    }
    this.id.set(id);
    this.loadSt(id);
    this.loadContacts(id);
  }

  private loadSt(id: number): void {
    this.svc.listSousTraitants(null).subscribe({
      next: list => {
        const st = list.find(s => s.id === id) ?? null;
        this.st.set(st);
        if (!st) this.loadError.set(this.translate.instant('SUBCONTRACTING.ST.DETAIL.NOT_FOUND'));
        this.isLoading.set(false);
      },
      error: () => {
        this.loadError.set(this.translate.instant('SUBCONTRACTING.ST.ERROR_LOAD'));
        this.isLoading.set(false);
      },
    });
  }

  private loadContacts(id: number): void {
    this.contactsLoading.set(true);
    this.contactSvc.list(id).subscribe({
      next: list => { this.contacts.set(list); this.contactsLoading.set(false); },
      error: () => this.contactsLoading.set(false),
    });
  }

  // ── En-tête ─────────────────────────────────────────────────────────────
  readonly headerSubtitle = computed(() => {
    const s = this.st();
    return s ? [s.country, s.city].filter(Boolean).join(' · ') : '';
  });

  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    const s = this.st();
    if (!s) return [];
    this.translate.currentLang();
    const badges: PageHeaderBadge[] = [{
      label:   this.translate.instant(s.isActive ? 'SUBCONTRACTING.ST.ACTIVE' : 'SUBCONTRACTING.ST.INACTIVE'),
      variant: s.isActive ? 'success' : 'neutral',
      dot:     true,
    }];
    const n = this.synthese()?.affaires.length ?? 0;
    if (n) badges.push({ label: this.translate.instant('SUBCONTRACTING.ST.DETAIL.AFFAIRES_BADGE', { n }), icon: 'work', variant: 'neutral' });
    return badges;
  });

  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();
    // Sans `link` : le clic passe par `onCrumb`, qui rouvre l'onglet Sous-traitants (?tab=st).
    return [
      { label: this.translate.instant('SUBCONTRACTING.ST.DETAIL.BACK_TO_LIST') },
      { label: this.st()?.name ?? '' },
      // Dernier fil = onglet daf-tabs actif ; le nom ramène au premier onglet (onCrumb).
      ...this.tabCrumb(),
    ];
  });

  private tabCrumb(): BreadcrumbItem[] {
    const tab = this.tabs().find(t => t.id === this.activeTab());
    return tab ? [{ label: tab.label }] : [];
  }

  onCrumb(item: BreadcrumbItem): void {
    const crumbs = this.breadcrumbs();
    if (crumbs.length > 2 && item === crumbs[1]) {
      const first = this.tabs()[0]?.id;
      if (first) this.activeTab.set(first);
      return;
    }
    if (item.label === crumbs[0].label) this.goToList();
  }

  goToList(): void {
    this.router.navigate(['..'], { relativeTo: this.route, queryParams: { tab: 'st' } });
  }

  // ── Identité ────────────────────────────────────────────────────────────
  readonly identityFields = computed<DetailField[]>(() => {
    this.translate.currentLang();
    const s = this.st();
    if (!s) return [];
    const dash = (v: string | null | undefined) => (v && v.trim()) || '—';
    const address = [s.address, [s.postalCode, s.city].filter(Boolean).join(' ')].filter(v => v && v.trim()).join(', ');
    const inter = s.stType === 'INTER_COMPANY';
    const type = this.translate.instant('SUBCONTRACTING.ST.TYPE.' + (inter ? 'INTER_COMPANY' : 'THIRD_PARTY'));
    return [
      { label: 'SUBCONTRACTING.ST.TYPE.LABEL',      value: type },
      { label: 'SUBCONTRACTING.ST.TABLE.EMAIL',   value: dash(s.contactEmail), href: s.contactEmail ? `mailto:${s.contactEmail}` : undefined },
      { label: 'SUBCONTRACTING.ST.TABLE.PHONE',   value: dash(s.contactPhone) },
      { label: 'SUBCONTRACTING.ST.TABLE.TAX_ID',  value: dash(s.taxId) },
      { label: 'SUBCONTRACTING.ST.MODAL.CURRENCY', value: dash(s.currency) },
      { label: 'SUBCONTRACTING.ST.TABLE.COUNTRY', value: dash(s.country) },
      { label: 'SUBCONTRACTING.ST.ADDRESS',       value: dash(address) },
    ];
  });

  // ── KPI ─────────────────────────────────────────────────────────────────
  readonly kpiTiles = computed<KpiTile[]>(() => {
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant(`SUBCONTRACTING.KPI.${k}`, p);
    const d = this.synthese();
    const tot = d?.total;
    const cur = d?.currency ?? this.currency() ?? 'EUR';
    const amt = (v: number | undefined) => (d ? (d.fxApproximate ? '≈ ' : '') + fmtAmt(v ?? 0, cur) : '—');
    const neutral = (value: string): MetricDelta => ({ value, direction: 'neutral' });
    const pctPaye = tot && tot.valide ? (tot.paye * 100) / tot.valide : null;
    return [
      { label: t('BUDGET'), value: amt(tot?.budget), delta: null,
        options: { icon: 'account_balance_wallet', iconColor: 'text-primary', iconBg: 'bg-primary/10', help: t('BUDGET_HELP') } },
      { label: t('VALIDE'), value: amt(tot?.valide),
        delta: tot?.pctAvancement != null ? neutral(t('VALIDE_DELTA', { pct: fmtPct(tot.pctAvancement) })) : null,
        options: { icon: 'task_alt', iconColor: 'text-teal', iconBg: 'bg-teal/10', valueColor: 'text-primary', help: t('VALIDE_HELP') } },
      { label: t('PAYE'), value: amt(tot?.paye),
        delta: pctPaye != null ? neutral(t('PAYE_DELTA', { pct: fmtPct(pctPaye) })) : null,
        options: { icon: 'payments', iconColor: 'text-secondary', iconBg: 'bg-secondary/10', valueColor: 'text-secondary', help: t('PAYE_HELP') } },
      { label: t('RESTE_PAYER'), value: amt(tot?.resteAPayer), delta: null,
        options: { icon: 'schedule', iconColor: 'text-error', iconBg: 'bg-error/10', help: t('RESTE_PAYER_HELP') } },
    ];
  });

  // ── Vue générale : tableau de la lib (daf-data-table), une ligne par sous-traitance ──
  readonly ordresColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(`SUBCONTRACTING.SYN.COL.${k}`);
    const cur = this.synthese()?.currency ?? this.currency() ?? 'EUR';
    const money = { locale: 'fr-FR', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 };
    return [
      { key: 'affaire', label: t('AFFAIRES'),       type: 'custom', sortable: true, sortAccessor: (r: TableRow) => r['affaireRef'] as string },
      { key: 'ordre',   label: t('ORDRE'),          type: 'custom', sortable: true, sortAccessor: (r: TableRow) => r['ordreRef'] as string },
      { key: 'statut',  label: t('STATUT'),         type: 'badge',  sortable: true, sortAccessor: (r: TableRow) => r['statutCode'] as string },
      { key: 'budget',  label: t('BUDGET'),         type: 'currency', align: 'right', sortable: true, format: money },
      { key: 'valide',  label: t('VALIDE'),         type: 'currency', align: 'right', sortable: true, format: money },
      { key: 'paye',    label: t('PAYE'),           type: 'currency', align: 'right', sortable: true, format: money },
      { key: 'pct',     label: t('AVANCEMENT'),     type: 'number', align: 'right', sortable: true,
        format: { locale: 'fr-FR', minimumFractionDigits: 1, maximumFractionDigits: 1, suffix: ' %' } },
      { key: 'resteF',  label: t('RESTE_FACTURER'), type: 'currency', align: 'right', sortable: true, format: money },
      { key: 'resteP',  label: t('RESTE_PAYER'),    type: 'currency', align: 'right', sortable: true, format: money },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
  });

  /** Le tableau rendu — passé à `daf-search-toolbar` (`[table]`) : réinitialiser + colonnes à droite. */
  readonly ordresTable = viewChild(DataTableComponent);

  /** Recherche locale dans le tableau : affaire, sous-traitance, intitulés et statut. */
  readonly ordresSearch = signal('');

  readonly ordresRows = computed<TableRow[]>(() => {
    const q = this.ordresSearch().trim().toLowerCase();
    const rows = this.allOrdresRows();
    if (!q) return rows;
    return rows.filter(r =>
      [r['affaireRef'], r['affaireLib'], r['ordreRef'], r['ordreTitre'], (r['statut'] as BadgeCell).label]
        .some(v => String(v ?? '').toLowerCase().includes(q)));
  });

  private readonly allOrdresRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const d = this.synthese();
    if (!d) return [];
    const variant = (s: string): BadgeCell['options']['variant'] =>
      s === 'ACTIVE' ? 'success' : s === 'SUSPENDUE' ? 'warning' : 'neutral';
    return d.affaires.flatMap(a => a.ordres.map(o => ({
      id:         o.ordreId,
      affaireId:  a.affaireId,
      affaireRef: a.affaireReference ?? '',
      affaireLib: a.affaireIntitule ?? '',
      ordreRef:   o.referenceOst,
      ordreTitre: o.titre ?? '',
      missingFx:  o.missingFx,
      statutCode: o.statut,
      statut: {
        label:   this.translate.instant(`SUBCONTRACTING.WF.STATUT.${o.statut}`),
        options: { variant: variant(o.statut), dot: true, size: 'sm' },
      } satisfies BadgeCell,
      budget: o.montants?.budget ?? null,
      valide: o.montants?.valide ?? null,
      paye:   o.montants?.paye ?? null,
      pct:    o.montants?.pctAvancement ?? null,
      resteF: o.montants?.resteAFacturer ?? null,
      resteP: o.montants?.resteAPayer ?? null,
    })));
  });

  readonly ordresConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    loading:      this.syntheseLoading() && !this.synthese(),
    skeletonRows: 4,
    emptyMessage: this.translate.instant(this.ordresSearch().trim()
      ? 'SUBCONTRACTING.ST.DETAIL.NO_MATCH' : 'SUBCONTRACTING.ST.DETAIL.NO_ORDERS'),
    ...tableTools(this.translate),
  }));

  /** Menu ⋮ d'une ligne de sous-traitance : une seule entrée, ouvrir l'affaire. */
  readonly ordreMenu = computed<ActionMenuItem[]>(() => {
    this.translate.currentLang();
    return [{ id: 'openAffaire', icon: 'open_in_new', label: this.translate.instant('SUBCONTRACTING.ST.DETAIL.SHOW_AFFAIRE') }];
  });

  onOrdreMenu(row: TableRow, item: ActionMenuItem): void {
    if (item.id === 'openAffaire') this.openAffaire(row['affaireId'] as number);
  }

  /** Nombre de sous-traitances engagées, toutes affaires confondues. */
  readonly nbOrdres = computed(() =>
    (this.synthese()?.affaires ?? []).reduce((n, a) => n + a.ordres.length, 0));

  // ── Contacts ────────────────────────────────────────────────────────────
  contactMeta(c: StContactDto): string {
    return [c.fonction, c.phone].filter(Boolean).join(' · ');
  }

  // ── Suivi ───────────────────────────────────────────────────────────────
  readonly traceFields = computed<DetailField[]>(() => {
    const s = this.st();
    if (!s) return [];
    this.translate.currentLang();
    const created = s.createdAt ? new Date(s.createdAt) : null;
    return [
      { label: 'SUBCONTRACTING.ST.DETAIL.TRACE.CREATED_AT',
        value: created && !isNaN(created.getTime()) ? created.toLocaleDateString('fr-FR') : '—' },
      { label: 'SUBCONTRACTING.ST.DETAIL.TRACE.STATUS',
        value: this.translate.instant(s.isActive ? 'SUBCONTRACTING.ST.ACTIVE' : 'SUBCONTRACTING.ST.INACTIVE') },
      { label: 'SUBCONTRACTING.ST.DETAIL.TRACE.AFFAIRES', value: String(this.synthese()?.affaires.length ?? 0) },
      { label: 'SUBCONTRACTING.ST.DETAIL.TRACE.ORDRES',   value: String(this.nbOrdres()) },
      { label: 'SUBCONTRACTING.ST.DETAIL.TRACE.CONTACTS', value: String(this.contacts().length) },
    ];
  });

  // ── Actions ─────────────────────────────────────────────────────────────
  openEdit(): void {
    this.router.navigate(['edit'], { relativeTo: this.route });
  }

  openAffaire(affaireId: number): void {
    this.router.navigate(this.paths.affaire(affaireId) as string[], { queryParams: { tab: 'sous-traitance' } });
  }

  private readonly deactivateTpl = viewChild<TemplateRef<unknown>>('deactivateTpl');
  private deactivateRef: ModalRef | null = null;

  confirmDeactivate(): void {
    const tpl = this.deactivateTpl();
    if (!tpl) return;
    const t = (k: string) => this.translate.instant(k);
    this.deactivateRef = this.modal.open({
      title: t('SUBCONTRACTING.ST.DELETE.TITLE'),
      body:  tpl,
      size:  'sm',
      buttons: [
        { label: t('SUBCONTRACTING.ST.DELETE.CANCEL'),  variant: 'secondary', action: r => r.close() },
        { label: t('SUBCONTRACTING.ST.DELETE.CONFIRM'), variant: 'primary',   action: () => this.doDeactivate() },
      ],
    });
  }

  private doDeactivate(): void {
    const s = this.st();
    if (!s) return;
    this.svc.deleteSousTraitant(s.id).subscribe({
      next: () => {
        this.deactivateRef?.close();
        this.st.set({ ...s, isActive: false });
      },
      error: err => {
        this.deactivateRef?.close();
        this.actionError.set(err?.error?.message ?? this.translate.instant('SUBCONTRACTING.ST.ERROR_DELETE'));
      },
    });
  }
}
