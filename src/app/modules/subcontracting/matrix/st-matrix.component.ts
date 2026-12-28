import { Component, TemplateRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, ButtonComponent, DafCellDirective, DataTableComponent, FieldMessageComponent, FormFieldComponent,
  ModalRef, ModalService, SearchToolbarComponent, SelectComponent, SelectOption, TableAction, TableColumn, TableConfig,
  TableRow, ToggleComponent,
} from '@khalilrebhiitec/daf360';
import { tableTools } from '../../../shared/table-tools';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { StWorkflowService } from '../st-workflow.service';
import { fmtAmt, StApprovalTierDto } from '../subcontracting.model';
import { MatrixWarning, matrixWarnings } from './st-matrix.util';

/** Onglet « Matrice sous-traitance » de l'administration finance : tranches de montant (EUR) du
 *  pays sélectionné → rôles valideurs ordonnés. Même trame que l'onglet Relances. */
@Component({
  selector: 'app-st-matrix',
  imports: [TranslatePipe, ButtonComponent, DafCellDirective, DataTableComponent, FieldMessageComponent,
            FormFieldComponent, RowActionsMenuComponent, SearchToolbarComponent, SelectComponent, ToggleComponent],
  templateUrl: './st-matrix.component.html',
})
export class StMatrixComponent {
  readonly paysId = input.required<number>();

  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);
  private readonly modal = inject(ModalService);

  private readonly formTpl = viewChild.required<TemplateRef<unknown>>('formTpl');
  private formRef: ModalRef | null = null;

  readonly tiers = signal<StApprovalTierDto[]>([]);
  readonly roles = signal<string[]>([]);
  readonly loading = signal(true);
  readonly editing = signal<StApprovalTierDto | null>(null);
  readonly error = signal<string | null>(null);
  readonly formError = signal<string | null>(null);
  readonly saving = signal(false);
  readonly search = signal('');
  readonly roleToAdd = signal('');

  /** Trous et chevauchements de la matrice enregistrée. */
  readonly savedWarnings = computed(() => matrixWarnings(this.tiers()));
  /** Même contrôle sur la matrice telle qu'elle serait une fois la tranche éditée enregistrée. */
  readonly warnings = computed(() => {
    const e = this.editing();
    if (!e) return [];
    const draft = { ...e, minAmountEur: Number(e.minAmountEur ?? 0) };
    const list = e.id != null ? this.tiers().map(t => t.id === e.id ? draft : t) : [...this.tiers(), draft];
    return matrixWarnings(list);
  });

  warningText(w: MatrixWarning): string {
    return w.kind === 'gap'
      ? this.translate.instant('SUBCONTRACTING.MATRIX.GAP', { from: w.from, to: w.to })
      : this.translate.instant('SUBCONTRACTING.MATRIX.OVERLAP', { a: w.a, b: w.b });
  }

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'min',    label: t('SUBCONTRACTING.MATRIX.COL.MIN'),    type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as StApprovalTierDto).minAmountEur },
      { key: 'max',    label: t('SUBCONTRACTING.MATRIX.COL.MAX'),    type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as StApprovalTierDto).maxAmountEur ?? Number.MAX_VALUE },
      { key: 'roles',  label: t('SUBCONTRACTING.MATRIX.COL.ROLES'),  type: 'custom' },
      { key: 'active', label: t('SUBCONTRACTING.MATRIX.COL.ACTIVE'), type: 'badge', sortable: true,
        sortAccessor: row => (row['_raw'] as StApprovalTierDto).isActive ? 1 : 0 },
      // Menu ⋮ des actions de ligne.
      rowMenuColumn(),
    ];
  });

  /** Tranches triées par minimum ; la recherche porte sur les rôles et les bornes. */
  protected readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    const q = this.search().trim().toLowerCase();
    return [...this.tiers()]
      .sort((a, b) => a.minAmountEur - b.minAmountEur)
      .filter(tier => !q || [String(tier.minAmountEur), String(tier.maxAmountEur ?? ''), ...tier.roles]
        .some(v => v.toLowerCase().includes(q)))
      .map(tier => ({
        id:     tier.id ?? '',
        min:    fmtAmt(tier.minAmountEur, 'EUR'),
        max:    tier.maxAmountEur != null ? fmtAmt(tier.maxAmountEur, 'EUR') : t('SUBCONTRACTING.MATRIX.NO_MAX'),
        active: {
          label:   t(tier.isActive ? 'SUBCONTRACTING.MATRIX.COL.ACTIVE' : 'SUBCONTRACTING.MATRIX.INACTIVE'),
          options: { variant: tier.isActive ? 'success' : 'neutral', dot: true, size: 'sm' },
        } satisfies BadgeCell,
        _raw:   tier,
      }));
  });

  protected readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: 3,
      emptyMessage: t('SUBCONTRACTING.MATRIX.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  /** Entrées du menu ⋮ de chaque tranche (ex-`config.actions`) : modifier, supprimer. */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { id: 'edit', icon: 'edit', tooltip: t('SUBCONTRACTING.MATRIX.A11Y.EDIT'),
        onClick: (row: TableRow) => this.edit(this.raw(row)) },
      { id: 'delete', icon: 'delete', variant: 'danger', tooltip: t('SUBCONTRACTING.MATRIX.A11Y.DELETE'),
        onClick: (row: TableRow) => this.confirmRemove(this.raw(row)) },
    ];
  });

  /** Rôles encore ajoutables à la tranche éditée, pour le daf-select. */
  protected readonly roleOptions = computed<SelectOption[]>(() => {
    const used = new Set((this.editing()?.roles ?? []).map(r => r.toLowerCase()));
    return this.roles().filter(r => !used.has(r.toLowerCase())).map(r => ({ value: r, label: r }));
  });

  protected raw(row: TableRow): StApprovalTierDto { return row['_raw'] as StApprovalTierDto; }

  /** Champ numérique de la lib : vide → null. */
  num(v: unknown): number | null { return v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v); }

  private readonly reload = effect(() => { this.paysId(); this.load(); });

  constructor() { this.wf.roles().subscribe({ next: r => this.roles.set(r), error: e => this.error.set(this.errorText(e)) }); }

  load(): void {
    this.loading.set(true);
    this.wf.listTiers(this.paysId()).subscribe({
      next: t => { this.tiers.set(t); this.loading.set(false); },
      error: e => { this.error.set(this.errorText(e)); this.loading.set(false); },
    });
  }

  /** Modifie un champ de la tranche en cours d'édition (met à jour le signal, donc les avertissements). */
  patch(change: Partial<StApprovalTierDto>): void {
    const e = this.editing();
    if (e) this.editing.set({ ...e, ...change });
  }

  /** Nouvelle tranche : commence juste après le plafond de la dernière tranche active. */
  add(): void {
    const last = [...this.tiers()].filter(t => t.isActive).sort((a, b) => a.minAmountEur - b.minAmountEur).at(-1);
    const min = last?.maxAmountEur != null ? +(last.maxAmountEur + 0.001).toFixed(3) : 0;
    this.edit({ id: null, paysId: this.paysId(), minAmountEur: min, maxAmountEur: null, isActive: true, roles: [] });
  }

  edit(t: StApprovalTierDto): void {
    this.formError.set(null);
    this.roleToAdd.set('');
    this.editing.set({ ...t, roles: [...t.roles] });
    const tr = (k: string) => this.translate.instant(k);
    this.formRef = this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: tr(t.id != null ? 'SUBCONTRACTING.MATRIX.EDIT_TITLE' : 'SUBCONTRACTING.MATRIX.NEW_TITLE'),
      icon:  'account_tree',
      body:  this.formTpl(),
      size:  'md',
      closeOnBackdrop: false,
      buttons: [
        { label: tr('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: () => this.closeForm() },
        { label: tr('ADMIN.COMMON.SAVE'),   variant: 'primary', icon: 'save', action: () => this.save() },
      ],
    });
  }

  closeForm(): void {
    this.formRef?.close();
    this.formRef = null;
    this.editing.set(null);
  }

  addRole(): void {
    const e = this.editing(), role = this.roleToAdd();
    if (!e || !role || e.roles.some(r => r.toLowerCase() === role.toLowerCase())) return;
    this.editing.set({ ...e, roles: [...e.roles, role] });
    this.roleToAdd.set('');
  }

  move(i: number, delta: -1 | 1): void {
    const e = this.editing();
    if (!e) return;
    const r = [...e.roles];
    const j = i + delta;
    if (j < 0 || j >= r.length) return;
    [r[i], r[j]] = [r[j], r[i]];
    this.editing.set({ ...e, roles: r });
  }

  removeRole(i: number): void {
    const e = this.editing();
    if (e) this.editing.set({ ...e, roles: e.roles.filter((_, k) => k !== i) });
  }

  save(): void {
    const e = this.editing();
    if (!e || this.saving()) return;
    // Les boutons de la modale sont figés à l'ouverture : la validation se signale ici.
    if (!e.roles.length) { this.formError.set(this.translate.instant('SUBCONTRACTING.MATRIX.ERROR_ROLES')); return; }
    this.saving.set(true);
    this.formError.set(null);
    this.wf.saveTier(e).subscribe({
      next: () => { this.saving.set(false); this.closeForm(); this.load(); },
      error: err => { this.saving.set(false); this.formError.set(this.errorText(err)); },
    });
  }

  /** Suppression confirmée dans une petite pop-up, comme la désactivation d'une valeur de liste. */
  confirmRemove(tier: StApprovalTierDto): void {
    if (tier.id == null) return;
    const t = (k: string) => this.translate.instant(k);
    const max = tier.maxAmountEur != null ? fmtAmt(tier.maxAmountEur, 'EUR') : t('SUBCONTRACTING.MATRIX.NO_MAX');
    this.modal.open({
      title: t('SUBCONTRACTING.MATRIX.A11Y.DELETE'),
      body:  `${t('SUBCONTRACTING.MATRIX.DELETE_CONFIRM')} (${fmtAmt(tier.minAmountEur, 'EUR')} → ${max})`,
      size:  'sm',
      buttons: [
        { label: t('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('ADMIN.COMMON.DELETE'), variant: 'primary', icon: 'delete', action: r => { r.close(); this.remove(tier.id!); } },
      ],
    });
  }

  private remove(id: number): void {
    this.error.set(null);
    this.wf.deleteTier(id).subscribe({ next: () => this.load(), error: e => this.error.set(this.errorText(e)) });
  }

  /** 422 → libellé de la règle s'il existe, sinon `detail` ; 403 → accès refusé. */
  private errorText(e: unknown): string {
    const { key, detail } = StWorkflowService.errorKey(e);
    const translated = key ? this.translate.instant(key) : null;
    if (translated && translated !== key) return translated;
    const status = (e as { status?: number })?.status;
    return status === 403 ? this.translate.instant('ERRORS.FORBIDDEN') : detail || this.translate.instant('ERRORS.SERVER');
  }
}
