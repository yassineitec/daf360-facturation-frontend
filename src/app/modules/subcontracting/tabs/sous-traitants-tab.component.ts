import { Component, TemplateRef, ViewChild, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { rememberPageState } from '../../../core/page-state';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, FieldMessageComponent, FilterField, FilterResult, FormFieldComponent, MetricCardComponent,
  MetricCardOptions, ModalRef, ModalService, SearchToolbarComponent, SearchToolbarFilterConfig,
  SelectComponent, SelectOption, ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { switchMap } from 'rxjs';
import { AffaireService } from '../../affaires/affaire.service';
import { PaysRefDto } from '../../affaires/affaire.model';
import { ContactEditorComponent } from '../../clients/contacts/contact-editor.component';
import { ContactDraft } from '../../clients/contacts/client-contact.model';
import { StContactService, toRequest } from '../st-contact.service';
import { StWorkflowService } from '../st-workflow.service';
import { StContactDto } from '../subcontracting.model';
import { splitPersonName } from '../../../shared/person-name';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Contact serveur -> ligne de l'éditeur (même forme que les contacts client). */
function toDraft(c: StContactDto): ContactDraft {
  return {
    id:        c.id,
    ...splitPersonName(c.fullName),
    fullName:  c.fullName ?? '',
    fonction:  c.fonction ?? '',
    email:     c.email    ?? '',
    phone:     c.phone    ?? '',
    isPrimary: c.isPrimary,
  };
}
import { PermissionDirective } from '../../../shared/permission.directive';
import { UserStore } from '../../../core/user.store';
import { SubcontractingService } from '../subcontracting.service';
import { CreateSousTraitantRequest, SousTraitantDto } from '../subcontracting.model';
import { StCardsSectionComponent } from './st-cards-section.component';
import { StTableSectionComponent } from './st-table-section.component';
import { ExportService } from '../../../core/export.service';

type ViewMode = 'grid' | 'list';
type StatusFilter = '' | 'active' | 'inactive';

/** Jour local 'YYYY-MM-DD' — jamais `toISOString()`, qui décale d'un jour en UTC. */
function toIsoDay(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
@Component({
  selector: 'app-sous-traitants-tab',
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, PermissionDirective, ButtonComponent, MetricCardComponent,
    SearchToolbarComponent, FormFieldComponent, StCardsSectionComponent, StTableSectionComponent,
    SelectComponent, FieldMessageComponent, ContactEditorComponent,
  ],
  host: { class: 'block' },
  templateUrl: './sous-traitants-tab.component.html',
})
export class SousTraitantsTabComponent {
  /** Vue tableau uniquement (undefined en vue cartes) — son `daf-data-table` va au `[table]` de la toolbar. */
  readonly tableSection = viewChild(StTableSectionComponent);

  /** L'entité d'un NOUVEAU sous-traitant (une seule) — voir SubcontractingComponent. */
  paysId = input<number | null>(null);
  /** Les entités listées : drapeaux cochés (`178,63`) ; null = tout le périmètre du rôle. */
  listPays = input<string | null>(null);

  private readonly svc       = inject(SubcontractingService);
  private readonly translate = inject(TranslateService);
  private readonly modal     = inject(ModalService);
  private readonly userStore = inject(UserStore);
  private readonly exportSvc = inject(ExportService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly contactSvc = inject(StContactService);

  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  /** Export Excel des sous-traitants affichés (recherche + filtres), dans l'ordre de l'écran. */
  exportExcel(): void {
    if (!this.visibleList().length) return;
    const d = new Date();
    this.exportSvc.download(
      this.exportSvc.sousTraitants(this.listPays(), this.visibleList().map(st => st.id)),
      `${this.translate.instant('SUBCONTRACTING.TABS.SUBCONTRACTORS')}_${toIsoDay(d)}.xlsx`, this.exporting);
  }

  @ViewChild('formTpl')   private formTpl!:   TemplateRef<unknown>;
  @ViewChild('deleteTpl') private deleteTpl!: TemplateRef<unknown>;
  private formRef:   ModalRef | null = null;
  private deleteRef: ModalRef | null = null;

  list    = signal<SousTraitantDto[]>([]);
  loading = signal(false);
  error   = signal<string | null>(null);

  searchText   = signal('');
  /** Actif / inactif — '' = tous. */
  filterStatus = signal<StatusFilter>('');
  /** Pays saisi sur la fiche (`country`, texte libre) — '' = tous. */
  filterCountry = signal('');
  /** Date de création : 1 date = un seul jour, 2 dates = plage incluse. */
  filterCreated = signal<Date[] | null>(null);
  /** Ne garder que les fiches sans n° fiscal — à compléter avant tout ordre ou paiement. */
  filterNoTaxId = signal(false);
  viewMode     = signal<ViewMode>('grid');

  /** Recherche, filtres et vue gardés en changeant de page Finance. */
  private readonly memory = rememberPageState('subcontracting.sous-traitants', {
    searchText: this.searchText, filterStatus: this.filterStatus, filterCountry: this.filterCountry,
    filterCreated: this.filterCreated, filterNoTaxId: this.filterNoTaxId, viewMode: this.viewMode,
  });

  readonly canManage = computed(() => this.userStore.hasPermission('FACT_MANAGE_ST'));

  readonly asStr = (v: string | number | null): string => (v == null ? '' : String(v));

  /**
   * Search and the status filter are client-side projections: the endpoint returns the
   * whole list for an entity in one call, so there is nothing to re-fetch and no
   * pagination — the same shape `/rh/candidates` uses for its board.
   */
  readonly visibleList = computed<SousTraitantDto[]>(() => {
    const q = this.searchText().trim().toLowerCase();
    const status  = this.filterStatus();
    const country = this.filterCountry();
    const created = this.filterCreated();
    const from    = created?.length ? toIsoDay(created[0]) : null;
    const to      = created?.length ? toIsoDay(created[1] ?? created[0]) : null;
    const noTaxId = this.filterNoTaxId();
    return this.list().filter(st => {
      if (status === 'active'   && !st.isActive) return false;
      if (status === 'inactive' &&  st.isActive) return false;
      if (country && (st.country ?? '').trim() !== country) return false;
      if (from && to) {
        // `createdAt` est un LocalDateTime sans fuseau : ses 10 premiers caractères
        // sont le jour tel que saisi, comparable en chaîne ISO.
        const day = (st.createdAt ?? '').slice(0, 10);
        if (!day || day < from || day > to) return false;
      }
      if (noTaxId && (st.taxId ?? '').trim()) return false;
      if (!q) return true;
      return [st.name, st.contactName, st.city, st.contactEmail, st.contactPhone, st.taxId, st.country]
        .some(v => (v ?? '').toLowerCase().includes(q));
    });
  });

  readonly statsTotal     = computed(() => this.list().length);
  readonly statsActive    = computed(() => this.list().filter(st => st.isActive).length);
  readonly statsInactive  = computed(() => this.list().filter(st => !st.isActive).length);
  readonly statsCountries = computed(() =>
    new Set(this.list().map(st => st.country).filter(Boolean)).size);

  /** Complete literal Tailwind classes on lib tokens (UI-PLAYBOOK §3/§4). */
  readonly kpiTotal     : MetricCardOptions = { icon: 'groups',       iconColor: 'text-primary',   iconBg: 'bg-primary/10'   };
  readonly kpiActive    : MetricCardOptions = { icon: 'task_alt',     iconColor: 'text-secondary', iconBg: 'bg-secondary/10' };
  readonly kpiInactive  : MetricCardOptions = { icon: 'block',        iconColor: 'text-outline',   iconBg: 'bg-surface-container' };
  readonly kpiCountries : MetricCardOptions = { icon: 'public',       iconColor: 'text-teal',      iconBg: 'bg-teal/10'      };

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'grid', icon: 'grid_view',  tooltip: this.translate.instant('SUBCONTRACTING.ST.VIEW_GRID') },
      { id: 'list', icon: 'table_rows', tooltip: this.translate.instant('SUBCONTRACTING.ST.VIEW_LIST') },
    ];
  });

  /** Pays présents dans la liste chargée (texte libre, dédoublonné), triés par libellé. */
  private readonly countryOptions = computed(() =>
    [...new Set(this.list().map(st => (st.country ?? '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b))
      .map(c => ({ value: c, label: c })));

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      {
        name: 'status',
        label: t('SUBCONTRACTING.ST.TABLE.STATUS'),
        type: 'select',
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'),
        options: [
          { value: 'active',   label: t('SUBCONTRACTING.ST.ACTIVE')   },
          { value: 'inactive', label: t('SUBCONTRACTING.ST.INACTIVE') },
        ],
      },
      {
        name: 'country',
        label: t('SUBCONTRACTING.ST.TABLE.COUNTRY'),
        type: 'select',
        placeholder: t('SUBCONTRACTING.ST.FILTER_ALL'),
        searchable: true,
        options: this.countryOptions(),
      },
      {
        name: 'created',
        label: t('SUBCONTRACTING.ST.FILTER_CREATED'),
        type: 'daterange',
      },
      {
        name: 'noTaxId',
        label: t('SUBCONTRACTING.ST.FILTER_NO_TAX_ID'),
        type: 'checkbox',
      },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:        t('SUBCONTRACTING.ST.FILTER_TITLE'),
      applyLabel:   t('SUBCONTRACTING.ST.MODAL.SAVE'),
      cancelLabel:  t('SUBCONTRACTING.ST.MODAL.CANCEL'),
      resetLabel:   t('SUBCONTRACTING.ST.FILTER_RESET'),
      triggerLabel: t('SUBCONTRACTING.ST.FILTER_TITLE'),
      // Seeded once, in the panel's internal shape — a select is a string[] (§10b).
      initialValues: {
        status:  this.filterStatus()  ? [this.filterStatus()]  : [],
        country: this.filterCountry() ? [this.filterCountry()] : [],
        created: this.filterCreated(),
        noTaxId: this.filterNoTaxId(),
      },
    };
  });

  // ── Form state ──────────────────────────────────────────────────────────────
  editTarget = signal<SousTraitantDto | null>(null);
  form       = { name: '', contactEmail: '', contactPhone: '', taxId: '', address: '', city: '', postalCode: '' };
  saving     = signal(false);
  formError  = signal<string | null>(null);
  /** Erreurs de saisie affichées après une première tentative d'enregistrement. */
  formTouched = signal(false);

  // ── Pays (pays_ref, V151) ─────────────────────────────────────────────────
  /** Identifiant `pays_ref.id`, en chaîne pour le daf-select ; '' = aucun pays. */
  readonly countryId = signal('');
  private readonly paysList = signal<PaysRefDto[]>([]);
  /** Libellé ET code ISO : la recherche trouve « TN » comme « Tunisie ». */
  readonly formCountryOptions = computed<SelectOption[]>(() =>
    this.paysList().map(p => ({ value: String(p.id), label: `${p.frenchLabel} (${p.isoCode})` })));
  readonly countrySelectConfig = computed(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('SUBCONTRACTING.ST.MODAL.COUNTRY'),
      placeholder: this.translate.instant('SUBCONTRACTING.ST.MODAL.COUNTRY_PLACEHOLDER'),
      searchable: true,
      fullWidth: true,
    };
  });

  // ── Contacts (V151) ───────────────────────────────────────────────────────
  readonly contacts = signal<ContactDraft[]>([]);
  readonly contactsLoading = signal(false);
  /** Photo au chargement : la comparaison avec `contacts()` dit qui a été retiré. */
  private initialContacts: ContactDraft[] = [];

  readonly contactsError = computed(() => {
    if (!this.formTouched()) return '';
    this.translate.currentLang();
    const rows = this.contacts();
    if (rows.some(r => !r.firstName.trim() || !r.lastName.trim())) {
      return this.translate.instant('SUBCONTRACTING.ST.CONTACTS.NAMES_REQUIRED');
    }
    if (rows.some(r => r.email.trim() && !EMAIL_RE.test(r.email.trim()))) {
      return this.translate.instant('CLIENTS.FORM.EMAIL_INVALID');
    }
    const emails = rows.map(r => r.email.trim().toLowerCase()).filter(Boolean);
    if (new Set(emails).size !== emails.length) {
      return this.translate.instant('SUBCONTRACTING.ST.CONTACTS.EMAIL_DUPLICATE');
    }
    return '';
  });

  deleteTarget = signal<SousTraitantDto | null>(null);
  deleting     = signal(false);

  constructor() {
    this.affaireSvc.getPays().subscribe(list => this.paysList.set(list));
    // Les drapeaux changent : la liste suit (null = tout le périmètre du rôle).
    effect(() => {
      const pays = this.listPays();
      untracked(() => this.load(pays));
    });
  }

  load(pays: string | null = this.listPays()): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc.listSousTraitants(pays).subscribe({
      next: l => { this.list.set(l); this.loading.set(false); },
      error: () => {
        this.error.set(this.translate.instant('SUBCONTRACTING.ST.ERROR_LOAD'));
        this.loading.set(false);
      },
    });
  }

  applyFilters(result: FilterResult): void {
    this.filterStatus.set(((result['status'] as string | null) ?? '') as StatusFilter);
    this.filterCountry.set((result['country'] as string | null) ?? '');
    const created = result['created'];
    this.filterCreated.set(Array.isArray(created) && created.length ? created as Date[] : null);
    this.filterNoTaxId.set(result['noTaxId'] === true);
  }

  // ── Create / edit ───────────────────────────────────────────────────────────
  openCreate(): void {
    this.editTarget.set(null);
    this.form = { name: '', contactEmail: '', contactPhone: '', taxId: '', address: '', city: '', postalCode: '' };
    this.countryId.set('');
    this.contacts.set([]);
    this.initialContacts = [];
    this.contactsLoading.set(false);
    this.formTouched.set(false);
    this.formError.set(null);
    this.openFormModal();
  }

  openEdit(st: SousTraitantDto): void {
    this.editTarget.set(st);
    this.form = {
      name:         st.name,
      contactEmail: st.contactEmail ?? '',
      contactPhone: st.contactPhone ?? '',
      taxId:        st.taxId        ?? '',
      address:      st.address      ?? '',
      city:         st.city         ?? '',
      postalCode:   st.postalCode   ?? '',
    };
    this.countryId.set(st.countryId != null ? String(st.countryId) : '');
    this.contacts.set([]);
    this.initialContacts = [];
    this.contactsLoading.set(true);
    this.contactSvc.list(st.id).subscribe({
      next: list => {
        // Ignore une réponse arrivée après l'ouverture d'une autre fiche.
        if (this.editTarget()?.id !== st.id) return;
        const drafts = list.map(toDraft);
        this.initialContacts = drafts;
        this.contacts.set(drafts);
        this.contactsLoading.set(false);
      },
      error: () => {
        this.contactsLoading.set(false);
        this.formError.set(this.translate.instant('SUBCONTRACTING.ST.CONTACTS.LOAD_ERROR'));
      },
    });
    this.formTouched.set(false);
    this.formError.set(null);
    this.openFormModal();
  }

  private openFormModal(): void {
    const t = (key: string) => this.translate.instant(key);
    this.formRef = this.modal.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: t(this.editTarget() ? 'SUBCONTRACTING.ST.MODAL.EDIT_TITLE' : 'SUBCONTRACTING.ST.MODAL.NEW_TITLE'),
      body:  this.formTpl,
      size:  'lg',
      closeOnBackdrop: false,
      buttons: [
        { label: t('SUBCONTRACTING.ST.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('SUBCONTRACTING.ST.MODAL.SAVE'),   variant: 'primary',   action: () => this.save() },
      ],
    });
  }

  save(): void {
    // Une modification garde l'entité du sous-traitant ; une création prend celle de la page.
    const paysId = this.editTarget()?.paysId ?? this.paysId();
    if (paysId == null) return;
    if (!this.form.name.trim()) {
      // The modal's button `disabled` is fixed at open time, so required-field
      // validation has to surface here rather than by greying the button out.
      this.formError.set(this.translate.instant('SUBCONTRACTING.ST.MODAL.NAME_REQUIRED'));
      return;
    }
    this.formTouched.set(true);
    // En modification, tant que la liste n'est pas chargée, l'enregistrer désactiverait
    // tous les contacts existants (absents de la liste vide).
    if (this.contactsError() || this.contactsLoading()) return;
    this.saving.set(true);
    this.formError.set(null);
    const req: CreateSousTraitantRequest = {
      paysId,
      name:         this.form.name.trim(),
      contactEmail: this.form.contactEmail || null,
      contactPhone: this.form.contactPhone || null,
      taxId:        this.form.taxId        || null,
      countryId:    this.countryId() ? Number(this.countryId()) : null,
      address:      this.form.address      || null,
      city:         this.form.city         || null,
      postalCode:   this.form.postalCode   || null,
    };
    const edit = this.editTarget();
    // Création : les contacts partent avec la fiche, en une transaction. Modification :
    // la fiche d'abord, puis le diff des contacts (ajouts, modifications, retraits).
    const call$ = edit
      ? this.svc.updateSousTraitant(edit.id, req).pipe(
          switchMap(() => this.contactSvc.sync(edit.id, this.contacts(), this.initialContacts)))
      : this.svc.createSousTraitant({
          ...req,
          contacts: this.contacts().filter(c => c.fullName.trim()).map(c => toRequest(c, c.isPrimary)),
        });
    call$.subscribe({
      next: () => {
        this.saving.set(false);
        this.formRef?.close();
        this.load();
      },
      error: err => {
        this.saving.set(false);
        // Règle métier (422 `rule`) traduite, sinon le détail serveur, sinon le message générique.
        const { key, detail } = StWorkflowService.errorKey(err);
        const translated = key ? this.translate.instant(key) : null;
        this.formError.set(translated && translated !== key ? translated
          : detail || err?.error?.message || this.translate.instant('SUBCONTRACTING.ST.ERROR_SAVE'));
        // Modification : une partie des contacts a pu être enregistrée avant l'échec. On
        // repart de l'état serveur, sinon un nouvel essai recréerait les contacts déjà créés.
        if (edit) this.reloadContacts(edit.id);
      },
    });
  }

  private reloadContacts(stId: number): void {
    this.contactSvc.list(stId).subscribe(list => {
      if (this.editTarget()?.id !== stId) return;
      const drafts = list.map(toDraft);
      this.initialContacts = drafts;
      this.contacts.set(drafts);
    });
  }

  // ── Deactivate ──────────────────────────────────────────────────────────────
  confirmDelete(st: SousTraitantDto): void {
    this.deleteTarget.set(st);
    const t = (key: string) => this.translate.instant(key);
    this.deleteRef = this.modal.open({
      title: t('SUBCONTRACTING.ST.DELETE.TITLE'),
      body:  this.deleteTpl,
      size:  'sm',
      buttons: [
        { label: t('SUBCONTRACTING.ST.DELETE.CANCEL'),  variant: 'secondary', action: r => { r.close(); this.deleteTarget.set(null); } },
        { label: t('SUBCONTRACTING.ST.DELETE.CONFIRM'), variant: 'primary',   action: () => this.doDelete() },
      ],
    });
  }

  doDelete(): void {
    const target = this.deleteTarget();
    if (!target) return;
    this.deleting.set(true);
    this.svc.deleteSousTraitant(target.id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.deleteRef?.close();
        this.deleteTarget.set(null);
        this.load();
      },
      error: err => {
        this.deleting.set(false);
        this.deleteRef?.close();
        this.error.set(err?.error?.message ?? this.translate.instant('SUBCONTRACTING.ST.ERROR_DELETE'));
        this.deleteTarget.set(null);
      },
    });
  }
}
