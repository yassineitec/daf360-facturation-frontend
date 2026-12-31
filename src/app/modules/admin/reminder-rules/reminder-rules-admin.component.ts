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
import { ReminderRuleService } from '../../payments/reminder-rule.service';
import {
  REMINDER_TEMPLATE_TOKENS, ReminderRule, SaveReminderRuleRequest,
} from '../../payments/reminder-rule.model';
import { PermissionDirective } from '../../../shared/permission.directive';
import { searchTableRows, tableTools } from '../../../shared/table-tools';
import { offsetLabel } from '../../payments/payments-display';
import { injectAdminPaysScope } from '../admin-pays-scope';
import { orphanRolesOf, roleLabel } from '../../payments/role-tokens';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import type { RecouvrementSettingsDto } from '../../payments/recouvrement-approvals/recouvrement-case.model';
import {
  DunningTemplateDto, DunningTemplatePreview, RecouvrementAdminService,
} from '../recouvrement-settings/recouvrement-admin.service';
import {
  TEMPLATE_LANGUAGES, TEMPLATE_SUBJECT_MAX, TemplateLanguage, appendToken, canEditTemplateScope, hasClientTemplate,
  parseInvoiceId, resolveTemplate, templateError, templateTokenKey,
} from './dunning-templates.logic';

/** Valeur du sélecteur de périmètre des modèles pour le modèle du groupe. */
const TPL_GROUP = 'GROUP';

/**
 * Administration de l'échéancier de recouvrement — l'onglet « Relances ».
 *
 * Chaque ligne est un palier : un code, deux libellés, un décalage signé par rapport à
 * l'échéance de la facture, les rôles convoqués, et l'envoi ou non au client. Le
 * planificateur quotidien et le générateur d'échéancier lisent exactement cette table ;
 * il n'y a plus de liste en dur côté serveur.
 *
 * <h2>Deux garde-fous portés par l'écran</h2>
 * - **Le code se verrouille dès qu'il est utilisé.** `inUse` vient du serveur (il compte
 *   les relances portant ce code) ; le champ passe en lecture seule et le formulaire le
 *   dit, plutôt que de laisser tenter une modification que l'API refuserait.
 * - **Les rôles se choisissent, ils ne se tapent pas.** La liste vient des `role_name`
 *   réellement présents dans `users_ref` — la colonne sur laquelle le planificateur
 *   résout les adresses. Un rôle saisi à la main qui n'existe pas dans l'annuaire donne
 *   un palier sans destinataire, sans que rien ne le signale au moment de la saisie.
 *   Les jetons `@AFFAIRE_RESPONSABLE(S)` (résolus par facture) s'affichent par leur libellé et ne
 *   sont jamais « orphelins ».
 *
 * <h2>Le client n'est jamais relancé automatiquement (F.06)</h2>
 * L'ancien interrupteur « Envoyer aussi au client » est retiré : le planificateur ne convoque que
 * les rôles internes, et la personne responsable du palier envoie elle-même le brouillon depuis sa
 * file de relance. Le brouillon vient des **modèles** du palier (sous-section « Modèles », une par
 * langue, de l'entité ou du groupe), gérés avec FACT_MANAGE_RECOUVREMENT_SETTINGS.
 */
@Component({
  selector: 'app-reminder-rules-admin',
  imports: [
    TranslatePipe, PermissionDirective,
    DataTableComponent, DafCellDirective, ButtonComponent,
    FormFieldComponent, SelectComponent, ToggleComponent, FieldMessageComponent,
    SearchToolbarComponent, RowActionsMenuComponent,
  ],
  host: { class: 'block' },
  templateUrl: './reminder-rules-admin.component.html',
})
export class ReminderRulesAdminComponent implements OnInit {
  private readonly svc       = inject(ReminderRuleService);
  private readonly translate = inject(TranslateService);
  private readonly modal     = inject(ModalService);
  private readonly userStore = inject(UserStore);
  private readonly toast     = inject(ToastService);
  private readonly header    = inject(HeaderPaysService);
  private readonly recAdmin  = inject(RecouvrementAdminService);

  /**
   * Pays affichés et pays de création — même règle que l'onglet Listes (voir
   * `injectAdminPaysScope`) : les règles du groupe restent toujours visibles.
   */
  readonly paysScope = injectAdminPaysScope();
  /** Pays choisis dans la pop-up (`GROUP_SCOPE` = règle du groupe). */
  formPays = signal<string[]>([]);

