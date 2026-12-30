import {
  Component, DestroyRef, Directive, OnInit, TemplateRef, computed, inject, input, signal, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import {
  BadgeCell, ButtonComponent, DafCellDirective, DataTableComponent, FieldMessageComponent, FormFieldComponent,
  ModalRef, ModalService, SelectComponent,
} from '@khalilrebhiitec/daf360';
import type { SelectOption, TableAction, TableColumn, TableConfig, TableRow } from '@khalilrebhiitec/daf360';
import { BankAccountService } from '../../payments/bank-accounts/bank-account.service';
import type { BankAccountDto } from '../../payments/bank-accounts/bank-account.model';
import {
  BANK_STRATEGIES, bankAccountsAccess, displayMask, encryptionAfterError, encryptionStateOf, normalizeStrategy,
} from '../../payments/bank-accounts/bank-account.logic';
import type { EncryptionState } from '../../payments/bank-accounts/bank-account.logic';
import { BankStrategyBadgeComponent } from '../../payments/bank-accounts/bank-strategy-badge.component';
import {
  BANK_NAME_MAX, IDENTIFIER_MAX, IDENTIFIER_MIN, IDENTIFIER_TYPES, LABEL_MAX, TOLERANCE_MAX,
  bankAccountFormOf, checkBankAccountForm, currencyChoices, emptyBankAccountForm,
} from './bank-account-form.logic';
import type { BankAccountField, BankAccountForm } from './bank-account-form.logic';
import { BankMatchSettingsCardComponent } from './bank-match-settings-card.component';
import { accountToleranceLabel } from './bank-match-settings.logic';
import { pickEntity, scopedEntities } from '../../payments/recouvrement-provisions/provision.logic';
import { formatPercent, serverMessage } from '../../payments/recouvrement-format';
import { AffaireService } from '../../affaires/affaire.service';
import type { PaysRefDto } from '../../affaires/affaire.model';
import { ClientService } from '../../clients/client.service';
import { FactListService } from '../../../core/fact-list.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { injectFlagEntity } from '../../../core/flag-entity';
import { ToastService } from '../../../core/toast.service';
import { UserStore } from '../../../core/user.store';
import { tableTools } from '../../../shared/table-tools';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';

/**
 * Appelle `factOnDestroy(clé)` quand l'élément disparaît — ici la saisie de l'identifiant, détruite
 * avec la modale quel que soit le chemin de fermeture (Annuler, enregistrement, ✕). La clé est celle
 * que l'élément avait à sa création : une modale qui se ferme ne touche pas à la suivante.
 */
@Directive({ selector: '[factOnDestroy]' })
export class OnDestroyHookDirective implements OnInit {
  readonly factOnDestroy = input.required<(key: number) => void>();
  readonly factOnDestroyKey = input(0);
  private key = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.factOnDestroy()(this.key));
  }

  ngOnInit(): void { this.key = this.factOnDestroyKey(); }
}

/** Libellés des limites dans les messages d'erreur du formulaire. */
const LIMITS = { labelMax: LABEL_MAX, bankNameMax: BANK_NAME_MAX, min: IDENTIFIER_MIN, max: IDENTIFIER_MAX, toleranceMax: TOLERANCE_MAX };

/**
 * Administration › Comptes bancaires (F.06 phase 3, WP3.5 — REC-09) : les comptes d'UNE entité ARX,
 * avec leur stratégie de rapprochement.
 *
 * - **Lecture** : FACT_VIEW_PAYMENT ou FACT_MANAGE_BANK_ACCOUNTS (onglet en lecture seule sans la
 *   seconde) ; **écriture** : FACT_MANAGE_BANK_ACCOUNTS — création, modification, désactivation,
 *   réactivation ; jamais de suppression. Le serveur revérifie tout (périmètre pays, doublons).
 * - **Identifiant** (IBAN / RIB / autre) : seule la forme masquée de l'API s'affiche (« •••• 1234 ») ;
 *   la saisie en clair n'existe que dans le formulaire (`type="text"`, `autocomplete="off"`), n'est
 *   gardée ni en mémoire de page ni en stockage du navigateur, n'est jamais journalisée, et se vide
 *   à l'enregistrement comme à la fermeture. En modification, vide = identifiant actuel conservé.
 * - **Clé de chiffrement** (`GET …/encryption`) : absente → bandeau, champ identifiant grisé avec
 *   l'explication ; le reste du compte reste modifiable. Un refus RG_BANK_ACCOUNT_KEY_MISSING bascule
 *   aussi dans cet état.
 * - Les refus du serveur (`ProblemDetail.detail` : doublons, devise figée, IBAN invalide…) s'affichent.
 */
