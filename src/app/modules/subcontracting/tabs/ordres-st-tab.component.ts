import { Component, OnInit, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { rememberPageState } from '../../../core/page-state';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { ostBudgetText, ostRealizedText } from '../subcontracting-display';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, CardComponent, DrawerComponent, DrawerConfig, FormFieldComponent,
  MetricCardComponent, MetricCardOptions, SearchToolbarComponent,
  SkeletonComponent, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { PermissionDirective } from '../../../shared/permission.directive';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { AffaireService } from '../../affaires/affaire.service';
import { AffaireListItem } from '../../affaires/affaire.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { TableActionComponent } from '../../../shared/table-action.component';
import { SubcontractingService } from '../subcontracting.service';
import {
  CoutSTDto, CreateCoutSTRequest, OSTDto,
} from '../subcontracting.model';
import { isOver } from '../subcontracting-display';
import { OstCardsSectionComponent } from './ost-cards-section.component';
import { OstTableSectionComponent } from './ost-table-section.component';
import { ExportService } from '../../../core/export.service';

type ViewMode = 'grid' | 'list';

import { StInvoicePickerComponent } from '../components/st-invoice-picker.component';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
@Component({
  selector: 'app-ordres-st-tab',
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, PermissionDirective, ButtonComponent, CardComponent, DrawerComponent, StInvoicePickerComponent,
    FormFieldComponent, MetricCardComponent, SearchToolbarComponent,
    SkeletonComponent, DisplayCurrencyPipe, TableActionComponent,
    OstCardsSectionComponent, OstTableSectionComponent,
  ],
  host: { class: 'block' },
  providers: [DisplayCurrencyPipe],
  templateUrl: './ordres-st-tab.component.html',
})
export class OrdresStTabComponent implements OnInit {
  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(OstTableSectionComponent);

  paysId = input<number | null>(null);

