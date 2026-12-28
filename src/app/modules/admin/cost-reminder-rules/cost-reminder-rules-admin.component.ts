import { Component, OnInit, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { rememberPageState } from '../../../core/page-state';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import {
  BadgeCell, ButtonComponent, DafCellDirective, DataTableComponent,
  FieldMessageComponent, FormFieldComponent, ModalRef, ModalService, SelectComponent, SelectOption,
  SearchToolbarComponent, TableAction, TableColumn, TableConfig, TableRow, ToggleComponent,
} from '@khalilrebhiitec/daf360';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { CostReminderRuleService } from '../../cost/cost-reminder-rule.service';
import {
  COST_REMINDER_TEMPLATE_TOKENS, CostReminderRule, SaveCostReminderRuleRequest,
} from '../../cost/cost-reminder-rule.model';
import { PermissionDirective } from '../../../shared/permission.directive';
import { searchTableRows, tableTools } from '../../../shared/table-tools';
import { offsetLabel } from '../../payments/payments-display';
import { injectAdminPaysScope } from '../admin-pays-scope';

/**
 * Administration de l'échéancier de paiement fournisseur — onglet "Relances fournisseurs".
 * Mirrors ReminderRulesAdminComponent (client side), minus notify-client — ces relances
 * sont toujours internes, les fournisseurs n'ayant pas d'adresse e-mail enregistrée.
 */
@Component({
  selector: 'app-cost-reminder-rules-admin',
  imports: [
    TranslatePipe, PermissionDirective,
    DataTableComponent, DafCellDirective, ButtonComponent,
    FormFieldComponent, SelectComponent, ToggleComponent, FieldMessageComponent,
    SearchToolbarComponent, RowActionsMenuComponent,
  ],
  host: { class: 'block' },
  templateUrl: './cost-reminder-rules-admin.component.html',
})
export class CostReminderRulesAdminComponent implements OnInit {
  private readonly svc       = inject(CostReminderRuleService);
  private readonly translate = inject(TranslateService);
  private readonly modal     = inject(ModalService);

  /** Pays affichés et pays de création — même règle que l'onglet Listes (`injectAdminPaysScope`). */
  readonly paysScope = injectAdminPaysScope();
  /** Pays choisis dans la pop-up (`GROUP_SCOPE` = règle du groupe). */
  formPays = signal<string[]>([]);

  rules          = signal<CostReminderRule[]>([]);
  availableRoles = signal<string[]>([]);
  loading        = signal(true);
  error          = signal<string | null>(null);

  readonly tokens = COST_REMINDER_TEMPLATE_TOKENS;

  private readonly formTpl = viewChild.required<TemplateRef<unknown>>('formTpl');
  private formRef: ModalRef | null = null;

  editing     = signal<CostReminderRule | null>(null);
  saving      = signal(false);
  formError   = signal<string | null>(null);
  dispatching = signal(false);

  code         = signal('');
  labelFr      = signal('');
  labelEn      = signal('');
  offsetDays   = signal('0');
  roles        = signal<string[]>([]);
  emailSubject = signal('');
  emailBody    = signal('');
  isActive     = signal(true);

  readonly isEdit     = computed(() => this.editing() !== null);
  readonly codeLocked = computed(() => this.editing()?.inUse === true);

  readonly offsetPreview = computed(() => {
    const n = Number(this.offsetDays());
    if (!Number.isFinite(n)) return '—';
    return offsetLabel(n, (k, p) => this.translate.instant(k, p));
  });

  readonly roleOptions = computed<SelectOption[]>(() =>
    this.availableRoles().map(r => ({ value: r, label: r })));

  readonly orphanRoles = computed(() => {
    const known = new Set(this.availableRoles());
    if (!known.size) return new Map<number, string[]>();
    return new Map(this.rules()
      .map(r => [r.id, r.roles.filter(role => !known.has(role))] as const)
      .filter(([, missing]) => missing.length > 0));
  });

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const en = this.translate.currentLang() === 'en';
    return [
      { key: 'offset',   label: t('ADMIN.COST_REMINDERS.COL_OFFSET'), type: 'badge',  sortable: true,
        sortAccessor: row => row['_offsetDays'] as number },
      { key: 'rule',     label: t('ADMIN.COST_REMINDERS.COL_RULE'),   type: 'custom', sortable: true,
        sortAccessor: row => ((en ? row['_labelEn'] : row['_labelFr']) as string | null) ?? (row['_code'] as string) },
      { key: 'audience', label: t('ADMIN.COST_REMINDERS.COL_ROLES'),  type: 'custom', sortable: true,
        sortAccessor: row => (row['_roles'] as unknown[] | null)?.length ?? 0 },
      { key: 'scope',    label: t('ADMIN.COST_REMINDERS.COL_SCOPE'),  type: 'text',   sortable: true },
      { key: 'state',    label: t('ADMIN.COST_REMINDERS.COL_STATE'),  type: 'badge',  sortable: true },
      rowMenuColumn(),
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const orphans = this.orphanRoles();

    return this.rules().filter(r => this.paysScope.shows(r.paysId)).map(r => ({
      id: r.id,
      offset: {
        label:   offsetLabel(r.offsetDays, t),
        options: { variant: r.offsetDays > 0 ? 'warning' : 'info', size: 'sm' },
      } satisfies BadgeCell,
      _offsetDays: r.offsetDays,
      _code:       r.code,
      _labelFr:    r.labelFr,
      _labelEn:    r.labelEn,
      _roles:      r.roles,
      _orphans:    orphans.get(r.id) ?? [],
      scope:       this.paysScope.name(r.paysId),
      state: {
        label:   t(r.isActive ? 'ADMIN.COST_REMINDERS.ACTIVE' : 'ADMIN.COST_REMINDERS.INACTIVE'),
        options: { variant: r.isActive ? 'success' : 'neutral', dot: true, size: 'sm' },
      } satisfies BadgeCell,
      _source: r,
    }));
  });

  readonly search = signal('');
  /** Recherche gardée en changeant de page Finance. */
  private readonly memory = rememberPageState('admin.cost-reminder-rules', {
    search: this.search, paysFilter: this.paysScope.filter,
  });

  private readonly searchColumns = computed<TableColumn[]>(() =>
    this.columns().map(c => {
      switch (c.key) {
        case 'offset':   return { ...c, sortAccessor: undefined };
        case 'rule':     return { ...c, sortAccessor: (row: TableRow) =>
          [row['_code'], row['_labelFr'], row['_labelEn']].filter(Boolean).join(' ') };
        case 'audience': return { ...c, sortAccessor: (row: TableRow) =>
          ((row['_roles'] as string[] | null) ?? []).join(' ') };
        default:         return c;
      }
    }));

  readonly filteredRows = computed<TableRow[]>(() =>
    searchTableRows(this.rows(), this.searchColumns(), this.search()));

  readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: 4,
      emptyMessage: this.translate.instant('ADMIN.COST_REMINDERS.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  /** Actions d'une règle, dans le menu ⋮ de la colonne `_actions`. */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [
      {
        id:      'edit',
        icon:    'edit',
        tooltip: this.translate.instant('ADMIN.COMMON.EDIT'),
        onClick: (row: TableRow) => this.openEdit(row['_source'] as CostReminderRule),
      },
      {
        id:      'delete',
        icon:    'delete',
        variant: 'danger',
        tooltip: this.translate.instant('ADMIN.COST_REMINDERS.DELETE'),
        // Une règle utilisée ne se supprime pas (même règle que les relances clients).
        hidden:  (row: TableRow) => (row['_source'] as CostReminderRule).inUse,
        onClick: (row: TableRow) => this.remove(row['_source'] as CostReminderRule),
      },
    ];
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    forkJoin({
      rules: this.svc.list(),
      roles: this.svc.availableRoles(),
    }).subscribe({
      next: ({ rules, roles }) => {
        this.rules.set(rules);
        this.availableRoles.set(roles);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(this.translate.instant('ADMIN.COST_REMINDERS.ERROR_LOAD'));
        this.loading.set(false);
      },
    });
  }

  openCreate(): void {
    this.editing.set(null);
    this.resetForm();
    this.formPays.set(this.paysScope.defaultSelection());
    this.openFormModal();
  }

  openEdit(rule: CostReminderRule): void {
    this.editing.set(rule);
    this.formError.set(null);
    this.formPays.set(this.paysScope.selectionOf(rule.paysId));
    this.code.set(rule.code);
    this.labelFr.set(rule.labelFr);
    this.labelEn.set(rule.labelEn);
    this.offsetDays.set(String(rule.offsetDays));
    this.roles.set([...rule.roles]);
    this.emailSubject.set(rule.emailSubject ?? '');
    this.emailBody.set(rule.emailBody ?? '');
    this.isActive.set(rule.isActive);
    this.openFormModal();
  }

  private openFormModal(): void {
    const t = (k: string) => this.translate.instant(k);
    this.formRef = this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t(this.isEdit() ? 'ADMIN.COST_REMINDERS.EDIT_TITLE' : 'ADMIN.COST_REMINDERS.NEW_TITLE'),
      icon:  'notifications_active',
      body:  this.formTpl(),
      size:  'lg',
      closeOnBackdrop: false,
      buttons: [
        { label: t('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: () => this.closeForm() },
        { label: t('ADMIN.COMMON.SAVE'),   variant: 'primary', icon: 'save', action: () => this.save() },
      ],
    });
  }

  closeForm(): void {
    this.formRef?.close();
    this.formRef = null;
  }

  private resetForm(): void {
    this.formError.set(null);
    this.code.set('');
    this.labelFr.set('');
    this.labelEn.set('');
    this.offsetDays.set('0');
    this.roles.set([]);
    this.emailSubject.set('');
    this.emailBody.set('');
    this.isActive.set(true);
  }

  readonly canSave = computed(() =>
    !!this.code().trim()
    && !!this.labelFr().trim()
    && !!this.labelEn().trim()
    && Number.isInteger(Number(this.offsetDays())));

  save(): void {
    if (this.saving()) return;
    if (!this.canSave()) {
      this.formError.set(this.translate.instant('ADMIN.COST_REMINDERS.ERROR_REQUIRED'));
      return;
    }
    const paysIds = this.paysScope.toPaysIds(this.formPays());
    if (!paysIds.length) {
      this.formError.set(this.translate.instant('ADMIN.PAYS_SCOPE.ERR_REQUIRED'));
      return;
    }
    this.saving.set(true);
    this.formError.set(null);

    const dtoFor = (paysId: number | null): SaveCostReminderRuleRequest => ({
      paysId,
      code:         this.code().trim().toUpperCase(),
      labelFr:      this.labelFr().trim(),
      labelEn:      this.labelEn().trim(),
      offsetDays:   Number(this.offsetDays()),
      roles:        this.roles(),
      emailSubject: this.emailSubject().trim() || null,
      emailBody:    this.emailBody().trim() || null,
      isActive:     this.isActive(),
    });

    const editing = this.editing();
    if (editing) {
      this.svc.update(editing.id, dtoFor(paysIds[0])).subscribe({
        next: () => { this.saving.set(false); this.closeForm(); this.load(); },
        error: err => {
          this.saving.set(false);
          this.formError.set(err?.error?.detail ?? err?.error?.message
            ?? this.translate.instant('ADMIN.COST_REMINDERS.ERROR_SAVE'));
        },
      });
      return;
    }

    // Création : une règle par pays coché ; la pop-up reste ouverte sur les pays en échec.
    forkJoin(paysIds.map(paysId => this.svc.create(dtoFor(paysId)).pipe(
      map(() => null),
      catchError(err => of(`${this.paysScope.name(paysId)} : ${err?.error?.detail ?? err?.error?.message
        ?? this.translate.instant('ADMIN.COST_REMINDERS.ERROR_SAVE')}`)),
    ))).subscribe(results => {
      this.saving.set(false);
      const failed = paysIds.filter((_, i) => results[i] !== null);
      if (!failed.length) { this.closeForm(); this.load(); return; }
      if (failed.length < paysIds.length) this.load();
      this.formPays.set(failed.map(id => this.paysScope.selectionOf(id)[0]));
      this.formError.set(results.filter(Boolean).join(' · '));
    });
  }

  onFormPaysChange(next: string[]): void {
    this.formPays.set(this.isEdit() ? next.slice(-1) : this.paysScope.normalize(this.formPays(), next));
  }

  triggerDispatch(): void {
    this.dispatching.set(true);
    this.svc.dispatch().subscribe({
      next:  () => { this.dispatching.set(false); this.load(); },
      error: () =>   this.dispatching.set(false),
    });
  }

  remove(rule: CostReminderRule): void {
    this.svc.delete(rule.id).subscribe({
      next:  () => this.load(),
      error: err => this.error.set(err?.error?.detail ?? err?.error?.message
        ?? this.translate.instant('ADMIN.COST_REMINDERS.ERROR_DELETE')),
    });
  }

  insertToken(token: string): void {
    this.emailBody.update(b => (b ? `${b}${token}` : token));
  }
}
