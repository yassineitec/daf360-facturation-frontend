import {
  ChangeDetectionStrategy, Component, OnInit, TemplateRef, computed, inject, input, signal, viewChild,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Router } from '@angular/router';
import {
  DafCellDirective, DataTableComponent, FormFieldComponent, ModalService, SearchToolbarComponent,
} from '@khalilrebhiitec/daf360';
import { InvoiceService } from '../../../invoicing/invoice.service';
import { FinancePaths } from '../../../../core/finance-paths';
import type {
  BadgeCell, FilterField, FilterResult, SearchToolbarFilterConfig,
  TableAction, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { ExportService } from '../../../../core/export.service';

import { BillingService, ExpenseDto } from '../billing.service';
import { FactListService } from '../../../../core/fact-list.service';
import { UserStore } from '../../../../core/user.store';
import { CurrencyContextService } from '../../../../core/currency-context.service';
import { AffaireDetail } from '../../affaire.model';
import { ListValueDto, localizedLabel } from '../../../cost/cost.model';
import { DisplayCurrencyPipe } from '../../../../shared/display-currency.pipe';
import { EXPENSE_STATUT_BADGE, humanise } from '../../../../shared/enum-labels';
import { newestFirst, tableTools } from '../../../../shared/table-tools';
import { ExcelExportButtonComponent } from '../../../../shared/excel-export-button.component';
import { ToastService } from '../../../../core/toast.service';
import { ExpenseFormComponent } from './expense-form.component';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../../shared/row-actions-menu.component';

/** Jour local 'YYYY-MM-DD' — jamais `toISOString()`, qui décale d'un jour en UTC. */
function toIsoDay(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Valeurs d'un multiselect (`string[]`) ; tolère un scalaire (ancien select). */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '');
  return typeof v === 'string' && v ? [v] : [];
}

/**
 * Historique des frais remboursables d'une affaire — l'onglet « Frais » de la fiche.
 *
 * Il portait auparavant le formulaire de saisie dans le même panneau ; les deux sont
 * séparés (`app-expense-form`) pour que la modale de saisie ne contienne qu'un
 * formulaire et que la consultation ait sa place propre.
 *
 * Tableau, recherche, filtre et modales viennent de la lib — plus de `<table>` à la
 * main ni de fenêtre de refus maison.
 */
@Component({
  selector: 'app-expense-history',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ExcelExportButtonComponent, TranslatePipe, SearchToolbarComponent, DataTableComponent, DafCellDirective, FormFieldComponent, ExpenseFormComponent, RowActionsMenuComponent],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  template: `
    <div class="flex flex-col gap-4">
      <daf-search-toolbar
        [placeholder]="'AFFAIRES.EXPENSES.HISTORY.SEARCH' | translate"
        [value]="search()"
        [debounce]="300"
        (valueChange)="search.set($event)"
        [filterFields]="filterFields()"
        [filterConfig]="filterConfig()"
        (filterApply)="onFilter($event)"
        [table]="expenseTable">
        <app-excel-export-button [title]="'AFFAIRES.DETAIL.TOOLBAR.EXPORT' | translate"
          [disabled]="filtered().length === 0"
          [loading]="exporting()"
          (pressed)="onToolbarAction('export')" />
      </daf-search-toolbar>

      <daf-data-table #expenseTable [columns]="columns()" [rows]="rows()" [config]="config()">
        <!-- Colonne « Facture » : même rendu que celle du WIP ; clic → fiche facture. -->
        <ng-template dafCell="invoice" let-row>
          @if ($any(row['_invoice']); as inv) {
            <a class="text-[12px] font-semibold uppercase tracking-wider text-outline underline cursor-pointer whitespace-nowrap"
              (click)="$event.stopPropagation(); openInvoice(inv.id)">{{ inv.label }}</a>
          } @else {
            —
          }
        </ng-template>
        <!-- Actions de la ligne (valider, modifier, refuser, supprimer, restaurer) : menu ⋮. -->
        <ng-template dafCell="_actions" let-row>
          <fact-row-actions [actions]="rowActions()" [row]="row" />
        </ng-template>
      </daf-data-table>
    </div>

    <!-- Modification d'un frais (2026-12-11) : le formulaire de saisie, prérempli. -->
    <ng-template #editTpl>
      @if (editing(); as ex) {
        <app-expense-form #editForm [affaire]="affaire()" [expense]="ex" [showSubmit]="false"
          (submitted)="onEdited()" />
      }
    </ng-template>

    <ng-template #refuseTpl>
      <daf-form-field
        [options]="motifOptions()"
        [value]="motif()"
        (valueChange)="motif.set(($any($event) ?? '') + '')" />
    </ng-template>
  `,
})
export class ExpenseHistoryComponent implements OnInit {
  affaire = input.required<AffaireDetail>();