  private readonly svc        = inject(SubcontractingService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly translate  = inject(TranslateService);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly exportSvc  = inject(ExportService);
  private readonly displayCurrency = inject(CurrencyDisplayService);
  private readonly currencyPipe = inject(DisplayCurrencyPipe);
  private ordresCurrencyAsked: string | null = null;
  /** Montants convertis côté serveur : changer de devise redemande les OST. */
  private readonly reloadOrdresOnCurrency = effect(() => {
    const cur = this.displayCurrency.selectedCurrency();
    if (this.ordresCurrencyAsked === null || cur === this.ordresCurrencyAsked) return;
    untracked(() => { const a = this.selectedAffaire(); if (a) this.loadOrdres(a.id); });
  });

  /** Totaux des tuiles : déjà convertis par le serveur dans la devise demandée. */
  readonly totalsCurrency = computed(() =>
    this.ordres()[0]?.convertedCurrency ?? this.selectedAffaire()?.devise ?? 'EUR');
  readonly totalsApprox = computed(() => this.ordres().some(o => !!o.fxApproximate));
  ostBudget(o: OSTDto): string { return ostBudgetText(this.currencyPipe, o); }
  ostRealized(o: OSTDto): string { return ostRealizedText(this.currencyPipe, o); }

  /** Export Excel en cours (distinct de `exporting`, qui suit l'export CSV comptable d'un ordre). */
  readonly exportingXlsx = signal(false);

  /** Export Excel des ordres affichés de l'affaire, avec leurs coûts réalisés. */
  exportExcel(): void {
    const affaire = this.selectedAffaire();
    if (!affaire || !this.visibleOrdres().length) return;
    this.exportSvc.download(
      this.exportSvc.ordresSt(affaire.id, this.visibleOrdres().map(o => o.id)),
      `Ordres_ST_${affaire.reference.replace(/[^\w.-]+/g, '_')}.xlsx`, this.exportingXlsx);
  }

  readonly asStr = (v: string | number | null): string => (v == null ? '' : String(v));

  // ── Affaire search ───────────────────────────────────────────────────
  searchQuery     = signal('');
  searchResults   = signal<AffaireListItem[]>([]);
  searching       = signal(false);
  /** Une recherche a abouti : sert à dire « aucune affaire » quand la liste revient vide. */
  searched        = signal(false);
  selectedAffaire = signal<AffaireListItem | null>(null);

  // ── OST list ─────────────────────────────────────────────────────────
  ordres    = signal<OSTDto[]>([]);
  loading   = signal(false);
  error     = signal<string | null>(null);
  ostFilter = signal('');
  viewMode  = signal<ViewMode>('grid');

  /** Affaire choisie, filtre et vue gardés en changeant de page Finance. */
  private readonly memory = rememberPageState('subcontracting.ordres', {
    selectedAffaire: this.selectedAffaire, ostFilter: this.ostFilter, viewMode: this.viewMode,
  });

  /** Affaire restaurée : ses ordres, sous-traitants et devises sont rechargés. */
  ngOnInit(): void {
    const a = this.selectedAffaire();
    if (a) this.selectAffaire(a);
  }

  /** Client-side: an affaire's orders all arrive in one call, so there is nothing to re-fetch. */
  readonly visibleOrdres = computed<OSTDto[]>(() => {
    const q = this.ostFilter().trim().toLowerCase();
    if (!q) return this.ordres();
    return this.ordres().filter(o =>
      [o.referenceOst, o.sousTraitantName, o.perimetre].some(v => (v ?? '').toLowerCase().includes(q)),
    );
  });

  // KPI sur les ordres AFFICHÉS : ils suivent le filtre de recherche.
  readonly totalBudget  = computed(() => this.visibleOrdres().reduce((s, o) => s + (o.montantBudgetAffaireCcy  ?? 0), 0));
  readonly totalRealise = computed(() => this.visibleOrdres().reduce((s, o) => s + (o.montantRealiseAffaireCcy ?? 0), 0));
  readonly overrunCount = computed(() => this.visibleOrdres().filter(o => isOver(o)).length);

  /** Complete literal Tailwind classes on lib tokens (UI-PLAYBOOK §3/§4). */
  readonly kpiOrders   : MetricCardOptions = { icon: 'assignment', iconColor: 'text-primary',   iconBg: 'bg-primary/10'   };
  readonly kpiBudget   : MetricCardOptions = { icon: 'account_balance_wallet', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' };
  readonly kpiRealized : MetricCardOptions = { icon: 'payments',   iconColor: 'text-teal',      iconBg: 'bg-teal/10'      };
  readonly kpiOverruns : MetricCardOptions = {
    icon: 'warning', iconColor: 'text-danger', iconBg: 'bg-danger/10', valueColor: 'text-danger',
  };

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('SUBCONTRACTING.ST.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('SUBCONTRACTING.ST.VIEW_LIST') },
    ];
  });

  // ── Costs drawer ─────────────────────────────────────────────────────
  drawerOpen   = signal(false);
  drawerOst    = signal<OSTDto | null>(null);
  coutsList    = signal<CoutSTDto[]>([]);
  coutsLoading = signal(false);
  showAddCout  = signal(false);
  /** Sélecteur « Depuis une facture fournisseur » (V145). */
  showInvoicePicker = signal(false);
  // Unreachable in practice -- openAddCout() always resets devise from the parent OST's own.
  coutForm     = { montant: 0, dateCout: '', devise: this.currencyContext.defaultCurrency() ?? 'EUR', description: '' };
  coutSaving   = signal(false);
  coutError    = signal<string | null>(null);

  exporting = signal<number | null>(null);