  rules         = signal<ReminderRule[]>([]);
  availableRoles = signal<string[]>([]);
  loading        = signal(true);
  error          = signal<string | null>(null);

  readonly tokens = REMINDER_TEMPLATE_TOKENS;

  // ── Pop-up d'édition ──────────────────────────────────────────────────────

  private readonly formTpl = viewChild.required<TemplateRef<unknown>>('formTpl');
  private formRef: ModalRef | null = null;

  editing     = signal<ReminderRule | null>(null);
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

  /**
   * Aperçu du décalage pendant la saisie, par le même formateur que la table et que la
   * fiche de recouvrement — les trois écrivaient « J+30 » chacun à leur façon, et le
   * serveur en renvoyait une quatrième version, française jusque dans l'interface
   * anglaise.
   */
  readonly offsetPreview = computed(() => {
    const n = Number(this.offsetDays());
    if (!Number.isFinite(n)) return '—';
    return offsetLabel(n, (k, p) => this.translate.instant(k, p));
  });

  /** Les jetons `@AFFAIRE_RESPONSABLE(S)` par leur libellé, les rôles de l'annuaire tels quels. */
  readonly roleOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return this.availableRoles().map(r => ({ value: r, label: this.roleText(r) }));
  });

  roleText(role: string): string {
    return roleLabel(role, k => this.translate.instant(k));
  }

  /**
   * Un rôle configuré sur une règle mais absent de `users_ref` : le palier n'a alors
   * aucun destinataire interne. C'est le seul défaut de configuration qui ne se voit pas
   * autrement — la règle a l'air complète, et rien ne part.
   */
  readonly orphanRoles = computed(() => {
    const known = new Set(this.availableRoles());
    if (!known.size) return new Map<number, string[]>();
    return new Map(this.rules()
      .map(r => [r.id, orphanRolesOf(r.roles, known)] as const)
      .filter(([, missing]) => missing.length > 0));
  });

  // ── Tableau ───────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Tri local (toutes les règles arrivent en un appel, sans pagination). Le palier se
    // trie sur son décalage en jours (J-5 avant J+30), la règle sur son libellé dans la
    // langue affichée, les destinataires sur leur nombre.
    const en = this.translate.currentLang() === 'en';
    return [
      { key: 'offset',    label: t('ADMIN.REMINDERS.COL_OFFSET'),  type: 'badge',  sortable: true,
        sortAccessor: row => row['_offsetDays'] as number },
      { key: 'rule',      label: t('ADMIN.REMINDERS.COL_RULE'),    type: 'custom', sortable: true,
        sortAccessor: row => ((en ? row['_labelEn'] : row['_labelFr']) as string | null) ?? (row['_code'] as string) },
      { key: 'audience',  label: t('ADMIN.REMINDERS.COL_ROLES'),   type: 'custom', sortable: true,
        sortAccessor: row => (row['_roles'] as unknown[] | null)?.length ?? 0 },
      { key: 'scope',     label: t('ADMIN.REMINDERS.COL_SCOPE'),   type: 'text',   sortable: true },
      { key: 'state',     label: t('ADMIN.REMINDERS.COL_STATE'),   type: 'badge',  sortable: true },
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
        // Avant échéance vs après : ce ne sont pas les mêmes gestes, la couleur le dit.
        options: { variant: r.offsetDays > 0 ? 'warning' : 'info', size: 'sm' },
      } satisfies BadgeCell,
      _offsetDays:  r.offsetDays,
      _code:        r.code,
      _labelFr:     r.labelFr,
      _labelEn:     r.labelEn,
      _roles:       r.roles,
      _roleLabels:  r.roles.map(role => this.roleText(role)),
      _orphans:     orphans.get(r.id) ?? [],
      scope:        this.paysScope.name(r.paysId),
      state: {
        label:   t(r.isActive ? 'ADMIN.REMINDERS.ACTIVE' : 'ADMIN.REMINDERS.INACTIVE'),
        options: { variant: r.isActive ? 'success' : 'neutral', dot: true, size: 'sm' },
      } satisfies BadgeCell,
      _source: r,
    }));
  });

  /** Recherche texte côté client (toutes les règles arrivent en un appel). */
  readonly search = signal('');
  /** Recherche gardée en changeant de page Finance. */
  private readonly memory = rememberPageState('admin.reminder-rules', {
    search: this.search, paysFilter: this.paysScope.filter,
  });

  /**
   * Les `sortAccessor` du palier, de la règle et des destinataires rendent un nombre ou un
   * seul libellé (bons pour trier, pas pour chercher) : la recherche lit ici le texte
   * affiché — libellé du palier, code + deux libellés, rôles.
   */
  private readonly searchColumns = computed<TableColumn[]>(() =>
    this.columns().map(c => {
      switch (c.key) {
        case 'offset':   return { ...c, sortAccessor: undefined };
        case 'rule':     return { ...c, sortAccessor: (row: TableRow) =>
          [row['_code'], row['_labelFr'], row['_labelEn']].filter(Boolean).join(' ') };
        case 'audience': return { ...c, sortAccessor: (row: TableRow) =>
          [...((row['_roles'] as string[] | null) ?? []), ...((row['_roleLabels'] as string[] | null) ?? [])].join(' ') };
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
      skeletonRows: 7,
      emptyMessage: this.translate.instant('ADMIN.REMINDERS.EMPTY'),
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
        onClick: (row: TableRow) => this.openEdit(row['_source'] as ReminderRule),
      },
      {
        // Modèles de relance client du palier (F.06 WP1F.6) : FACT_MANAGE_RECOUVREMENT_SETTINGS.
        id:      'templates',
        icon:    'mail',
        tooltip: this.translate.instant('ADMIN.REMINDERS.TEMPLATES.ACTION'),
        hidden:  () => !this.canManageTemplates(),
        onClick: (row: TableRow) => this.openTemplates(row['_source'] as ReminderRule),
      },
      {
        id:      'delete',
        icon:    'delete',
        variant: 'danger',
        tooltip: this.translate.instant('ADMIN.REMINDERS.DELETE'),
        // Une règle utilisée ne se supprime pas : elle est le seul endroit qui sait
        // traduire son code. Cacher l'action plutôt que laisser l'API la refuser.
        hidden:  (row: TableRow) => (row['_source'] as ReminderRule).inUse,
        onClick: (row: TableRow) => this.remove(row['_source'] as ReminderRule),
      },
    ];
  });

  // ── Chargement ────────────────────────────────────────────────────────────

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
        this.error.set(this.translate.instant('ADMIN.REMINDERS.ERROR_LOAD'));
        this.loading.set(false);
      },
    });
  }

  // ── Édition ───────────────────────────────────────────────────────────────

  openCreate(): void {
    this.editing.set(null);
    this.resetForm();
    this.formPays.set(this.paysScope.defaultSelection());
    this.openFormModal();
  }

  openEdit(rule: ReminderRule): void {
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
      title: t(this.isEdit() ? 'ADMIN.REMINDERS.EDIT_TITLE' : 'ADMIN.REMINDERS.NEW_TITLE'),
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
      // Le `disabled` des boutons de la modale est figé à l'ouverture : la validation
      // des champs requis se signale ici plutôt qu'en grisant le bouton.
      this.formError.set(this.translate.instant('ADMIN.REMINDERS.ERROR_REQUIRED'));
      return;
    }
    const paysIds = this.paysScope.toPaysIds(this.formPays());
    if (!paysIds.length) {
      this.formError.set(this.translate.instant('ADMIN.PAYS_SCOPE.ERR_REQUIRED'));
      return;
    }
    this.saving.set(true);
    this.formError.set(null);

    // Groupe (`null`) ou un pays : une règle de pays remplace, dans ce pays, celle du groupe
    // qui porte le même code.
    const dtoFor = (paysId: number | null): SaveReminderRuleRequest => ({
      paysId,
      code:         this.code().trim().toUpperCase(),
      labelFr:      this.labelFr().trim(),
      labelEn:      this.labelEn().trim(),
      offsetDays:   Number(this.offsetDays()),
      roles:        this.roles(),
      // Jamais d'envoi automatique au client : le drapeau hérité est remis à faux à l'enregistrement.
      notifyClient: false,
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
          this.formError.set(err?.error?.message
            ?? this.translate.instant('ADMIN.REMINDERS.ERROR_SAVE'));
        },
      });
      return;
    }

    // Création : une règle par pays coché. Un pays refusé (code déjà pris…) n'empêche pas
    // les autres ; la pop-up reste ouverte sur les seuls pays en échec, avec leur message.
    forkJoin(paysIds.map(paysId => this.svc.create(dtoFor(paysId)).pipe(
      map(() => null),
      catchError(err => of(`${this.paysScope.name(paysId)} : ${err?.error?.message
        ?? this.translate.instant('ADMIN.REMINDERS.ERROR_SAVE')}`)),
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

  remove(rule: ReminderRule): void {
    this.svc.delete(rule.id).subscribe({
      next:  () => this.load(),
      error: err => this.error.set(err?.error?.message
        ?? this.translate.instant('ADMIN.REMINDERS.ERROR_DELETE')),
    });
  }

  /** Ajoute un jeton à la fin du corps — évite de les faire recopier de mémoire. */
  insertToken(token: string): void {
    this.emailBody.update(b => (b ? `${b}${token}` : token));
  }

  // ═══ Modèles de relance client (F.06 WP1F.6) ══════════════════════════════

  readonly tokenKey = templateTokenKey;
  readonly languages = TEMPLATE_LANGUAGES;
  readonly subjectMax = TEMPLATE_SUBJECT_MAX;

  readonly canManageTemplates = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('FACT_MANAGE_RECOUVREMENT_SETTINGS');
  });
  readonly isSuperAdmin = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('FACT_SUPER_ADMIN');
  });

  private readonly templatesTpl = viewChild.required<TemplateRef<unknown>>('templatesTpl');

  readonly tplRule      = signal<ReminderRule | null>(null);
  readonly tplEntities  = signal<RecouvrementSettingsDto[]>([]);
  /** `GROUP` ou l'id de l'entité (chaîne, pour `daf-select`). */
  readonly tplScope     = signal<string>(TPL_GROUP);
  readonly tplLang      = signal<TemplateLanguage>('FR');
  readonly tplList      = signal<DunningTemplateDto[]>([]);
  readonly tplLoading   = signal(false);
  readonly tplError     = signal<string | null>(null);
  readonly tplSubject   = signal('');
  readonly tplBody      = signal('');
  readonly tplActive    = signal(true);
  readonly tplSaving    = signal(false);
  readonly tplDirty     = signal(false);
  readonly previewInvoice = signal<string | number | null>(null);
  readonly previewBusy    = signal(false);
  readonly previewError   = signal<string | null>(null);
  readonly previewResult  = signal<DunningTemplatePreview | null>(null);

  readonly tplHasClientTemplate = computed(() => hasClientTemplate(this.tplRule()?.code));
  readonly tplScopePaysId = computed<number | null>(() => {
    const v = this.tplScope();
    return v === TPL_GROUP ? null : Number(v) || null;
  });
  readonly tplEditable = computed(() => canEditTemplateScope(this.tplScopePaysId(), this.isSuperAdmin()));

  readonly tplScopeOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      ...this.tplEntities().map(e => ({
        value: String(e.paysId),
        label: [this.paysScope.name(e.paysId), e.isoCode].filter(Boolean).join(' · '),
      })),
      { value: TPL_GROUP, label: this.translate.instant('ADMIN.REMINDERS.TEMPLATES.SCOPE_GROUP') },
    ];
  });

  /** Modèle de l'entité / du groupe et celui qui s'applique, pour le palier et la langue choisis. */
  readonly tplResolved = computed(() => {
    const rule = this.tplRule();
    if (!rule) return null;
    return resolveTemplate(this.tplList(), rule.code, this.tplLang(), this.tplScopePaysId());
  });

  /** Ce que l'éditeur montre : modèle propre, ou celui du groupe en point de départ (hérité). */
  readonly tplInherited = computed(() => {
    const r = this.tplResolved();
    return this.tplScopePaysId() != null && !r?.own && !!r?.group;
  });

  openTemplates(rule: ReminderRule): void {
    this.tplRule.set(rule);
    this.tplLang.set('FR');
    this.tplList.set([]);
    this.tplError.set(null);
    this.previewResult.set(null);
    this.previewError.set(null);
    this.previewInvoice.set(null);
    this.modal.open({
      minWidth: '360px',
      resizable: true,
      maximizable: true,
      title: this.translate.instant('ADMIN.REMINDERS.TEMPLATES.TITLE'),
      subtitle: `${this.translate.currentLang() === 'en' ? rule.labelEn : rule.labelFr} · ${rule.code}`,
      icon: 'mail',
      size: 'lg',
      body: this.templatesTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: this.translate.instant('ADMIN.REMINDERS.TEMPLATES.CLOSE'), variant: 'secondary', action: r => r.close() },
      ],
    });
    if (!hasClientTemplate(rule.code)) return;
    this.tplLoading.set(true);
    this.recAdmin.entities().pipe(catchError(() => of([] as RecouvrementSettingsDto[]))).subscribe(entities => {
      this.tplEntities.set(entities);
      // Périmètre par défaut : l'entité de la règle, sinon le drapeau unique, sinon la première ;
      // le groupe en dernier recours.
      const flags = (this.header.paysList() ?? '').split(',').map(Number).filter(n => n > 0);
      const has = (id: number | null | undefined) => id != null && entities.some(e => e.paysId === id);
      const pick = has(rule.paysId) ? rule.paysId
        : flags.length === 1 && has(flags[0]) ? flags[0]
        : entities[0]?.paysId ?? null;
      this.tplScope.set(pick != null ? String(pick) : TPL_GROUP);
      this.loadTemplates();
    });
  }

  private loadTemplates(): void {
    this.tplLoading.set(true);
    this.tplError.set(null);
    this.recAdmin.templates(this.tplScopePaysId()).subscribe({
      next: list => {
        this.tplList.set(list ?? []);
        this.tplLoading.set(false);
        this.fillEditor();
      },
      error: e => {
        this.tplList.set([]);
        this.tplLoading.set(false);
        this.tplError.set(e?.error?.message ?? this.translate.instant('ADMIN.REMINDERS.TEMPLATES.ERRORS.LOAD'));
        this.fillEditor();
      },
    });
  }

  private fillEditor(): void {
    const r = this.tplResolved();
    const src = this.tplScopePaysId() != null ? (r?.own ?? r?.group ?? null) : (r?.group ?? null);
    this.tplSubject.set(src?.subject ?? '');
    this.tplBody.set(src?.body ?? '');
    this.tplActive.set(src ? src.isActive !== false : true);
    this.tplDirty.set(false);
    this.previewResult.set(null);
    this.previewError.set(null);
  }

  onTplScope(values: string[]): void {
    const v = values[values.length - 1];
    if (!v || v === this.tplScope()) return;
    this.tplScope.set(v);
    this.loadTemplates();
  }

  onTplLang(lang: TemplateLanguage): void {
    if (lang === this.tplLang()) return;
    this.tplLang.set(lang);
    this.fillEditor();
  }

  setTplSubject(v: unknown): void { this.tplSubject.set((v as string) ?? ''); this.tplDirty.set(true); this.tplError.set(null); }
  setTplBody(v: unknown): void { this.tplBody.set((v as string) ?? ''); this.tplDirty.set(true); this.tplError.set(null); }

  insertTemplateToken(token: string): void {
    if (!this.tplEditable()) return;
    this.tplBody.update(b => appendToken(b, token));
    this.tplDirty.set(true);
  }

  saveTemplate(): void {
    const rule = this.tplRule();
    if (!rule || this.tplSaving() || !this.tplEditable()) return;
    const err = templateError(this.tplSubject(), this.tplBody());
    if (err) { this.tplError.set(this.translate.instant(err, { max: TEMPLATE_SUBJECT_MAX })); return; }
    this.tplSaving.set(true);
    this.tplError.set(null);
    this.recAdmin.saveTemplate({
      paysId: this.tplScopePaysId(), stepCode: rule.code, language: this.tplLang(),
      subject: this.tplSubject().trim(), body: this.tplBody(), isActive: this.tplActive(),
    }).subscribe({
      next: () => {
        this.tplSaving.set(false);
        this.toast.success(this.translate.instant('ADMIN.REMINDERS.TEMPLATES.SAVED'));
        this.loadTemplates();
      },
      error: e => {
        this.tplSaving.set(false);
        this.tplError.set(e?.error?.message ?? this.translate.instant('ADMIN.REMINDERS.TEMPLATES.ERRORS.SAVE'));
      },
    });
  }

  /** Aperçu du texte en cours (non enregistré) rendu pour une facture choisie — rien n'est envoyé. */
  runPreview(): void {
    const rule = this.tplRule();
    const invoiceId = parseInvoiceId(this.previewInvoice());
    if (!rule) return;
    if (invoiceId == null) {
      this.previewError.set(this.translate.instant('ADMIN.REMINDERS.TEMPLATES.ERRORS.INVOICE_ID'));
      return;
    }
    this.previewBusy.set(true);
    this.previewError.set(null);
    this.recAdmin.preview({
      invoiceId, stepCode: rule.code, language: this.tplLang(),
      subject: this.tplSubject() || null, body: this.tplBody() || null,
    }).subscribe({
      next: res => { this.previewBusy.set(false); this.previewResult.set(res); },
      error: e => {
        this.previewBusy.set(false);
        this.previewResult.set(null);
        this.previewError.set(e?.error?.message ?? this.translate.instant('ADMIN.REMINDERS.TEMPLATES.ERRORS.PREVIEW'));
      },
    });
  }
}