@Component({
  selector: 'app-bank-accounts-admin',
  imports: [
    TranslatePipe, ButtonComponent, DataTableComponent, DafCellDirective, FieldMessageComponent, FormFieldComponent,
    SelectComponent, RowActionsMenuComponent, BankStrategyBadgeComponent, OnDestroyHookDirective,
    BankMatchSettingsCardComponent,
  ],
  host: { class: 'block' },
  templateUrl: './bank-accounts-admin.component.html',
})
export class BankAccountsAdminComponent implements OnInit {
  private readonly svc        = inject(BankAccountService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly clientSvc  = inject(ClientService);
  private readonly factList   = inject(FactListService);
  private readonly header     = inject(HeaderPaysService);
  private readonly userStore  = inject(UserStore);
  private readonly translate  = inject(TranslateService);
  private readonly modals     = inject(ModalService);
  private readonly toast      = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly limits = LIMITS;

  /** Lecture / écriture, mêmes règles que `BankAccountController`. */
  readonly access = computed(() => {
    this.userStore.permissions();
    return bankAccountsAccess(code => this.userStore.hasPermission(code));
  });

  // ── Entité ────────────────────────────────────────────────────────────────
  private readonly arx        = signal<PaysRefDto[]>([]);
  private readonly ownPaysId  = signal(0);
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  readonly paysId    = signal<number | null>(null);
  readonly firstLoad = signal(true);

  readonly entities = computed(() => scopedEntities(this.arx(), this.header.headerPaysIds()));
  readonly entityOptions = computed<SelectOption[]>(() => {
    const en = this.translate.currentLang() === 'en';
    return this.entities().map(p => ({ value: String(p.id), label: `${(en && p.englishLabel) || p.frenchLabel} (${p.isoCode})` }));
  });
  readonly entityName = computed(() => this.entityOptions().find(o => o.value === String(this.paysId()))?.label ?? '');
  private readonly entityCurrency = computed(() => this.arx().find(e => e.id === this.paysId())?.devise ?? null);

  // ── Comptes ───────────────────────────────────────────────────────────────
  readonly accounts   = signal<BankAccountDto[]>([]);
  readonly loading    = signal(false);
  readonly error      = signal<string | null>(null);
  readonly encryption = signal<EncryptionState>('unknown');
  /**
   * Tolérance de rapprochement de l'entité (carte « Tolérance de rapprochement », P3-F1b) : la colonne
   * « Tolérance » d'un compte sans tolérance propre affiche cette valeur ; `null` = inconnue (pas de droit, échec).
   */
  readonly entityTolerance = signal<number | null>(null);
  /** Compte dont la désactivation / réactivation est en cours (double clic ignoré). */
  readonly acting     = signal<number | null>(null);
  private readonly listCurrencies = signal<string[]>([]);
  private loadSeq = 0;
  private loadedPaysId: number | null = null;

  ngOnInit(): void {
    this.svc.encryption().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next:  e  => this.encryption.set(encryptionStateOf(e)),
      error: () => this.encryption.set('unknown'),
    });
    forkJoin({ arx: this.affaireSvc.getArxEntities(), me: this.clientSvc.getMyPays() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ arx, me }) => {
        this.arx.set(arx ?? []);
        this.ownPaysId.set(me ?? 0);
        this.firstLoad.set(false);
        const pick = pickEntity(this.entities().map(e => e.id), this.flagEntity() || me);
        if (pick == null) {
          this.error.set(this.translate.instant('ADMIN.BANK_ACCOUNTS.NO_ENTITY'));
          return;
        }
        this.select(pick);
      });
  }

  select(paysId: number): void {
    this.paysId.set(paysId);
    this.loadAccounts();
    this.loadCurrencies(paysId);
  }

  onEntityChange(values: string[]): void {
    const id = Number(values[values.length - 1]);
    if (Number.isInteger(id) && id > 0 && id !== this.paysId()) this.select(id);
  }

  /** Les comptes de l'entité choisie (actifs d'abord) ; une réponse d'une autre entité est ignorée. */
  loadAccounts(): void {
    const paysId = this.paysId();
    const seq = ++this.loadSeq;
    this.error.set(null);
    if (paysId !== this.loadedPaysId) this.accounts.set([]);
    if (paysId == null) return;
    this.loading.set(true);
    this.svc.list(paysId).subscribe({
      next: list => {
        if (seq !== this.loadSeq) return;
        this.accounts.set(list ?? []);
        this.loadedPaysId = paysId;
        this.loading.set(false);
      },
      error: e => {
        if (seq !== this.loadSeq) return;
        this.loading.set(false);
        this.error.set(serverMessage(e, this.translate.instant('ADMIN.BANK_ACCOUNTS.ERRORS.LOAD')));
      },
    });
  }

  /** Liste CURRENCY de l'entité (silencieuse sur échec : la devise de l'entité et l'EUR restent proposés). */
  private loadCurrencies(paysId: number): void {
    this.listCurrencies.set([]);
    this.factList.getListValues('CURRENCY', paysId).subscribe(values => {
      if (paysId !== this.paysId()) return;
      this.listCurrencies.set((values ?? []).filter(v => v.isActive !== false).map(v => v.code));
    });
  }

  // ── Tableau ───────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const cols: TableColumn[] = [
      { key: 'account',    label: t('ADMIN.BANK_ACCOUNTS.COL_ACCOUNT'),    type: 'custom', sortable: true,
        sortAccessor: row => row['_label'] as string },
      { key: 'currency',   label: t('ADMIN.BANK_ACCOUNTS.COL_CURRENCY'),   type: 'text',   sortable: true, width: '110px' },
      { key: 'identifier', label: t('ADMIN.BANK_ACCOUNTS.COL_IDENTIFIER'), type: 'custom' },
      { key: 'strategy',   label: t('ADMIN.BANK_ACCOUNTS.COL_STRATEGY'),   type: 'custom', sortable: true,
        sortAccessor: row => row['_strategy'] as string },
      { key: 'tolerance',  label: t('ADMIN.BANK_ACCOUNTS.COL_TOLERANCE'),  type: 'text',   width: '180px' },
      { key: 'state',      label: t('ADMIN.BANK_ACCOUNTS.COL_STATE'),      type: 'badge',  sortable: true, width: '120px' },
    ];
    if (this.access().canManage) cols.push(rowMenuColumn());
    return cols;
  });

  readonly rows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return this.accounts().map(a => ({
      id:        a.id,
      currency:  a.currency,
      tolerance: accountToleranceLabel(a.matchTolerancePct, this.entityTolerance(), v => formatPercent(v, lang),
                                       (k, p) => this.translate.instant(k, p)),
      state: {
        label:   t(a.active ? 'ADMIN.BANK_ACCOUNTS.ACTIVE' : 'ADMIN.BANK_ACCOUNTS.INACTIVE'),
        options: { variant: a.active ? 'success' : 'neutral', dot: true, size: 'sm' },
      } satisfies BadgeCell,
      _label:          a.label,
      _bankName:       a.bankName,
      // Seule forme affichée de l'identifiant : le masque de l'API (voir `displayMask`).
      _mask:           displayMask(a.identifierMasked),
      _identifierType: a.identifierType,
      _strategy:       a.strategy,
      _source:         a,
    }));
  });

  readonly config = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading() && !this.accounts().length,
      skeletonRows: 3,
      emptyMessage: this.translate.instant(this.access().canManage ? 'ADMIN.BANK_ACCOUNTS.EMPTY_MANAGE' : 'ADMIN.BANK_ACCOUNTS.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  /** Actions d'un compte (menu ⋮) — FACT_MANAGE_BANK_ACCOUNTS ; pas de suppression. */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as BankAccountDto;
    return [
      { id: 'edit', icon: 'edit', tooltip: t('ADMIN.BANK_ACCOUNTS.ACTION_EDIT'),
        hidden: () => !this.access().canManage,
        onClick: (row: TableRow) => this.openEdit(src(row)) },
      { id: 'deactivate', icon: 'block', variant: 'danger', tooltip: t('ADMIN.BANK_ACCOUNTS.ACTION_DEACTIVATE'),
        hidden: (row: TableRow) => !this.access().canManage || !src(row).active,
        disabled: (row: TableRow) => this.acting() === src(row).id,
        onClick: (row: TableRow) => this.confirmDeactivate(src(row)) },
      { id: 'reactivate', icon: 'restart_alt', tooltip: t('ADMIN.BANK_ACCOUNTS.ACTION_REACTIVATE'),
        hidden: (row: TableRow) => !this.access().canManage || src(row).active,
        disabled: (row: TableRow) => this.acting() === src(row).id,
        onClick: (row: TableRow) => this.reactivate(src(row)) },
    ];
  });

  // ── Formulaire (pop-up) ───────────────────────────────────────────────────

  private readonly formTpl = viewChild.required<TemplateRef<unknown>>('formTpl');
  private formRef: ModalRef | null = null;

  readonly editing   = signal<BankAccountDto | null>(null);
  readonly form      = signal<BankAccountForm>(emptyBankAccountForm(null));
  /**
   * La saisie EN CLAIR de l'identifiant — le temps du formulaire seulement : vidée à l'ouverture, après
   * l'enregistrement, à la fermeture (tout chemin, voir `onFormDestroyed`) et quand la clé manque.
   * Jamais dans la mémoire de page, le stockage du navigateur ni un journal.
   */
  readonly identifier = signal('');
  readonly saving     = signal(false);
  readonly formError  = signal<string | null>(null);
  readonly formField  = signal<BankAccountField | null>(null);
  /** Génération du formulaire ouvert : une modale qui se ferme ne vide pas la suivante. */
  readonly formGen    = signal(0);

  /** Ids stables du champ identifiant (libellé, aide). */
  readonly identifierInputId = `bank-identifier-${Math.random().toString(36).slice(2, 10)}`;
  readonly identifierHintId  = `${this.identifierInputId}-hint`;

  readonly identifierDisabled = computed(() => this.encryption() === 'missing');
  /** Masque de l'identifiant enregistré du compte modifié (vide = identifiant conservé). */
  readonly keepMask = computed(() => displayMask(this.editing()?.identifierMasked));

  readonly identifierPlaceholder = computed(() => {
    this.translate.currentLang();
    if (this.identifierDisabled()) return this.translate.instant('ADMIN.BANK_ACCOUNTS.FIELD_IDENTIFIER_UNAVAILABLE');
    const mask = this.keepMask();
    return mask
      ? this.translate.instant('ADMIN.BANK_ACCOUNTS.FIELD_IDENTIFIER_KEEP', { mask })
      : this.translate.instant('ADMIN.BANK_ACCOUNTS.FIELD_IDENTIFIER_PLACEHOLDER');
  });

  /** Classes du champ identifiant — celles de `daf-form-field` (la lib n'expose pas `autocomplete`). */
  readonly identifierInputClass = computed(() => {
    const base = 'w-full rounded-md px-3 py-2.5 h-11 font-mono text-body-md text-on-surface border-none outline-none '
      + 'transition-all duration-200 placeholder:text-on-surface-variant/40 placeholder:font-sans';
    const state = this.formField() === 'identifier'
      ? 'bg-error-container/10 ring-2 ring-danger/30'
      : 'bg-surface-container-low hover:bg-surface-container focus:ring-2 focus:ring-tertiary';
    return `${base} ${state}${this.identifierDisabled() ? ' opacity-50 cursor-not-allowed' : ''}`;
  });

  readonly currencyOptions = computed<SelectOption[]>(() =>
    currencyChoices(this.listCurrencies(), this.entityCurrency(), this.editing()?.currency ?? null)
      .map(c => ({ value: c, label: c })));

  readonly strategyOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return BANK_STRATEGIES.map(s => ({ value: s, label: this.translate.instant(`PAYMENTS.BANK_ACCOUNTS.STRATEGY.${s}`) }));
  });

  readonly identifierTypeOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return IDENTIFIER_TYPES.map(c => ({ value: c, label: this.translate.instant(`PAYMENTS.BANK_ACCOUNTS.IDENTIFIER_TYPE.${c}`) }));
  });

  /** Stratégie choisie dans le formulaire (pastille + aide), `null` tant qu'aucune. */
  readonly formStrategy = computed(() => normalizeStrategy(this.form().strategy));

  /** Erreur d'un champ : état d'erreur sans texte (le message s'affiche en tête du formulaire). */
  fieldError(field: BankAccountField): string | undefined {
    return this.formField() === field ? ' ' : undefined;
  }

  openCreate(): void {
    if (!this.access().canManage || this.paysId() == null) return;
    this.editing.set(null);
    this.form.set(emptyBankAccountForm(this.entityCurrency()));
    this.openFormModal();
  }

  openEdit(a: BankAccountDto): void {
    if (!this.access().canManage) return;
    this.editing.set(a);
    this.form.set(bankAccountFormOf(a));
    this.openFormModal();
  }

  private openFormModal(): void {
    this.identifier.set('');
    this.formError.set(null);
    this.formField.set(null);
    this.saving.set(false);
    this.formGen.update(g => g + 1);
    const t = (k: string) => this.translate.instant(k);
    this.formRef = this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title:    t(this.editing() ? 'ADMIN.BANK_ACCOUNTS.EDIT_TITLE' : 'ADMIN.BANK_ACCOUNTS.NEW_TITLE'),
      subtitle: this.entityName(),
      icon:     'account_balance',
      body:     this.formTpl(),
      size:     'lg',
      closeOnBackdrop: false,
      buttons: [
        { label: t('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: () => this.closeForm() },
        // Le `disabled` des boutons est figé à l'ouverture : la validation se signale dans `save`.
        { label: t('ADMIN.COMMON.SAVE'),   variant: 'primary', icon: 'save', action: () => this.save() },
      ],
    });
  }

  closeForm(): void {
    this.identifier.set('');
    this.formRef?.close();
    this.formRef = null;
  }

  /** La saisie de l'identifiant vient d'être détruite (modale fermée par n'importe quel chemin). */
  readonly onFormDestroyed = (gen: number): void => {
    if (gen === this.formGen()) this.identifier.set('');
  };

  setField(field: keyof BankAccountForm, value: unknown): void {
    this.form.update(f => ({ ...f, [field]: value ?? '' }));
    this.touchForm(field);
  }

  setIdentifier(value: unknown): void {
    this.identifier.set(typeof value === 'string' ? value : '');
    this.touchForm('identifier');
  }

  private touchForm(field: BankAccountField): void {
    this.formError.set(null);
    if (this.formField() === field) this.formField.set(null);
  }

  save(): void {
    if (this.saving()) return;
    const editing = this.editing();
    const paysId = this.paysId();
    const check = checkBankAccountForm(this.form(), this.identifier(), { editing, encryption: this.encryption() });
    if (check.errorKey || !check.request) {
      this.formField.set(check.field);
      this.formError.set(this.translate.instant(check.errorKey ?? 'ADMIN.BANK_ACCOUNTS.ERRORS.SAVE', LIMITS));
      return;
    }
    if (!editing && paysId == null) return;
    const label = check.request.label;
    this.saving.set(true);
    this.formError.set(null);
    this.formField.set(null);
    const call = editing ? this.svc.update(editing.id, check.request) : this.svc.create(paysId as number, check.request);
    call.subscribe({
      next: saved => {
        this.saving.set(false);
        this.identifier.set('');
        this.closeForm();
        this.toast.success(this.translate.instant(
          editing ? 'ADMIN.BANK_ACCOUNTS.SAVED_UPDATED' : 'ADMIN.BANK_ACCOUNTS.SAVED_CREATED', { label: saved?.label ?? label }));
        this.loadAccounts();
      },
      error: e => {
        this.saving.set(false);
        const state = encryptionAfterError(this.encryption(), e);
        this.encryption.set(state);
        // Clé absente : la saisie ne partira pas — elle disparaît, le champ se grise.
        if (state === 'missing') this.identifier.set('');
        this.formError.set(serverMessage(e, this.translate.instant('ADMIN.BANK_ACCOUNTS.ERRORS.SAVE')));
      },
    });
  }

  // ── Désactivation / réactivation (jamais de suppression) ──────────────────

  confirmDeactivate(a: BankAccountDto): void {
    if (!this.access().canManage) return;
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    this.modals.open({
      title: t('ADMIN.BANK_ACCOUNTS.DEACTIVATE_TITLE'),
      icon:  'block',
      body:  t('ADMIN.BANK_ACCOUNTS.DEACTIVATE_TEXT', { label: a.label }),
      size:  'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: t('ADMIN.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('ADMIN.BANK_ACCOUNTS.ACTION_DEACTIVATE'), variant: 'primary', icon: 'block',
          action: r => { r.close(); this.runAction(a, 'deactivate'); } },
      ],
    });
  }

  reactivate(a: BankAccountDto): void {
    if (!this.access().canManage) return;
    this.runAction(a, 'reactivate');
  }

  private runAction(a: BankAccountDto, action: 'deactivate' | 'reactivate'): void {
    if (this.acting() != null) return;
    this.acting.set(a.id);
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const call = action === 'deactivate' ? this.svc.deactivate(a.id) : this.svc.reactivate(a.id);
    call.subscribe({
      next: () => {
        this.acting.set(null);
        this.toast.success(t(action === 'deactivate' ? 'ADMIN.BANK_ACCOUNTS.DEACTIVATED' : 'ADMIN.BANK_ACCOUNTS.REACTIVATED', { label: a.label }));
        this.loadAccounts();
      },
      error: e => {
        this.acting.set(null);
        this.toast.error(serverMessage(e, t('ADMIN.BANK_ACCOUNTS.ERRORS.ACTION')));
      },
    });
  }
}
