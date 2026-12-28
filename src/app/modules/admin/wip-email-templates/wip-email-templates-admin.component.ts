import { Component, OnInit, TemplateRef, ViewChild, computed, inject, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import {
  BadgeCell, ButtonComponent, DafCellDirective, DataTableComponent,
  FieldMessageComponent, FormFieldComponent, ModalRef, ModalService, SelectComponent, SelectOption,
  TableAction, TableColumn, TableConfig, TableRow, ToggleComponent,
} from '@khalilrebhiitec/daf360';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { WipEmailTemplateService } from './wip-email-template.service';
import {
  SaveWipEmailTemplateRequest, WipEmailMode, WipEmailTemplate,
  WIP_EMAIL_TOKENS_BY_MODE,
} from './wip-email-template.model';
import { PermissionDirective } from '../../../shared/permission.directive';
import { tableTools } from '../../../shared/table-tools';
import { rememberPageState } from '../../../core/page-state';
import { injectAdminPaysScope } from '../admin-pays-scope';

@Component({
  selector: 'app-wip-email-templates-admin',
  standalone: true,
  imports: [
    TranslatePipe, PermissionDirective,
    DataTableComponent, DafCellDirective, ButtonComponent,
    FormFieldComponent, SelectComponent, ToggleComponent, FieldMessageComponent,
    RowActionsMenuComponent,
  ],
  host: { class: 'block' },
  templateUrl: './wip-email-templates-admin.component.html',
})
export class WipEmailTemplatesAdminComponent implements OnInit {
  private readonly svc       = inject(WipEmailTemplateService);
  private readonly translate = inject(TranslateService);
  private readonly modal     = inject(ModalService);

  /**
   * Pays affichés et pays de création — même règle que l'onglet Listes
   * (`injectAdminPaysScope`). Les modèles du groupe (défaut de tous les pays) restent visibles.
   */
  readonly paysScope = injectAdminPaysScope();
  /** Filtre « Pays » gardé en changeant de page Finance. */
  private readonly memory = rememberPageState('admin.wip-email-templates', { paysFilter: this.paysScope.filter });

  templates  = signal<WipEmailTemplate[]>([]);
  loading    = signal(true);
  error      = signal<string | null>(null);

  // ── Modale d'édition ─────────────────────────────────────────────────────────
  // ModalService (et non daf-drawer), même config que les autres modales de
  // /finance/admin : redimensionnable + agrandir.

  @ViewChild('formTpl') formTpl!: TemplateRef<unknown>;
  private modalRef: ModalRef | null = null;

  editing     = signal<WipEmailTemplate | null>(null);
  saving      = signal(false);
  formError   = signal<string | null>(null);

  mode            = signal<WipEmailMode>('TM');
  /** Pays choisis dans la pop-up (`GROUP_SCOPE` = modèle du groupe, utilisé à défaut). */
  formPays        = signal<string[]>([]);
  subjectTemplate = signal('');
  bodyTemplate    = signal('');
  active          = signal(true);

  readonly isEdit = computed(() => this.editing() !== null);

  readonly modeOptions = computed<SelectOption[]>(() => [
    { value: 'TM',       label: this.translate.instant('ADMIN.WIP_EMAIL_TPLS.MODE_TM') },
    { value: 'AV',       label: this.translate.instant('ADMIN.WIP_EMAIL_TPLS.MODE_AV') },
    { value: 'LIVRABLE', label: this.translate.instant('ADMIN.WIP_EMAIL_TPLS.MODE_LIVRABLE') },
    { value: 'TS',       label: this.translate.instant('ADMIN.WIP_EMAIL_TPLS.MODE_TS') },
  ]);

  readonly tokens = computed(() => WIP_EMAIL_TOKENS_BY_MODE[this.mode()] ?? []);

  readonly canSave = computed(() =>
    !!this.subjectTemplate().trim() && !!this.bodyTemplate().trim());

  // ── Table ────────────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'mode',    label: t('ADMIN.WIP_EMAIL_TPLS.COL_MODE'),   type: 'badge',  sortable: true },
      { key: 'scope',   label: t('ADMIN.WIP_EMAIL_TPLS.COL_SCOPE'),  type: 'text',   sortable: true },
      { key: 'subject', label: t('ADMIN.WIP_EMAIL_TPLS.COL_SUBJECT'),type: 'text',   sortable: true },
      { key: 'state',   label: t('ADMIN.WIP_EMAIL_TPLS.COL_STATE'),  type: 'badge',  sortable: true },
      rowMenuColumn(),
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return this.templates().filter(tpl => this.paysScope.shows(tpl.paysId)).map(tpl => ({
      id:      tpl.id,
      mode: {
        label:   t(`ADMIN.WIP_EMAIL_TPLS.MODE_${tpl.mode}`),
        options: { variant: tpl.mode === 'TM' ? 'info' : tpl.mode === 'AV' ? 'teal' : 'warning', size: 'sm' },
      } satisfies BadgeCell,
      scope:   this.paysScope.name(tpl.paysId),
      subject: tpl.subjectTemplate,
      state: {
        label:   t(tpl.active ? 'ADMIN.WIP_EMAIL_TPLS.ACTIVE' : 'ADMIN.WIP_EMAIL_TPLS.INACTIVE'),
        options: { variant: tpl.active ? 'success' : 'neutral', dot: true, size: 'sm' },
      } satisfies BadgeCell,
      _source: tpl,
    }));
  });

  readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      skeletonRows: 5,
      emptyMessage: this.translate.instant('ADMIN.WIP_EMAIL_TPLS.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  /** Actions d'un modèle, dans le menu ⋮ de la colonne `_actions`. */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [
      {
        id:      'edit',
        icon:    'edit',
        tooltip: this.translate.instant('ADMIN.COMMON.EDIT'),
        onClick: (row: TableRow) => this.openEdit(row['_source'] as WipEmailTemplate),
      },
      {
        id:      'delete',
        icon:    'delete',
        variant: 'danger',
        tooltip: this.translate.instant('ADMIN.COMMON.DELETE'),
        onClick: (row: TableRow) => this.remove(row['_source'] as WipEmailTemplate),
      },
    ];
  });

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc.list().subscribe({
      next:  tpls => { this.templates.set(tpls); this.loading.set(false); },
      error: ()   => {
        this.error.set(this.translate.instant('ADMIN.WIP_EMAIL_TPLS.ERROR_LOAD'));
        this.loading.set(false);
      },
    });
  }

  openCreate(): void {
    this.editing.set(null);
    this.resetForm();
    this.formPays.set(this.paysScope.defaultSelection());
    this.openModal();
  }

  openEdit(tpl: WipEmailTemplate): void {
    this.editing.set(tpl);
    this.formError.set(null);
    this.mode.set(tpl.mode);
    this.formPays.set(this.paysScope.selectionOf(tpl.paysId));
    this.subjectTemplate.set(tpl.subjectTemplate);
    this.bodyTemplate.set(tpl.bodyTemplate);
    this.active.set(tpl.active);
    this.openModal();
  }

  private openModal(): void {
    const t = (k: string) => this.translate.instant(k);
    this.modalRef = this.modal.open({
      minWidth:    '420px',
      minHeight:   '360px',
      resizable:   true,
      maximizable: true,
      title:       t(this.isEdit() ? 'ADMIN.WIP_EMAIL_TPLS.EDIT_TITLE' : 'ADMIN.WIP_EMAIL_TPLS.NEW_TITLE'),
      icon:        'mail_outline',
      body:        this.formTpl,
      size:        'lg',
      closeOnBackdrop: false,
      buttons: [
        { label: t('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('ADMIN.COMMON.SAVE'),   variant: 'primary', icon: 'save', action: () => this.save() },
      ],
    });
  }

  private resetForm(): void {
    this.formError.set(null);
    this.mode.set('TM');
    this.formPays.set([]);
    this.subjectTemplate.set('');
    this.bodyTemplate.set('');
    this.active.set(true);
  }

  save(): void {
    if (this.saving()) return;
    // Les boutons de modale ne suivent pas un signal : le contrôle se fait ici, avec
    // un message, au lieu d'un bouton grisé.
    if (!this.canSave()) {
      this.formError.set(this.translate.instant('ADMIN.WIP_EMAIL_TPLS.ERROR_REQUIRED'));
      return;
    }
    const paysIds = this.paysScope.toPaysIds(this.formPays());
    if (!paysIds.length) {
      this.formError.set(this.translate.instant('ADMIN.PAYS_SCOPE.ERR_REQUIRED'));
      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    // Un modèle de pays passe avant celui du groupe pour ce pays (même mode).
    const dtoFor = (paysId: number | null): SaveWipEmailTemplateRequest => ({
      mode:            this.mode(),
      paysId,
      subjectTemplate: this.subjectTemplate().trim(),
      bodyTemplate:    this.bodyTemplate().trim(),
      active:          this.active(),
    });
    const done = () => {
      this.saving.set(false);
      this.modalRef?.close();
      this.modalRef = null;
      this.load();
    };
    const editing = this.editing();
    if (editing) {
      this.svc.update(editing.id, dtoFor(paysIds[0])).subscribe({
        next: done,
        error: err => {
          this.saving.set(false);
          this.formError.set(err?.error?.message ?? this.translate.instant('ADMIN.WIP_EMAIL_TPLS.ERROR_SAVE'));
        },
      });
      return;
    }
    // Création : un modèle par pays coché ; la pop-up reste ouverte sur les pays en échec.
    forkJoin(paysIds.map(paysId => this.svc.create(dtoFor(paysId)).pipe(
      map(() => null),
      catchError(err => of(`${this.paysScope.name(paysId)} : ${err?.error?.message
        ?? this.translate.instant('ADMIN.WIP_EMAIL_TPLS.ERROR_SAVE')}`)),
    ))).subscribe(results => {
      const failed = paysIds.filter((_, i) => results[i] !== null);
      if (!failed.length) { done(); return; }
      this.saving.set(false);
      if (failed.length < paysIds.length) this.load();
      this.formPays.set(failed.map(id => this.paysScope.selectionOf(id)[0]));
      this.formError.set(results.filter(Boolean).join(' · '));
    });
  }

  onFormPaysChange(next: string[]): void {
    this.formPays.set(this.isEdit() ? next.slice(-1) : this.paysScope.normalize(this.formPays(), next));
  }

  remove(tpl: WipEmailTemplate): void {
    this.svc.delete(tpl.id).subscribe({
      next:  () => this.load(),
      error: err => this.error.set(err?.error?.message ?? this.translate.instant('ADMIN.WIP_EMAIL_TPLS.ERROR_DELETE')),
    });
  }

  insertToken(token: string): void {
    this.bodyTemplate.update(b => b ? `${b}${token}` : token);
  }
}