  private readonly svc       = inject(BillingService);
  private readonly listSvc   = inject(FactListService);
  private readonly store     = inject(UserStore);
  private readonly translate = inject(TranslateService);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly modals    = inject(ModalService);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly exportSvc = inject(ExportService);
  private readonly invoiceSvc = inject(InvoiceService);
  private readonly paths     = inject(FinancePaths);
  private readonly router    = inject(Router);
  private readonly toast     = inject(ToastService);

  /** N° des factures liées aux frais (id → numéro) ; un brouillon n'a pas encore de
   *  numéro (null → « Brouillon #id »). Chargées une à une par id, comme dans le WIP. */
  private readonly invoiceNumbers = signal<Map<number, string | null>>(new Map());

  private readonly refuseTpl = viewChild.required<TemplateRef<unknown>>('refuseTpl');
  private readonly editTpl   = viewChild.required<TemplateRef<unknown>>('editTpl');
  private readonly editForm  = viewChild<ExpenseFormComponent>('editForm');
  readonly editing = signal<ExpenseDto | null>(null);
  private editModalRef: { close: () => void } | null = null;

  private readonly expenses   = signal<ExpenseDto[]>([]);
  /** Frais supprimés logiquement — chargés seulement quand « Afficher les supprimés » est coché. */
  private readonly deleted    = signal<ExpenseDto[]>([]);
  private readonly categories = signal<ListValueDto[]>([]);
  readonly loading = signal(false);

  readonly search = signal('');
  /** Statuts du frais (EN_ATTENTE, VALIDE…) — [] = tous. */
  readonly statut = signal<string[]>([]);
  /** Catégories de frais (`expenseCategoryId` en chaîne) — [] = toutes. */
  readonly categorie = signal<string[]>([]);
  /** Période sur `expenseDate` : 1 date = un seul jour, 2 dates = plage incluse. */
  readonly periode = signal<Date[] | null>(null);
  /** Ne garder que les frais saisis sans justificatif — ceux qu'un valideur relance. */
  readonly sansJustificatif = signal(false);
  /** Ajoute au tableau les frais supprimés (grisés, colonne « Supprimé le »). */
  readonly showDeleted = signal(false);
  readonly motif  = signal('');
  private refuseTarget: ExpenseDto | null = null;

  /** Seul le valideur (RF) voit les actions de validation / refus. */
  private readonly canValidate = computed(() => this.store.hasPermission('FACT_VALIDATE_RF'));

  ngOnInit(): void {
    this.listSvc.getListValues('EXPENSE_CATEGORY', this.affaire().paysId)
      .subscribe(v => this.categories.set(v));
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.svc.getExpenses(this.affaire().id).subscribe({
      next:  e => { this.expenses.set(e); this.loading.set(false); this.loadInvoiceNumbers(e); },
      error: () => this.loading.set(false),
    });
    this.loadDeleted();
  }

  /** Les supprimés ne sont demandés au serveur que s'ils sont affichés. */
  private loadDeleted(): void {
    if (!this.showDeleted()) { this.deleted.set([]); return; }
    this.svc.getDeletedExpenses(this.affaire().id).subscribe({
      next:  d => this.deleted.set(d),
      error: () => this.deleted.set([]),
    });
  }

  private loadInvoiceNumbers(expenses: ExpenseDto[]): void {
    const ids = [...new Set(expenses.map(e => e.invoiceId).filter((id): id is number => id != null))];
    for (const id of ids) {
      if (this.invoiceNumbers().has(id)) continue;
      this.invoiceSvc.getInvoice(id).subscribe({
        next:  inv => this.invoiceNumbers.update(m => new Map(m).set(id, inv.invoiceNumber)),
        error: () => {},
      });
    }
  }

  /** Libellé du lien : n° de facture, ou « Brouillon #id » tant qu'elle n'est pas émise. */
  private invoiceLabel(id: number): string {
    return this.invoiceNumbers().get(id)
      ?? `${this.translate.instant('AFFAIRES.WIP.INVOICE_DRAFT')} #${id}`;
  }

