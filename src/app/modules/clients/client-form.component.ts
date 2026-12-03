import {
  Component, OnInit, OnChanges, SimpleChanges, Input, Output, EventEmitter, inject, signal, computed,
} from '@angular/core';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import { Observable, of, switchMap } from 'rxjs';
import { ClientService }        from './client.service';
import { ClientDetailDto, ClientType, CreateClientRequest } from './client.model';
import { PaysRefDto } from '../affaires/affaire.model';
import { ContactEditorComponent } from './contacts/contact-editor.component';
import { ClientContactService }   from './contacts/client-contact.service';
import { ContactDraft, toContactDraft } from './contacts/client-contact.model';
import { FactListService } from '../../core/fact-list.service';
import { UserStore } from '../../core/user.store';
import { AffaireService } from '../affaires/affaire.service';
import { ListValueDto, localizedLabel } from '../cost/cost.model';
import {
  ButtonComponent, FieldMessageComponent, FormFieldComponent, SelectComponent, SelectOption,
  RadioGroupComponent, RadioGroupConfig, RadioOption,
} from '@khalilrebhiitec/daf360';

/** Liste configurable du secteur d'activité (V95) — Administration → Listes. */
const CLIENT_SECTOR = 'CLIENT_SECTOR';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Component({
  selector: 'app-client-form',
  imports: [
    FormFieldComponent, SelectComponent, ButtonComponent, FieldMessageComponent, TranslatePipe,
    RadioGroupComponent,
    ContactEditorComponent,
  ],
  templateUrl: './client-form.component.html',
  styleUrl: './client-form.component.scss',
})
export class ClientFormComponent implements OnInit, OnChanges {
  @Input() client?: ClientDetailDto;
  @Input() paysId!: number;
  @Input() activeSection: number = 0;
  @Output() saved  = new EventEmitter<ClientDetailDto>();
  @Output() closed = new EventEmitter<void>();

