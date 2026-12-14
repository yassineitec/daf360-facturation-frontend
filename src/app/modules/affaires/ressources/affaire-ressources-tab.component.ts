import { Component, Input, OnInit, inject, signal, computed } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, FormFieldComponent, SelectComponent, SelectOption,
  DataTableComponent, DafCellDirective, SearchToolbarComponent, TableColumn, TableConfig, TableRow,
  CardComponent, StatusBadgeComponent, AvatarComponent, ProgressBarComponent,
  FilterField, FilterResult, ModalService,
} from '@khalilrebhiitec/daf360';
import { ExportService } from '../../../core/export.service';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';

import { AffaireService } from '../affaire.service';
import { LivrableService } from '../livrable.service';
import { CollaborateurTauxDto } from '../livrable.model';
import { AffaireDetail, AffaireRessourceManageDto, AffaireWorkedHoursSummaryDto, UserRefDto } from '../affaire.model';
import { searchTableRows, tableTools } from '../../../shared/table-tools';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
type RateSource = 'EXTERNAL' | 'INTERNAL';

/** Where the (single, shared) add-resource form is currently rendered: `'top'` next to the
 * header button, a worked-hours row's email when opened via that row's "Ajouter" quick-add,
 * or `null` when closed. Keeps the form right next to whatever the user actually clicked
 * instead of always at the top of the tab — see AFFAIRES.RESSOURCES.EXPLAIN context. */
type AddFormAnchor = 'top' | string | null;

@Component({
  selector: 'app-affaire-ressources-tab',
  standalone: true,
  imports: [ExcelExportButtonComponent, 
    NgTemplateOutlet, TranslatePipe, ButtonComponent, FormFieldComponent, SelectComponent,
    DataTableComponent, DafCellDirective, CardComponent, StatusBadgeComponent,
    AvatarComponent, ProgressBarComponent, SearchToolbarComponent,
  ],
  templateUrl: './affaire-ressources-tab.component.html',
  styleUrl: './affaire-ressources-tab.component.scss',
})
export class AffaireRessourcesTabComponent implements OnInit {
  @Input({ required: true }) affaire!: AffaireDetail;