  readonly drawerConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    const ost = this.drawerOst();
    return {
      title: ost ? `${this.translate.instant('SUBCONTRACTING.OST.COSTS')} — ${ost.referenceOst}` : '',
      icon: 'payments',
      width: '420px',
      showToggle: false,
      closeLabel: this.translate.instant('SUBCONTRACTING.OST.COST_MODAL.CLOSE'),
    };
  });

  // ── Affaire search ───────────────────────────────────────────────────
  searchAffaires(): void {
    const q = this.searchQuery().trim();
    if (!q) return;
    this.searching.set(true);
    this.affaireSvc.getAffaires({ search: q, size: 8 }).subscribe({
      next: page => { this.searchResults.set(page.content); this.searching.set(false); this.searched.set(true); },
      error:    () => this.searching.set(false),
    });
  }

  selectAffaire(a: AffaireListItem): void {
    this.selectedAffaire.set(a);
    this.searchResults.set([]);
    this.searched.set(false);
    this.searchQuery.set(`${a.reference} — ${a.intitule}`);
    this.loadOrdres(a.id);
  }

  clearAffaire(): void {
    this.selectedAffaire.set(null);
    this.searchQuery.set('');
    this.searchResults.set([]);
    this.searched.set(false);
    this.ordres.set([]);
  }

  loadOrdres(affaireId: number): void {
    this.loading.set(true);
    this.error.set(null);
    const currency = this.displayCurrency.selectedCurrency();
    this.ordresCurrencyAsked = currency;
    this.svc.listOSTByAffaire(affaireId, currency).subscribe({
      next: l => {
        if (currency !== this.ordresCurrencyAsked) return;
        this.ordres.set(l.ordres); this.loading.set(false);
      },
      error: () => {
        this.error.set(this.translate.instant('SUBCONTRACTING.OST.ERROR_LOAD'));
        this.loading.set(false);
      },
    });
  }

  // ── Costs drawer ─────────────────────────────────────────────────────
  openDrawer(o: OSTDto): void {
    this.drawerOst.set(o);
    this.drawerOpen.set(true);
    this.showAddCout.set(false);
    this.showInvoicePicker.set(false);
    this.coutError.set(null);
    this.coutForm = { montant: 0, dateCout: new Date().toISOString().slice(0, 10), devise: o.devise, description: '' };
    this.coutsLoading.set(true);
    this.svc.listCouts(o.id).subscribe({
      next: l => { this.coutsList.set(l); this.coutsLoading.set(false); },
      error:  () => this.coutsLoading.set(false),
    });
  }

  addCout(): void {
    const ost = this.drawerOst();
    const affaire = this.selectedAffaire();
    if (!ost || !this.coutForm.montant || !this.coutForm.dateCout || !affaire) return;
    this.coutSaving.set(true);
    this.coutError.set(null);
    const req: CreateCoutSTRequest = {
      montant:     +this.coutForm.montant,
      dateCout:    this.coutForm.dateCout,
      devise:      this.coutForm.devise || null,
      description: this.coutForm.description || null,
    };
    this.svc.addCout(ost.id, req).subscribe({
      next: () => {
        this.coutSaving.set(false);
        this.showAddCout.set(false);
        this.reloadDrawer(ost);
        this.loadOrdres(affaire.id);
      },
      error: err => {
        this.coutSaving.set(false);
        this.coutError.set(err?.error?.message ?? this.translate.instant('SUBCONTRACTING.OST.ERROR_ADD'));
      },
    });
  }

  removeCout(cout: CoutSTDto): void {
    const ost = this.drawerOst();
    const affaire = this.selectedAffaire();
    if (!ost || !affaire) return;
    this.svc.removeCout(ost.id, cout.id).subscribe({
      next: () => { this.reloadDrawer(ost); this.loadOrdres(affaire.id); },
    });
  }

  /** Un coût vient d'être créé depuis une facture : recharge le panneau et les ordres. */
  onInvoiceLinked(ost: OSTDto): void {
    this.reloadDrawer(ost);
    const affaire = this.selectedAffaire();
    if (affaire) this.loadOrdres(affaire.id);
  }

  private reloadDrawer(ost: OSTDto): void {
    this.svc.listCouts(ost.id).subscribe(l => this.coutsList.set(l));
  }

  exportCsv(o: OSTDto): void {
    this.exporting.set(o.id);
    this.svc.exportAccounting(o.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `couts_${o.referenceOst}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        this.exporting.set(null);
      },
      error: () => this.exporting.set(null),
    });
  }

  fmtDate(d: string): string { return new Date(d).toLocaleDateString('fr-FR'); }
}