  private readonly svc = inject(ClientService);
  private readonly contactSvc = inject(ClientContactService);
  private readonly listSvc = inject(FactListService);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);
  private readonly affaireSvc = inject(AffaireService);

  // ── Entité ITEC du client (pays_id) — modifiable en édition par FACT_SUPER_ADMIN seul ──
  /** Le PATCH client ne touche jamais à pays_id : le changement passe par
   *  PATCH /clients/{id}/pays, qui génère un nouveau code client dans l'entité choisie. */
  get canChangeEntity(): boolean { return this.isEditMode && this.userStore.hasPermission('FACT_SUPER_ADMIN'); }
  readonly entityId    = signal<number | null>(null);
  readonly arxEntities = signal<PaysRefDto[]>([]);
  readonly entityOptions = computed<SelectOption[]>(() =>
    this.arxEntities().map(p => ({ value: String(p.id), label: `${p.isoCode} — ${p.frenchLabel}` })));

  onEntitySelect(values: string[]): void {
    const id = values[0] ? Number(values[0]) : null;
    if (!id || id === this.entityId()) return;
    this.entityId.set(id);
    // Secteurs et devises se paramètrent par entité : la liste suit la nouvelle, et le
    // secteur choisi est rapproché par code (ou effacé s'il n'y existe pas).
    this.loadSectors(id);
    this.loadCurrencies(id);
  }

  // ── Form field signals ─────────────────────────────────────────────────────
  readonly clientName       = signal('');
  readonly clientCode       = signal('');
  readonly taxId            = signal('');
  /** L'identifiant du pays du client (`pays_ref.id`), en chaîne pour le `daf-select`. */
  readonly countryId        = signal('');
  readonly address          = signal('');
  readonly city             = signal('');
  readonly postalCode       = signal('');
  readonly website          = signal('');
  /** Type de client : THIRD_PARTY par défaut (client externe). */
  readonly clientType       = signal<string>('THIRD_PARTY');
  readonly paymentTermsDays = signal('30');
  readonly notes            = signal('');

  // daf-select signals (always string[])
  /** L'id de la valeur CLIENT_SECTOR, en chaîne pour le `daf-select`. */
  readonly selectedSector   = signal<string[]>([]);
  readonly selectedCurrency = signal<string[]>([]);

  // ── UI state ───────────────────────────────────────────────────────────────
  readonly saving         = signal(false);
  readonly serverError    = signal<string | null>(null);
  /** Liste CLIENT_SECTOR de l'entité du client, paramétrée dans Finance > Admin. */
  readonly sectors        = signal<ListValueDto[]>([]);
  readonly loadingSectors = signal(false);
  readonly touched        = signal(false);
  /** Référentiel des pays, pour la liste déroulante « Pays ». */
  readonly paysList       = signal<PaysRefDto[]>([]);
  /** Devises paramétrées dans Finance > Admin (liste CURRENCY) pour l'entité du client. */
  readonly currencies     = signal<ListValueDto[]>([]);

  // ── Contacts ───────────────────────────────────────────────────────────────
  // Les trois champs `contactName` / `contactEmail` / `contactPhone` ont disparu :
  // un client a plusieurs interlocuteurs (finance, ingénierie, administratif…) et
  // trois colonnes plates n'en tenaient qu'un — le second écrasait le premier.

  readonly contacts = signal<ContactDraft[]>([]);

  /**
   * L'état des contacts AU CHARGEMENT, en modification. C'est la comparaison avec
   * `contacts()` qui dit lesquels ont été retirés de la liste : sans cette photo, une
   * ligne supprimée à l'écran resterait en base.
   */
  private initialContacts: ContactDraft[] = [];

  // ── Select options ─────────────────────────────────────────────────────────
  readonly sectorSelectOptions = computed<SelectOption[]>(() => {
    const lang = this.translate.currentLang();
    return this.sectors().map(s => ({
      value: String(s.id),
      label: localizedLabel(s.labelFr, s.labelEn, lang) ?? s.code,
    }));
  });
  /**
   * La liste CURRENCY de l'admin. La colonne `default_currency` garde le CODE : une
   * devise du client désactivée depuis reste proposée, sinon le select s'afficherait
   * vide et l'enregistrement l'effacerait sans que personne l'ait choisi.
   */
  readonly currencyOptions = computed<SelectOption[]>(() => {
    const lang = this.translate.currentLang();
    const options: SelectOption[] = this.currencies().map(c => ({
      value: c.code,
      label: `${c.code} — ${localizedLabel(c.labelFr, c.labelEn, lang) ?? c.code}`,
    }));
    const current = this.client?.defaultCurrency;
    if (current && !options.some(o => o.value === current)) {
      options.unshift({ value: current, label: current });
    }
    return options;
  });

  // ── Select configs ─────────────────────────────────────────────────────────
  readonly clientTypeOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'THIRD_PARTY',   label: this.translate.instant('CLIENTS.FORM.CLIENT_TYPE_THIRD_PARTY'),
        hint: this.translate.instant('CLIENTS.FORM.CLIENT_TYPE_THIRD_PARTY_HINT') },
      { value: 'INTER_COMPANY', label: this.translate.instant('CLIENTS.FORM.CLIENT_TYPE_INTER_COMPANY'),
        hint: this.translate.instant('CLIENTS.FORM.CLIENT_TYPE_INTER_COMPANY_HINT') },
    ];
  });
  readonly clientTypeConfig = computed<RadioGroupConfig>(() => {
    this.translate.currentLang();
    // Pas de `label` : il est posé dans le gabarit, au style des autres champs.
    return { layout: 'horizontal' };
  });

  readonly sectorSelectConfig = computed(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('CLIENTS.FORM.SECTOR_LABEL'),
      placeholder: this.translate.instant('CLIENTS.FORM.SECTOR_PLACEHOLDER'),
      fullWidth: true,
      // Une trentaine d'entrées dans un panneau `max-h-52` : sans champ de recherche,
      // atteindre « Sociétés minières » demande de faire défiler à l'aveugle.
      searchable: true,
      error: (this.touched() && !this.selectedSector()[0]) ? this.translate.instant('CLIENTS.FORM.SECTOR_REQUIRED') : undefined,
    };
  });
  readonly currencySelectConfig = computed(() => {
    this.translate.currentLang();
    return { label: this.translate.instant('CLIENTS.FORM.CURRENCY_LABEL'), fullWidth: true };
  });
  /**
   * Pays du client, depuis `pays_ref` (`/ref/pays`), qui porte les 194 pays depuis V75.
   *
   * ⚠️ À ne pas confondre avec `paysId`, l'ENTITÉ ITEC propriétaire du client : un client
   * français peut très bien appartenir à l'entité tunisienne. Les deux restent distincts
   * en base (`clients.pays_id` et `clients.country_id`) et ce champ n'écrit que le second.
   *
   * La valeur est désormais l'IDENTIFIANT et non le libellé. La colonne était un
   * `VARCHAR(100)` de texte libre, et elle portait deux vocabulaires : des noms anglais
   * venus du seed (`China`, `UAE`) et des libellés français venus d'ici (`Chine`,
   * `Émirats Arabes Unis`). Même pays, deux orthographes, aucun regroupement fiable —
   * V76 l'a converti en référence.
   *
   * Le repli « ajouter la valeur courante en tête si elle est absente du référentiel »
   * a disparu avec le texte libre : un identifiant absent de `pays_ref` ne peut pas
   * exister, la clé étrangère l'interdit.
   */
  readonly countryOptions = computed<SelectOption[]>(() =>
    this.paysList().map(p => ({
      value: String(p.id),
      // Libellé ET code ISO : la recherche du composant filtre sur le libellé affiché,
      // donc « TN » comme « Tunisie » trouvent la Tunisie parmi 194 entrées.
      label: `${p.frenchLabel} (${p.isoCode})`,
    })));

  readonly countrySelectConfig = computed(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('CLIENTS.FORM.COUNTRY_LABEL'),
      placeholder: this.translate.instant('CLIENTS.FORM.COUNTRY_PLACEHOLDER'),
      searchable: true,
      fullWidth: true,
    };
  });

  // ── Computed errors ────────────────────────────────────────────────────────
  readonly clientNameError = computed(() => {
    if (!this.touched()) return '';
    this.translate.currentLang();
    const v = this.clientName().trim();
    if (!v) return this.translate.instant('CLIENTS.FORM.REQUIRED');
    if (v.length < 2) return this.translate.instant('CLIENTS.FORM.MIN_LENGTH');
    return '';
  });

  /**
   * Les contacts sont OBLIGATOIRES à la création : une affaire ne peut plus être
   * activée sans contact, alors autant l'exiger là où le client naît plutôt que de
   * laisser l'utilisateur le découvrir au bout de l'assistant d'affaire.
   *
   * En modification on ne l'exige pas : les clients d'avant V44 qui n'avaient aucune
   * coordonnée saisie n'ont hérité d'aucun contact au backfill, et il ne faut pas
   * bloquer la correction d'un secteur ou d'une adresse pour autant.
   */
  readonly contactsRequired = computed(() => !this.isEditMode);

  readonly contactsError = computed(() => {
    if (!this.touched()) return '';
    this.translate.currentLang();
    const rows = this.contacts();
    if (this.contactsRequired() && rows.length === 0) {
      return this.translate.instant('CLIENTS.CONTACTS.AT_LEAST_ONE');
    }
    // Prénom ET Nom : l'éditeur les saisit séparément et en déduit fullName.
    if (rows.some(r => !r.firstName.trim() || !r.lastName.trim())) {
      return this.translate.instant('CLIENTS.CONTACTS.NAMES_REQUIRED');
    }
    if (rows.some(r => r.email.trim() && !EMAIL_RE.test(r.email.trim()))) {
      return this.translate.instant('CLIENTS.FORM.EMAIL_INVALID');
    }
    const emails = rows.map(r => r.email.trim().toLowerCase()).filter(Boolean);
    if (new Set(emails).size !== emails.length) {
      return this.translate.instant('CLIENTS.CONTACTS.EMAIL_DUPLICATE');
    }
    return '';
  });

  readonly paymentTermsError = computed(() => {
    if (!this.touched()) return '';
    this.translate.currentLang();
    const n = Number(this.paymentTermsDays());
    if (this.paymentTermsDays() !== '' && (n < 0 || n > 365)) return this.translate.instant('CLIENTS.FORM.PAYMENT_TERMS_RANGE');
    return '';
  });

  get isEditMode(): boolean { return !!this.client; }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['paysId']) {
      const effectiveId: number = this.client?.paysId ?? changes['paysId'].currentValue;
      if (effectiveId) {
        this.loadCurrencies(effectiveId);
        this.loadSectors(effectiveId);
      } else {
        this.sectors.set([]);
      }
    }

  }

  /**
   * La liste CLIENT_SECTOR **de l'entité du client** — la même que l'administration
   * (Administration → Listes → Secteurs d'activité), qui se paramètre entité par entité.
   */
  private loadSectors(paysId: number): void {
    this.loadingSectors.set(true);
    this.listSvc.getListValues(CLIENT_SECTOR, paysId).subscribe({
      next: list => {
        this.sectors.set(list);
        this.reconcileSelectedSector(list);
        this.loadingSectors.set(false);
      },
      error: () => { this.sectors.set([]); this.loadingSectors.set(false); },
    });
  }

  /**
   * Garde la sélection cohérente avec la liste de l'entité — même règle que la
   * catégorie fournisseur (`supplier-new`) :
   * - l'id est dans la liste → rien à faire ;
   * - sinon une valeur de même **code** existe → c'est la surcharge de l'entité (l'admin
   *   a renommé le secteur pour elle : nouvel id, même code). On bascule dessus ;
   * - sinon le secteur n'existe pas (ou plus) pour cette entité → sélection effacée,
   *   l'utilisateur doit en choisir un autre (le champ est obligatoire).
   */
  private reconcileSelectedSector(list: ListValueDto[]): void {
    const id = this.selectedSector()[0];
    if (!id || list.some(s => String(s.id) === id)) return;
    const code = this.client?.sectorCode;
    const byCode = code ? list.find(s => s.code === code) : undefined;
    this.selectedSector.set(byCode ? [String(byCode.id)] : []);
  }

  /** Charge la liste CURRENCY du pays et, à la création, présélectionne la devise par défaut de l'admin. */
  private loadCurrencies(paysId: number): void {
    this.listSvc.getListValues('CURRENCY', paysId).subscribe(values => {
      this.currencies.set(values);
      if (!this.selectedCurrency()[0] && values.length) {
        const def = values.find(v => v.isDefault) ?? values[0];
        this.selectedCurrency.set([def.code]);
      }
    });
  }

  ngOnInit(): void {
    this.svc.getPays().subscribe(list => this.paysList.set(list));

    const c = this.client;
    if (c) {
      this.entityId.set(c.paysId ?? null);
      if (this.canChangeEntity) this.affaireSvc.getArxEntities().subscribe(list => this.arxEntities.set(list));
      this.clientName.set(c.clientName ?? '');
      this.clientCode.set(c.clientCode ?? '');
      this.selectedSector.set(c.sectorId != null ? [String(c.sectorId)] : []);
      this.taxId.set(c.taxId ?? '');
      this.countryId.set(c.countryId != null ? String(c.countryId) : '');
      this.address.set(c.address ?? '');
      this.city.set(c.city ?? '');
      this.postalCode.set(c.postalCode ?? '');
      this.website.set(c.website ?? '');
      this.clientType.set(c.clientType ?? 'THIRD_PARTY');
      this.paymentTermsDays.set(c.paymentTermsDays != null ? String(c.paymentTermsDays) : '30');
      this.selectedCurrency.set(c.defaultCurrency ? [c.defaultCurrency] : []);
      this.notes.set(c.notes ?? '');

      // Actifs seulement : la réactivation d'un contact désactivé se fait depuis la
      // fiche client, pas au milieu d'un formulaire d'identification.
      this.contactSvc.getContacts(c.id).subscribe(list => {
        const drafts = list.map(toContactDraft);
        this.initialContacts = drafts;
        this.contacts.set(drafts.map(d => ({ ...d })));
      });
    }
  }

  submit(): void {
    this.touched.set(true);
    if (this.clientNameError() || this.contactsError() || this.paymentTermsError()
        || !this.selectedSector()[0]) return;

    this.saving.set(true);
    this.serverError.set(null);

    const days = this.paymentTermsDays();
    const dto: Partial<CreateClientRequest> = {
      clientName:       this.clientName().trim(),
      clientCode:       this.clientCode().trim()     || null,
      sectorId:         this.selectedSector()[0] ? Number(this.selectedSector()[0]) : null,
      taxId:            this.taxId().trim()           || null,
      countryId:        this.countryId() ? Number(this.countryId()) : null,
      address:          this.address().trim()         || null,
      city:             this.city().trim()            || null,
      postalCode:       this.postalCode().trim()      || null,
      website:          this.website().trim()         || null,
      clientType:       this.clientType() as ClientType,
      paymentTermsDays: days !== '' ? Number(days) : null,
      defaultCurrency:  this.selectedCurrency()[0]   || null,
      notes:            this.notes().trim()           || null,
    };

    const sectorId = dto.sectorId ?? null;
    const entityChanged = this.canChangeEntity && !!this.entityId() && this.entityId() !== this.client!.paysId;
    const entity$: Observable<unknown> = entityChanged
      ? this.svc.changeClientPays(this.client!.id, this.entityId()!, sectorId)
      : of(null);
    const obs = this.isEditMode
      // En modification, les contacts se rejouent contact par contact APRÈS le client :
      // ils ont leurs propres endpoints, et le PATCH client les ignore volontairement
      // (une liste absente ne peut pas vouloir dire à la fois « n'y touche pas » et
      // « supprime tout »).
      // Changement d'entité (super admin) d'abord : le PATCH qui suit valide le secteur
      // contre l'entité du client, qui doit déjà être la nouvelle.
      ? entity$.pipe(
          switchMap(() => this.svc.updateClient(this.client!.id, dto)),
          switchMap(saved => this.contactSvc
            .syncContacts(saved.id, this.contacts(), this.initialContacts)
            .pipe(switchMap(() => of(saved)))))
      // À la création, les contacts partent DANS la même requête : deux appels
      // enchaînés depuis le navigateur laisseraient un client sans contact dès que le
      // second échoue, et l'écran ne propose pas de reprise.
      : this.svc.createClient({
          ...dto,
          paysId: this.paysId,
          contacts: this.contacts()
            .filter(c => c.fullName.trim())
            .map(c => ({
              fullName:  c.fullName.trim(),
              fonction:  c.fonction.trim() || null,
              email:     c.email.trim()    || null,
              phone:     c.phone.trim()    || null,
              isPrimary: c.isPrimary,
            })),
        } as CreateClientRequest);

    obs.subscribe({
      next: result => { this.saving.set(false); this.saved.emit(result); },
      error: err   => {
        this.saving.set(false);
        this.serverError.set(err?.error?.detail ?? err?.error?.message
          ?? this.translate.instant('CLIENTS.FORM.SERVER_ERROR'));
      },
    });
  }

  cancel(): void { this.closed.emit(); }

  asStr(v: string | number | null): string { return v != null ? String(v) : ''; }
}