  private readonly svc = inject(AffaireService);
  private readonly livrableSvc = inject(LivrableService);
  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);
  private readonly modals = inject(ModalService);
  private readonly toast = inject(ToastService);
  private readonly userStore = inject(UserStore);

  canRestoreDeleted(): boolean {
    return this.userStore.hasPermission('FACT_RESTORE_DELETED');
  }

  ressources   = signal<AffaireRessourceManageDto[]>([]);
  allUsers      = signal<UserRefDto[]>([]);
  loading       = signal(false);
  error         = signal<string | null>(null);

  // ── Real Timesheet hours on this affaire — cross-referenced against `ressources` so
  // "add" can be sourced from people who actually worked here instead of the whole
  // company directory. See AFFAIRES.RESSOURCES.WORKED_HOURS_EXPLAIN. ─────────────────
  workedHours        = signal<AffaireWorkedHoursSummaryDto[]>([]);
  loadingWorkedHours = signal(false);

  // ── Add form ────────────────────────────────────────────────────────────
  addFormAnchor = signal<AddFormAnchor>(null);
  newUserId     = signal<number | null>(null);
  newRate       = signal<number | null>(null);
  newRateType   = signal<'DAILY' | 'HOURLY'>('HOURLY');
  addingError   = signal<string | null>(null);
  submittingAdd = signal(false);

  // Taux suggéré depuis EmployeeCostService (même calcul que le wizard TM) — l'utilisateur
  // choisit vente externe (tauxVente, facturé au client) ou intercompany (tauxIntercompany),
  // et peut toujours corriger la valeur à la main ensuite.
  suggestedTaux   = signal<CollaborateurTauxDto | null>(null);
  loadingTaux     = signal(false);
  rateSource      = signal<RateSource>('EXTERNAL');

  // ── Inline rate edit ────────────────────────────────────────────────────
  editingId     = signal<number | null>(null);
  editRate      = signal<number | null>(null);
  editError     = signal<string | null>(null);
  savingEdit    = signal(false);

  // Only users not already an ACTIVE resource on this affaire — a deactivated
  // one still appears so re-adding them goes through addResource's reactivation path.
  readonly addableUsers = computed<UserRefDto[]>(() => {
    const activeIds = new Set(this.ressources().filter(r => r.isActive).map(r => r.userId));
    return this.allUsers().filter(u => !activeIds.has(u.id));
  });

  readonly userOptions = computed<SelectOption[]>(() =>
    this.addableUsers().map(u => ({ value: String(u.id), label: `${u.fullName} (${u.email})` })));

  readonly userSelectConfig = computed(() => {
    this.translate.currentLang();
    return { placeholder: this.translate.instant('AFFAIRES.RESSOURCES.SELECT_USER'), searchable: true, fullWidth: true };
  });

  readonly rateTypeOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'DAILY',  label: this.translate.instant('AFFAIRES.RESSOURCES.RATE_DAILY') },
      { value: 'HOURLY', label: this.translate.instant('AFFAIRES.RESSOURCES.RATE_HOURLY') },
    ];
  });

  readonly rateTypeSelectConfig = computed(() => {
    this.translate.currentLang();
    return { fullWidth: true };
  });

  // ── daf-data-table: ressources actives + inactives ─────────────────────────
  readonly ressourcesColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Toutes les cellules sont projetées (`custom`) : chaque colonne dit sur quoi elle se
    // trie. Tri local — les ressources de l'affaire arrivent entières, sans pagination.
    const src = (row: TableRow) => row['_raw'] as AffaireRessourceManageDto;
    return [
      { key: 'collaborateur', label: t('AFFAIRES.RESSOURCES.COL_NAME'),   type: 'custom', sortable: true,
        sortAccessor: row => src(row).userFullName ?? src(row).userEmail },
      { key: 'rate',          label: t('AFFAIRES.RESSOURCES.COL_RATE'),   type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => src(row).rateAmount },
      { key: 'type',          label: t('AFFAIRES.RESSOURCES.COL_TYPE'),   type: 'custom', sortable: true,
        sortAccessor: row => src(row).rateType },
      { key: 'status',        label: t('AFFAIRES.RESSOURCES.COL_STATUS'), type: 'custom', sortable: true,
        sortAccessor: row => (src(row).deleted ? -1 : src(row).isActive ? 1 : 0) },
      // Colonne « Supprimée le » : seulement quand les ressources supprimées sont affichées.
      ...(this.showDeleted() ? [{
        key: 'deletedAt', label: t('AFFAIRES.RESSOURCES.COL_DELETED_AT'), sortable: true,
        sortAccessor: (row: TableRow) => src(row).deletedAt ?? null,
      } satisfies TableColumn] : []),
      { key: '_actions',      label: '',                                  type: 'custom', align: 'right', width: '260px' },
    ];
  });

  // Les supprimées (liste vide tant que la case n'est pas cochée) viennent après les autres.
  readonly ressourcesRows = computed(() =>
    [...this.ressources(), ...(this.showDeleted() ? this.deletedRessources() : [])]
      .map(r => ({
        id: r.id, isActive: r.isActive, _raw: r,
        deletedAt: r.deletedAt ? this.formatDateTime(r.deletedAt) : '—',
      })));

  // ── Suppression logique (V128) ─────────────────────────────────────────────
  /** Chargées à chaque rechargement (pour garder la barre visible même si toutes les
   * ressources sont supprimées), affichées seulement si la case est cochée. */
  readonly deletedRessources = signal<AffaireRessourceManageDto[]>([]);
  readonly showDeleted       = signal(false);

  readonly ressourcesFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    return [{
      name:  'showDeleted',
      label: this.translate.instant('AFFAIRES.RESSOURCES.FILTER_SHOW_DELETED'),
      type:  'checkbox',
    }];
  });

  readonly ressourcesFilterConfig = computed(() => ({
    initialValues: { showDeleted: this.showDeleted() } as FilterResult,
  }));

  onRessourcesFilterApply(result: FilterResult): void {
    this.showDeleted.set(result['showDeleted'] === true);
  }

  private loadDeleted(): void {
    this.svc.getDeletedRessources(this.affaire.id).subscribe(list => this.deletedRessources.set(list));
  }

  /** Horodatage de suppression : « 09/12/2026 15:20 ». */
  private formatDateTime(d: string): string {
    return new Date(d).toLocaleString('fr-FR',
      { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  confirmDelete(r: AffaireRessourceManageDto): void {
    const t = (k: string) => this.translate.instant(k, { name: r.userFullName ?? r.userEmail ?? '' });
    this.modals.open({
      title: t('AFFAIRES.RESSOURCES.DELETE_TITLE'),
      icon:  'delete',
      size:  'sm',
      body:  t('AFFAIRES.RESSOURCES.DELETE_CONFIRM'),
      buttons: [
        { label: t('AFFAIRES.RESSOURCES.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        {
          label: t('AFFAIRES.RESSOURCES.DELETE'), variant: 'primary', icon: 'delete',
          action: ref => {
            ref.close();
            this.svc.deleteRessource(this.affaire.id, r.id).subscribe({
              next: () => { this.toast.success(t('AFFAIRES.RESSOURCES.DELETE_SUCCESS')); this.reloadAll(); },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? this.translate.instant('AFFAIRES.RESSOURCES.DELETE_ERROR')),
            });
          },
        },
      ],
    });
  }

  confirmRestore(r: AffaireRessourceManageDto): void {
    const t = (k: string) => this.translate.instant(k, { name: r.userFullName ?? r.userEmail ?? '' });
    this.modals.open({
      title: t('AFFAIRES.RESSOURCES.RESTORE_TITLE'),
      icon:  'restore_from_trash',
      size:  'sm',
      body:  t('AFFAIRES.RESSOURCES.RESTORE_BODY'),
      buttons: [
        { label: t('AFFAIRES.RESSOURCES.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        {
          label: t('AFFAIRES.RESSOURCES.RESTORE'), variant: 'primary', icon: 'restore_from_trash',
          action: ref => {
            ref.close();
            this.svc.restoreRessource(this.affaire.id, r.id).subscribe({
              next: () => { this.toast.success(t('AFFAIRES.RESSOURCES.RESTORE_SUCCESS')); this.reloadAll(); },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? this.translate.instant('AFFAIRES.RESSOURCES.RESTORE_ERROR')),
            });
          },
        },
      ],
    });
  }

  private reloadAll(): void {
    this.load();
    this.loadWorkedHours();
  }

  /** Recherche de la barre ajoutée au-dessus du tableau (elle porte `[table]` : réinitialiser
   * + choix des colonnes). Filtre côté client, via les `sortAccessor` (cellules projetées). */
  readonly ressourcesSearch = signal('');
  readonly filteredRessourcesRows = computed(() =>
    searchTableRows(this.ressourcesRows(), this.ressourcesColumns(), this.ressourcesSearch()));

  // ── Export Excel (généré par le backend, AffaireExportController) ───────────
  readonly exporting = signal(false);

  onToolbarAction(id: string): void {
    if (id !== 'export') return;
    const ref = this.affaire.reference ?? String(this.affaire.id);
    this.exportSvc.download(
      this.exportSvc.affaireRessources(this.affaire.id, this.filteredRessourcesRows().map(r => r.id)),
      `Ressources_${ref}.xlsx`, this.exporting);
  }

  /** Outils de tableau communs (`tableTools`), comme sur `/finance/affaires`. */
  readonly ressourcesTableConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable: true,
    ...tableTools(this.translate),
  }));

  // ── Worked-hours table: native <table>, not daf-data-table — an inline add-form row
  // needs to be spliced in right under whichever row triggered it, which means owning
  // <tr> rendering directly instead of going through the library's row list. ───────────

  /** Scales each row's inline bar relative to the busiest collaborator on this affaire —
   * an absolute Timesheet-hours axis would make everyone's bar look nearly empty next to
   * a full-time lead. Floors at 1 so a single-row list never divides by zero. */
  readonly maxWorkedHours = computed(() =>
    Math.max(1, ...this.workedHours().map(w => w.totalHours)));

  ngOnInit(): void {
    this.load();
    this.loadWorkedHours();
    this.svc.getUsers().subscribe(u => this.allUsers.set(u));
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc.getAllRessources(this.affaire.id).subscribe({
      next:  r => { this.ressources.set(r); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(this.translate.instant('AFFAIRES.RESSOURCES.LOAD_ERROR')); },
    });
    this.loadDeleted();
  }

  loadWorkedHours(): void {
    this.loadingWorkedHours.set(true);
    this.svc.getRessourcesWorkedHours(this.affaire.id).subscribe({
      next:  h => { this.workedHours.set(h); this.loadingWorkedHours.set(false); },
      error: () => this.loadingWorkedHours.set(false),
    });
  }

  /** Pre-fills the add form from a real worked-hours row instead of the blind picker, and
   * anchors it right under that row instead of the top of the tab — the manager only needs
   * to type the rate and confirm without scrolling away from the person they just picked.
   * Clicking the same row's "Ajouter" again closes it, matching toggleAddForm(). */
  quickAddFromWorkedHours(row: AffaireWorkedHoursSummaryDto): void {
    if (row.userId === null || row.isRessource) return;
    if (this.addFormAnchor() === row.email) { this.closeAddForm(); return; }
    this.addFormAnchor.set(row.email);
    this.newUserId.set(row.userId);
    this.newRate.set(null);
    this.addingError.set(null);
    this.rateSource.set('EXTERNAL');
    this.fetchSuggestedTaux(row.userId);
  }

  // ── Add ─────────────────────────────────────────────────────────────────

  onUserSelect(values: string[]): void {
    const userId = values[0] ? Number(values[0]) : null;
    this.newUserId.set(userId);
    if (userId !== null) this.fetchSuggestedTaux(userId); else this.suggestedTaux.set(null);
  }

  /** Same EmployeeCostService-backed calculation the wizard's TM rate step uses — called
   * whenever the selected user changes, so the rate field starts from a real cost instead
   * of blank. Silent on failure: the field just stays manually editable, same as before
   * this existed. */
  private fetchSuggestedTaux(userId: number): void {
    this.loadingTaux.set(true);
    this.suggestedTaux.set(null);
    this.livrableSvc.calculateTaux(this.affaire.id, this.affaire.paysId, [userId]).subscribe({
      next: taux => {
        this.loadingTaux.set(false);
        const t = taux[0] ?? null;
        this.suggestedTaux.set(t);
        if (t && t.sourceCalcul === 'EMPLOYEE_COSTS') {
          this.newRate.set(this.rateSource() === 'EXTERNAL' ? t.tauxVente : t.tauxIntercompany);
        }
      },
      error: () => this.loadingTaux.set(false),
    });
  }

  setRateSource(source: RateSource): void {
    this.rateSource.set(source);
    const t = this.suggestedTaux();
    if (t && t.sourceCalcul === 'EMPLOYEE_COSTS') {
      this.newRate.set(source === 'EXTERNAL' ? t.tauxVente : t.tauxIntercompany);
    }
  }

  onRateTypeSelect(values: string[]): void {
    this.newRateType.set(values[0] === 'HOURLY' ? 'HOURLY' : 'DAILY');
  }

  /** Opens the header's blind-picker form at the top of the tab, or closes it — used only
   * by the top "Ajouter une ressource" button. Reopens at 'top' even if the form was
   * currently anchored to a worked-hours row, since that's an explicit request for the
   * full picker rather than a specific pre-selected person. */
  toggleAddForm(): void {
    if (this.addFormAnchor() === 'top') { this.closeAddForm(); return; }
    this.addFormAnchor.set('top');
    this.newUserId.set(null);
    this.newRate.set(null);
    this.newRateType.set('HOURLY');
    this.addingError.set(null);
    this.suggestedTaux.set(null);
    this.rateSource.set('EXTERNAL');
  }

  closeAddForm(): void {
    this.addFormAnchor.set(null);
    this.newUserId.set(null);
    this.newRate.set(null);
    this.newRateType.set('HOURLY');
    this.addingError.set(null);
    this.suggestedTaux.set(null);
    this.rateSource.set('EXTERNAL');
  }

  submitAdd(): void {
    const userId = this.newUserId();
    const rate = this.newRate();
    if (userId === null || rate === null || rate < 0 || this.submittingAdd()) return;
    this.submittingAdd.set(true);
    this.addingError.set(null);
    this.svc.addRessource(this.affaire.id, {
      userId, rateAmount: rate, rateType: this.newRateType(), rateCurrency: this.affaire.devise,
    }).subscribe({
      next: () => {
        this.submittingAdd.set(false);
        this.closeAddForm();
        this.load();
        this.loadWorkedHours();
      },
      error: err => {
        this.submittingAdd.set(false);
        this.addingError.set(err?.error?.detail ?? err?.error?.message ?? this.translate.instant('AFFAIRES.RESSOURCES.ADD_ERROR'));
      },
    });
  }

  // ── Rate edit ───────────────────────────────────────────────────────────

  startEdit(r: AffaireRessourceManageDto): void {
    this.editingId.set(r.id);
    this.editRate.set(r.rateAmount);
    this.editError.set(null);
  }

  cancelEdit(): void {
    this.editingId.set(null);
    this.editRate.set(null);
    this.editError.set(null);
  }

  saveEdit(r: AffaireRessourceManageDto): void {
    const rate = this.editRate();
    if (rate === null || rate < 0 || this.savingEdit()) return;
    this.savingEdit.set(true);
    this.editError.set(null);
    this.svc.updateRessourceRate(this.affaire.id, r.id, { newRate: rate, rateCurrency: r.rateCurrency }).subscribe({
      next: () => {
        this.savingEdit.set(false);
        this.cancelEdit();
        this.load();
      },
      error: err => {
        this.savingEdit.set(false);
        this.editError.set(err?.error?.detail ?? err?.error?.message ?? this.translate.instant('AFFAIRES.RESSOURCES.EDIT_ERROR'));
      },
    });
  }

  // ── Deactivate ──────────────────────────────────────────────────────────

  deactivate(r: AffaireRessourceManageDto): void {
    if (!confirm(this.translate.instant('AFFAIRES.RESSOURCES.CONFIRM_DEACTIVATE', { name: r.userFullName }))) return;
    this.svc.deactivateRessource(this.affaire.id, r.id).subscribe({
      next: () => { this.load(); this.loadWorkedHours(); },
      error: () => this.error.set(this.translate.instant('AFFAIRES.RESSOURCES.DEACTIVATE_ERROR')),
    });
  }
}