  openInvoice(id: number): void {
    this.router.navigate(this.paths.invoice(id));
  }

  // ── Filtres ─────────────────────────────────────────────────────────────

  /**
   * Catégories présentes dans les frais chargés — chaque option correspond donc à au
   * moins une ligne. Distinctes, triées par libellé.
   */
  private readonly categoryOptions = computed(() => {
    const ids = [...new Set(this.expenses().map(e => e.expenseCategoryId))];
    return ids
      .map(id => ({ value: String(id), label: this.categoryLabel(id) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  /** Filtres côté client : `GET …/expenses` renvoie tous les frais de l'affaire. */
  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('AFFAIRES.EXPENSES.HISTORY.' + k);
    return [
      {
        name: 'statut',
        label: t('COL_STATUS'),
        type: 'multiselect',
        placeholder: t('ALL'),
        options: Object.keys(EXPENSE_STATUT_BADGE).map(code => ({
          value: code,
          label: this.translate.instant('ENUMS.EXPENSE_STATUT.' + code),
        })),
      },
      {
        name: 'categorie',
        label: t('COL_CATEGORY'),
        type: 'multiselect',
        placeholder: t('ALL_CATEGORIES'),
        searchable: true,
        options: this.categoryOptions(),
      },
      {
        name: 'periode',
        label: t('FILTER_PERIOD'),
        type: 'daterange',
      },
      {
        name: 'sansJustificatif',
        label: t('FILTER_NO_RECEIPT'),
        type: 'checkbox',
      },
      {
        name: 'showDeleted',
        label: t('FILTER_SHOW_DELETED'),
        type: 'checkbox',
      },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    return {
      title:        this.translate.instant('AFFAIRES.EXPENSES.HISTORY.FILTERS'),
      applyLabel:   this.translate.instant('AFFAIRES.EXPENSES.HISTORY.APPLY'),
      cancelLabel:  this.translate.instant('AFFAIRES.EXPENSES.HISTORY.CANCEL'),
      resetLabel:   this.translate.instant('AFFAIRES.EXPENSES.HISTORY.RESET'),
      triggerLabel: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.FILTERS'),
      // Seedé une fois, dans la forme interne du panneau — un select y est un string[].
      initialValues: {
        statut:           this.statut(),
        categorie:        this.categorie(),
        periode:          this.periode(),
        sansJustificatif: this.sansJustificatif(),
        showDeleted:      this.showDeleted(),
      },
    };
  });

  onFilter(r: FilterResult): void {
    this.statut.set(many(r['statut']));
    this.categorie.set(many(r['categorie']));
    const periode = r['periode'];
    this.periode.set(Array.isArray(periode) && periode.length ? periode as Date[] : null);
    this.sansJustificatif.set(r['sansJustificatif'] === true);
    const showDeleted = r['showDeleted'] === true;
    if (showDeleted !== this.showDeleted()) {
      this.showDeleted.set(showDeleted);
      this.loadDeleted();
    }
  }

  // ── Tableau ─────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('AFFAIRES.EXPENSES.HISTORY.' + k);
    // Tri local (les frais de l'affaire arrivent entiers, sans pagination), sur les
    // valeurs brutes pour la date et le montant.
    const src = (row: TableRow) => row['_raw'] as ExpenseDto;
    return [
      { key: 'date',      label: t('COL_DATE'),     type: 'text', sortable: true,
        sortAccessor: row => src(row).expenseDate },
      { key: 'categorie', label: t('COL_CATEGORY'), type: 'text', sortable: true },
      { key: 'montant',   label: t('COL_AMOUNT'),   type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).montant },
      { key: 'receipt',   label: t('COL_RECEIPT'),  type: 'text', sortable: true },
      { key: 'statut',    label: t('COL_STATUS'),   type: 'badge', sortable: true },
      { key: 'motif',     label: t('COL_REASON'),   type: 'text', sortable: true },
      { key: 'invoice',   label: t('COL_INVOICE'),  type: 'custom', sortable: true,
        sortAccessor: row => (row['_invoice'] as { label: string } | null)?.label ?? null },
      // Colonne « Supprimé le » : seulement quand les frais supprimés sont affichés.
      ...(this.showDeleted() ? [{
        key: 'deletedAt', label: t('COL_DELETED_AT'), type: 'text' as const, sortable: true,
        sortAccessor: (row: TableRow) => src(row).deletedAt ?? null,
      }] : []),
      rowMenuColumn(),
    ];
  });

  protected readonly filtered = computed(() => {
    const q  = this.search().trim().toLowerCase();
    const st  = this.statut();
    const catId = this.categorie();
    const periode = this.periode();
    const from = periode?.length ? toIsoDay(periode[0]) : null;
    const to   = periode?.length ? toIsoDay(periode[1] ?? periode[0]) : null;
    const sansJustificatif = this.sansJustificatif();
    // Les supprimés (liste vide tant que la case n'est pas cochée) passent par les mêmes filtres.
    return newestFirst([...this.expenses(), ...this.deleted()], e => e.expenseDate, e => e.id).filter(e => {
      if (st.length && !st.includes(e.statut)) return false;
      if (catId.length && !catId.includes(String(e.expenseCategoryId))) return false;
      if (from && to) {
        // `expenseDate` est un LocalDate ('YYYY-MM-DD') : comparaison de chaînes ISO.
        const day = (e.expenseDate ?? '').slice(0, 10);
        if (!day || day < from || day > to) return false;
      }
      if (sansJustificatif && e.justificatifName) return false;
      if (!q) return true;
      const cat = this.categoryLabel(e.expenseCategoryId).toLowerCase();
      return cat.includes(q)
        || (e.commentaire ?? '').toLowerCase().includes(q)
        || (e.justificatifName ?? '').toLowerCase().includes(q);
    });
  });

  readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    return this.filtered().map(e => ({
      id:        e.id,
      date:      this.formatDate(e.expenseDate),
      categorie: this.categoryLabel(e.expenseCategoryId),
      // Un frais est un flux : taux moyen du mois de sa date, comme le P&L.
      montant:   this.currency.transform(e.montant, e.devise ?? this.currencyContext.defaultCurrency() ?? 'EUR', e.expenseDate),
      // Le nom du fichier plutôt qu'une icône : il dit AUSSI qu'il n'y en a pas, ce qui
      // est une information réelle depuis que le justificatif est facultatif.
      receipt:   e.justificatifName
        ?? this.translate.instant('AFFAIRES.EXPENSES.HISTORY.NO_RECEIPT'),
      // Un frais supprimé affiche « Supprimé » à la place de son statut d'avant.
      statut: e.deleted ? {
        label:   this.translate.instant('AFFAIRES.EXPENSES.HISTORY.DELETED_BADGE'),
        options: { variant: 'neutral', dot: true, size: 'sm' },
      } satisfies BadgeCell : {
        label:   this.translate.instant('ENUMS.EXPENSE_STATUT.' + e.statut),
        options: { variant: EXPENSE_STATUT_BADGE[e.statut] ?? 'neutral', dot: true, size: 'sm' },
      } satisfies BadgeCell,
      motif: e.motifRejet ?? '—',
      deletedAt: e.deletedAt ? this.formatDateTime(e.deletedAt) : '—',
      // Colonne « Facture » (dafCell="invoice") : null = frais pas encore facturé.
      _invoice: e.invoiceId != null ? { id: e.invoiceId, label: this.invoiceLabel(e.invoiceId) } : null,
      _raw:  e,
    }));
  });

  readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      emptyMessage: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  /** Actions d'une ligne, regroupées dans le menu ⋮ de la colonne `_actions`. */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [
      {
        id: 'validate',
        icon: 'check_circle',
        tooltip: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.VALIDATE'),
        hidden: (row: TableRow) =>
          !this.canValidate() || (row['_raw'] as ExpenseDto).statut !== 'EN_ATTENTE'
          || !!(row['_raw'] as ExpenseDto).deleted,
        onClick: (row: TableRow) => this.validate(row['_raw'] as ExpenseDto),
      },
      {
        id: 'edit',
        icon: 'edit',
        tooltip: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.EDIT'),
        hidden: (row: TableRow) => !this.canEdit(row['_raw'] as ExpenseDto),
        onClick: (row: TableRow) => this.requestEdit(row['_raw'] as ExpenseDto),
      },
      {
        id: 'refuse',
        icon: 'cancel',
        tooltip: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.REFUSE'),
        hidden: (row: TableRow) =>
          !this.canValidate() || (row['_raw'] as ExpenseDto).statut !== 'EN_ATTENTE'
          || !!(row['_raw'] as ExpenseDto).deleted,
        onClick: (row: TableRow) => this.openRefuse(row['_raw'] as ExpenseDto),
      },
      {
        id: 'delete',
        icon: 'delete',
        variant: 'danger',
        tooltip: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.DELETE'),
        hidden: (row: TableRow) => !this.canDelete(row['_raw'] as ExpenseDto),
        onClick: (row: TableRow) => this.confirmDelete(row['_raw'] as ExpenseDto),
      },
      {
        // Visible seulement sur les lignes supprimées (filtre « Afficher les frais supprimés »).
        id: 'restore',
        icon: 'restore_from_trash',
        tooltip: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.RESTORE'),
        hidden: (row: TableRow) => !(row['_raw'] as ExpenseDto).deleted
          || !this.store.hasPermission('FACT_RESTORE_DELETED'),
        onClick: (row: TableRow) => this.confirmRestore(row['_raw'] as ExpenseDto),
      },
    ];
  });

  // ── Export Excel (généré par le backend, AffaireExportController) ───────────

  readonly exporting = signal(false);

  onToolbarAction(id: string): void {
    if (id !== 'export') return;
    const a = this.affaire();
    this.exportSvc.download(
      // L'export ne porte que sur les frais actifs, même si les supprimés sont affichés.
      this.exportSvc.affaireExpenses(a.id, this.filtered().filter(e => !e.deleted).map(e => e.id)),
      `Frais_${a.reference ?? a.id}.xlsx`, this.exporting);
  }

  // ── Actions ─────────────────────────────────────────────────────────────

  private validate(e: ExpenseDto): void {
    this.svc.validateExpense(e.id).subscribe({ next: () => this.load() });
  }

  readonly motifOptions = computed(() => {
    this.translate.currentLang();
    return {
      type: 'textarea' as const, rows: 3, maxLength: 500, required: true,
      label: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.REASON_LABEL'),
      placeholder: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.REASON_PH'),
      fullWidth: true,
    };
  });

  private openRefuse(e: ExpenseDto): void {
    this.refuseTarget = e;
    this.motif.set('');
    const ref = this.modals.open({
      title: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.REFUSE_TITLE'),
      icon:  'cancel',
      size:  'md',
      body:  this.refuseTpl(),
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      buttons: [
        { label: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('AFFAIRES.EXPENSES.HISTORY.CONFIRM'),
          // `ModalButton.variant` ne connaît que 'primary' | 'secondary' : pas de teinte
          // destructive côté lib. Le titre et le libellé portent donc le sens.
          variant: 'primary',
          action: () => {
            const m = this.motif().trim();
            if (!m || !this.refuseTarget) return;
            this.svc.refuseExpense(this.refuseTarget.id, m).subscribe({
              next: () => { ref.close(); this.load(); },
            });
          },
        },
      ],
    });
  }

  /**
   * Mêmes règles que le serveur (ReimbursableExpenseService.delete) : en attente ou
   * rejeté, jamais rattaché à une facture ni à un lot, pas déjà supprimé.
   */
  private canDelete(e: ExpenseDto): boolean {
    // Tout statut depuis le 2026-12-10 ; un frais facturé annule sa facture (voir la modale).
    // Validé ou facturé : permission FACT_DELETE_ENGAGED en plus.
    if (e.deleted) return false;
    const engaged = e.invoiceId != null || !(e.statut === 'EN_ATTENTE' || e.statut === 'REJETE');
    return !engaged || this.store.hasPermission('FACT_DELETE_ENGAGED');
  }

  /** Tout statut (2026-12-11) ; validé ou facturé : FACT_EDIT_ENGAGED en plus. */
  private canEdit(e: ExpenseDto): boolean {
    if (e.deleted || !this.store.hasPermission('FACT_MANAGE_BILLING')) return false;
    return !this.isEngaged(e) || this.store.hasPermission('FACT_EDIT_ENGAGED');
  }

  private isEngaged(e: ExpenseDto): boolean {
    return e.invoiceId != null || !(e.statut === 'EN_ATTENTE' || e.statut === 'REJETE');
  }

  /** Validé ou facturé : confirmation d'abord (facture annulée, retour « en attente »). */
  private requestEdit(e: ExpenseDto): void {
    if (!this.isEngaged(e)) { this.openEdit(e); return; }
    const t = (k: string) => this.translate.instant('AFFAIRES.EXPENSES.HISTORY.' + k, {
      categorie: this.categoryLabel(e.expenseCategoryId),
      date:      this.formatDate(e.expenseDate),
    });
    this.modals.open({
      title: t('EDIT_CONFIRM_TITLE'),
      icon:  'edit',
      size:  'sm',
      body:  t(e.invoiceId != null ? 'EDIT_BODY_INVOICED' : 'EDIT_BODY_ENGAGED'),
      buttons: [
        { label: t('CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('EDIT'), variant: 'primary', icon: 'edit', action: r => { r.close(); this.openEdit(e); } },
      ],
    });
  }

  private openEdit(e: ExpenseDto): void {
    const t = (k: string) => this.translate.instant('AFFAIRES.EXPENSES.HISTORY.' + k);
    this.editing.set(e);
    this.editModalRef = this.modals.open({
      title: t('EDIT_TITLE'),
      icon:  'edit',
      size:  'md',
      body:  this.editTpl(),
      buttons: [
        { label: t('CANCEL'), variant: 'secondary', action: r => { r.close(); this.editing.set(null); } },
        // Pas de r.close() : c'est (submitted) qui ferme, une fois l'enregistrement confirmé.
        { label: t('EDIT_SAVE'), variant: 'primary', icon: 'save', action: () => { this.editForm()?.submit(); } },
      ],
    });
  }

  onEdited(): void {
    this.editModalRef?.close();
    this.editModalRef = null;
    this.editing.set(null);
    this.toast.success(this.translate.instant('AFFAIRES.EXPENSES.HISTORY.EDIT_SUCCESS'));
    this.load();
  }

  private confirmDelete(e: ExpenseDto): void {
    const t = (k: string) => this.translate.instant('AFFAIRES.EXPENSES.HISTORY.' + k, {
      categorie: this.categoryLabel(e.expenseCategoryId),
      date:      this.formatDate(e.expenseDate),
    });
    this.modals.open({
      title: t('DELETE_TITLE'),
      icon:  'delete',
      size:  'sm',
      body:  t(e.invoiceId != null ? 'DELETE_BODY_INVOICED' : 'DELETE_BODY'),
      buttons: [
        { label: t('CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label:   t('DELETE_CONFIRM'),
          variant: 'primary',
          icon:    'delete',
          action:  r => {
            r.close();
            this.svc.deleteExpense(e.id).subscribe({
              next: () => { this.toast.success(t('DELETE_SUCCESS')); this.load(); },
              error: err => this.toast.error(err?.error?.message ?? t('DELETE_ERROR')),
            });
          },
        },
      ],
    });
  }

  /** Restauration : le frais revient dans la liste avec son statut d'avant la suppression. */
  private confirmRestore(e: ExpenseDto): void {
    const t = (k: string) => this.translate.instant('AFFAIRES.EXPENSES.HISTORY.' + k, {
      categorie: this.categoryLabel(e.expenseCategoryId),
      date:      this.formatDate(e.expenseDate),
    });
    this.modals.open({
      title: t('RESTORE_TITLE'),
      icon:  'restore_from_trash',
      size:  'sm',
      body:  t('RESTORE_BODY'),
      buttons: [
        { label: t('CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label:   t('RESTORE_CONFIRM'),
          variant: 'primary',
          icon:    'restore_from_trash',
          action:  r => {
            r.close();
            this.svc.restoreExpense(e.id).subscribe({
              next: () => { this.toast.success(t('RESTORE_SUCCESS')); this.load(); },
              error: err => this.toast.error(err?.error?.message ?? t('RESTORE_ERROR')),
            });
          },
        },
      ],
    });
  }

  // ── Rendu ───────────────────────────────────────────────────────────────

  private categoryLabel(id: number): string {
    // Reads currentLang() so every computed calling this follows a language switch.
    const c = this.categories().find(v => v.id === id);
    return localizedLabel(c?.labelFr, c?.labelEn, this.translate.currentLang()) ?? humanise(String(id));
  }

  private formatDate(d: string | null): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR',
      { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  /** Horodatage de suppression : jour et heure locale. */
  private formatDateTime(d: string): string {
    return new Date(d).toLocaleString('fr-FR',
      { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
}
