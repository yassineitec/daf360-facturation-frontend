import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { switchMap } from 'rxjs';
import {
  ButtonComponent, CardComponent, FieldMessageComponent, FormFieldComponent, PageComponent,
  PageHeaderComponent, RadioGroupComponent, SelectComponent, SelectOption, StepperComponent,
} from '@khalilrebhiitec/daf360';
import type {
  BreadcrumbItem, ButtonOptions, PageHeaderBadge, RadioGroupConfig, RadioOption, StepperConfig, StepperStep,
} from '@khalilrebhiitec/daf360';
import { AffaireService } from '../../affaires/affaire.service';
import { PaysRefDto } from '../../affaires/affaire.model';
import { ClientService } from '../../clients/client.service';
import { ContactEditorComponent } from '../../clients/contacts/contact-editor.component';
import { ContactDraft } from '../../clients/contacts/client-contact.model';
import { splitPersonName } from '../../../shared/person-name';
import { FactListService } from '../../../core/fact-list.service';
import { ListValueDto, localizedLabel } from '../../cost/cost.model';
import { StContactService, toRequest } from '../st-contact.service';
import { StWorkflowService } from '../st-workflow.service';
import { SubcontractingService } from '../subcontracting.service';
import { CreateSousTraitantRequest, SousTraitantDto, StContactDto, StType } from '../subcontracting.model';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STEP_ICONS = ['badge', 'location_on', 'contacts'];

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

/**
 * Assistant « Nouveau sous-traitant » — même squelette que l'assistant « Nouveau client »
 * (`clients/new`) : en-tête avec fil d'Ariane et pastilles, carte de l'étape courante,
 * barre d'actions du bas avec le rail des étapes. Il remplace la modale de l'onglet
 * Sous-traitants et sert aussi la modification (`subcontracting/:id/edit`).
 *
 * Création : l'entité vient de `?paysId=` (le drapeau de la page), sinon celle de l'utilisateur.
 */
@Component({
  selector: 'app-st-new',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, StepperComponent, CardComponent,
    ButtonComponent, FieldMessageComponent, FormFieldComponent, SelectComponent, ContactEditorComponent, RadioGroupComponent,
  ],
  templateUrl: './st-new.component.html',
  // Même habillage que l'assistant client (carte, en-tête d'étape, barre d'actions).
  styleUrl: '../../clients/client-new/client-new.component.scss',
})
export class StNewComponent implements OnInit {
  private readonly svc        = inject(SubcontractingService);
  private readonly contactSvc = inject(StContactService);
  private readonly clientSvc  = inject(ClientService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly listSvc    = inject(FactListService);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly translate  = inject(TranslateService);

  readonly editMode   = signal(false);
  readonly editTarget = signal<SousTraitantDto | null>(null);
  readonly isLoading  = signal(false);
  readonly loadError  = signal<string | null>(null);
  readonly saving     = signal(false);
  readonly saveError  = signal<string | null>(null);
  /** Rappels de saisie affichés après une tentative d'avancer. */
  readonly touched    = signal(false);

  /** Entité d'un NOUVEAU sous-traitant ; en modification, celle de la fiche. */
  readonly paysId = signal<number | null>(null);

  // ── Saisie ──────────────────────────────────────────────────────────────
  readonly name         = signal('');
  readonly taxId        = signal('');
  /** Type de sous-traitant (V165), comme le type de client : externe par défaut. */
  readonly stType       = signal<string>('THIRD_PARTY');
  readonly stTypeOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('SUBCONTRACTING.ST.TYPE.' + k);
    return [
      { value: 'THIRD_PARTY',   label: t('THIRD_PARTY'),   hint: t('THIRD_PARTY_HINT') },
      { value: 'INTER_COMPANY', label: t('INTER_COMPANY'), hint: t('INTER_COMPANY_HINT') },
    ];
  });
  /** Pas de `label` : il est posé dans le gabarit, au style des autres champs (comme le formulaire client). */
  readonly stTypeConfig: RadioGroupConfig = { layout: 'horizontal' };
  readonly contactEmail = signal('');
  readonly contactPhone = signal('');
  readonly countryId    = signal('');
  readonly address      = signal('');
  readonly city         = signal('');
  readonly postalCode   = signal('');
  readonly contacts     = signal<ContactDraft[]>([]);
  /** Photo au chargement : la comparaison avec `contacts()` dit qui a été retiré. */
  private initialContacts: ContactDraft[] = [];

  readonly asStr = (v: string | number | null): string => (v == null ? '' : String(v));

  // ── Pays (pays_ref) ─────────────────────────────────────────────────────
  private readonly paysList = signal<PaysRefDto[]>([]);
  readonly countryOptions = computed<SelectOption[]>(() =>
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

  // ── Devise (liste CURRENCY de Finance > Admin, par entité) ──────────────
  /** Code de la devise (EUR, TND…), comme la devise par défaut du client. */
  readonly currency   = signal('');
  private readonly currencies = signal<ListValueDto[]>([]);
  /** Une devise de la fiche retirée depuis de l'admin reste proposée : sinon le select
   *  s'afficherait vide alors que la fiche en a une. */
  readonly currencyOptions = computed<SelectOption[]>(() => {
    const lang = this.translate.currentLang();
    const options: SelectOption[] = this.currencies().map(c => ({
      value: c.code,
      label: `${c.code} — ${localizedLabel(c.labelFr, c.labelEn, lang) ?? c.code}`,
    }));
    const current = this.editTarget()?.currency;
    if (current && !options.some(o => o.value === current)) options.unshift({ value: current, label: current });
    return options;
  });
  readonly currencySelectConfig = computed(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('SUBCONTRACTING.ST.MODAL.CURRENCY'),
      placeholder: this.translate.instant('SUBCONTRACTING.ST.MODAL.CURRENCY_PLACEHOLDER'),
      fullWidth: true,
    };
  });

  // ── Étapes ──────────────────────────────────────────────────────────────
  readonly currentStep    = signal(1);
  /** Étape la plus avancée atteinte : ce qui est cliquable dans le rail. */
  readonly maxStepReached = signal(1);

  constructor() {
    effect(() => {
      const step = this.currentStep();
      if (step > this.maxStepReached()) this.maxStepReached.set(step);
    });
    // Les devises se paramètrent par entité : la liste suit l'entité du sous-traitant.
    effect(() => {
      const paysId = this.paysId();
      if (paysId != null) untracked(() => this.loadCurrencies(paysId));
    });
  }

  /** Liste CURRENCY de l'entité ; à la création, présélectionne la devise par défaut de l'admin. */
  private loadCurrencies(paysId: number): void {
    this.listSvc.getListValues('CURRENCY', paysId).subscribe(values => {
      this.currencies.set(values);
      if (!this.editMode() && !this.currency() && values.length) {
        this.currency.set((values.find(v => v.isDefault) ?? values[0]).code);
      }
    });
  }

  readonly steps = computed(() => {
    this.translate.currentLang();
    return STEP_ICONS.map((icon, i) => ({
      title: this.translate.instant(`SUBCONTRACTING.ST.WIZARD.STEPS.${i}`),
      icon,
    }));
  });

  readonly stepperSteps = computed<StepperStep[]>(() =>
    this.steps().map((s, i) => ({
      title:     s.title,
      completed: i + 1 < this.maxStepReached(),
      disabled:  i + 1 > this.maxStepReached(),
    })));

  readonly stepperConfig = computed<StepperConfig>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(`SUBCONTRACTING.ST.WIZARD.${k}`);
    return {
      nextLabel:   t('NEXT'),
      prevLabel:   t('PREV'),
      cancelLabel: t('CANCEL'),
      finishLabel: t(this.editMode() ? 'SAVE' : 'CREATE'),
      chrome: 'header-only',
      clickableSteps: true,
      labelDensity: 'quiet',
      stepperLabel: t('PROGRESS'),
    };
  });

  onStepClick(index: number): void {
    const target = index + 1;
    if (target !== this.currentStep() && target <= this.maxStepReached()) this.currentStep.set(target);
  }

  // ── Validation ──────────────────────────────────────────────────────────
  readonly emailError = computed(() => {
    const e = this.contactEmail().trim();
    return e && !EMAIL_RE.test(e) ? this.translate.instant('CLIENTS.FORM.EMAIL_INVALID') : '';
  });

  readonly contactsError = computed(() => {
    if (!this.touched()) return '';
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

  /** Message de l'étape courante qui empêche d'avancer ; null = rien ne bloque. */
  readonly stepError = computed((): string | null => {
    this.translate.currentLang();
    const step = this.currentStep();
    if (step === 1 && !this.name().trim()) return this.translate.instant('SUBCONTRACTING.ST.MODAL.NAME_REQUIRED');
    if (step === 2 && this.emailError()) return this.emailError();
    if (step === 3 && this.contactsError()) return this.contactsError();
    if (!this.editMode() && this.paysId() == null && step === this.steps().length) {
      return this.translate.instant('SUBCONTRACTING.ST.WIZARD.NO_ENTITY');
    }
    return null;
  });

  // ── En-tête ─────────────────────────────────────────────────────────────
  /** `..` en création (subcontracting/new), `../..` en modification (subcontracting/:id/edit). */
  private readonly listRoute = computed(() => this.editMode() ? ['../..'] : ['..']);

  readonly pageTitle = computed(() => {
    this.translate.currentLang();
    return this.translate.instant(this.editMode() ? 'SUBCONTRACTING.ST.WIZARD.TITLE_EDIT' : 'SUBCONTRACTING.ST.WIZARD.TITLE');
  });

  readonly pageSubtitle = computed(() => {
    this.translate.currentLang();
    return this.name().trim() || this.translate.instant('SUBCONTRACTING.ST.WIZARD.SUBTITLE');
  });

  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(`SUBCONTRACTING.ST.WIZARD.${k}`);
    return [
      // Sans `link` : le clic passe par `onCrumb`, qui rouvre l'onglet Sous-traitants (?tab=st).
      { label: t('BREADCRUMB_LIST') },
      { label: t(this.editMode() ? 'BREADCRUMB_EDIT' : 'BREADCRUMB_NEW') },
    ];
  });

  /** Résumé de la saisie en pastilles : pays, ville, n° fiscal. */
  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    const badges: PageHeaderBadge[] = [];
    const country = this.paysList().find(p => String(p.id) === this.countryId())?.frenchLabel;
    const city = this.city().trim();
    const tax = this.taxId().trim();
    if (country) badges.push({ label: country, icon: 'public', variant: 'neutral' });
    if (city)    badges.push({ label: city,    icon: 'place',  variant: 'neutral' });
    if (tax)     badges.push({ label: tax,     icon: 'receipt_long', variant: 'secondary' });
    const currency = this.currency();
    if (currency) badges.push({ label: currency, icon: 'payments', variant: 'secondary' });
    return badges;
  });

  readonly nextButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    const last = this.currentStep() === this.steps().length;
    const t = (k: string) => this.translate.instant(`SUBCONTRACTING.ST.WIZARD.${k}`);
    return {
      variant:  'teal',
      pill:     true,
      label:    last ? t(this.editMode() ? 'SAVE' : 'CREATE') : t('NEXT'),
      iconEnd:  last ? (this.editMode() ? 'save' : 'person_add') : 'arrow_forward',
      loading:  this.saving(),
      disabled: this.saving() || this.isLoading(),
    };
  });

  // ── Chargement ──────────────────────────────────────────────────────────
  ngOnInit(): void {
    this.affaireSvc.getPays().subscribe(list => this.paysList.set(list));
    const rawId = this.route.snapshot.params['id'];
    if (rawId) {
      this.editMode.set(true);
      this.maxStepReached.set(STEP_ICONS.length);
      this.load(Number(rawId));
      return;
    }
    const fromPage = Number(this.route.snapshot.queryParams['paysId']);
    if (Number.isInteger(fromPage) && fromPage > 0) { this.paysId.set(fromPage); return; }
    this.clientSvc.getMyPays().subscribe(p => this.paysId.set(p ?? null));
  }

  /** Pas d'appel « un sous-traitant » : la liste du périmètre du rôle, puis la fiche voulue. */
  private load(id: number): void {
    this.isLoading.set(true);
    this.loadError.set(null);
    const fail = () => {
      this.loadError.set(this.translate.instant('SUBCONTRACTING.ST.WIZARD.LOAD_ERROR'));
      this.isLoading.set(false);
    };
    this.svc.listSousTraitants(null).subscribe({
      next: list => {
        const st = list.find(s => s.id === id);
        if (!st) { fail(); return; }
        this.editTarget.set(st);
        this.paysId.set(st.paysId);
        this.name.set(st.name ?? '');
        this.taxId.set(st.taxId ?? '');
        this.stType.set(st.stType ?? 'THIRD_PARTY');
        this.currency.set(st.currency ?? '');
        this.contactEmail.set(st.contactEmail ?? '');
        this.contactPhone.set(st.contactPhone ?? '');
        this.countryId.set(st.countryId != null ? String(st.countryId) : '');
        this.address.set(st.address ?? '');
        this.city.set(st.city ?? '');
        this.postalCode.set(st.postalCode ?? '');
        this.contactSvc.list(id).subscribe({
          next: cs => {
            const drafts = cs.map(toDraft);
            this.initialContacts = drafts;
            this.contacts.set(drafts);
            this.isLoading.set(false);
          },
          error: fail,
        });
      },
      error: fail,
    });
  }

  // ── Navigation ──────────────────────────────────────────────────────────
  goNext(): void {
    this.touched.set(true);
    if (this.stepError()) return;
    if (this.currentStep() < this.steps().length) {
      this.touched.set(false);
      this.currentStep.update(s => s + 1);
    } else {
      this.save();
    }
  }

  goPrev(): void {
    if (this.currentStep() > 1) this.currentStep.update(s => s - 1);
  }

  onCrumb(item: BreadcrumbItem): void {
    if (item.label === this.breadcrumbs()[0].label) this.goToList();
  }

  /** Création : onglet Sous-traitants de la page Sous-traitance. Modification : la fiche (subcontracting/:id). */
  goBack(): void {
    if (this.editMode()) { this.router.navigate(['..'], { relativeTo: this.route }); return; }
    this.goToList();
  }

  private goToList(): void {
    this.router.navigate(this.listRoute(), { relativeTo: this.route, queryParams: { tab: 'st' } });
  }

  private save(): void {
    const paysId = this.editTarget()?.paysId ?? this.paysId();
    if (paysId == null || this.saving()) return;
    // Toutes les étapes sont revérifiées : en modification on peut enregistrer depuis la dernière.
    if (!this.name().trim()) { this.currentStep.set(1); return; }
    if (this.emailError())   { this.currentStep.set(2); return; }
    this.saving.set(true);
    this.saveError.set(null);
    const req: CreateSousTraitantRequest = {
      paysId,
      name:         this.name().trim(),
      contactEmail: this.contactEmail().trim() || null,
      contactPhone: this.contactPhone().trim() || null,
      taxId:        this.taxId().trim()        || null,
      stType:       this.stType() as StType,
      // Vide = pas de devise choisie : `null` laisse celle de la fiche inchangée.
      currency:     this.currency() || null,
      countryId:    this.countryId() ? Number(this.countryId()) : null,
      address:      this.address().trim()      || null,
      city:         this.city().trim()         || null,
      postalCode:   this.postalCode().trim()   || null,
    };
    const edit = this.editTarget();
    const call$ = edit
      ? this.svc.updateSousTraitant(edit.id, req).pipe(
          switchMap(() => this.contactSvc.sync(edit.id, this.contacts(), this.initialContacts)))
      : this.svc.createSousTraitant({
          ...req,
          contacts: this.contacts().filter(c => c.fullName.trim()).map(c => toRequest(c, c.isPrimary)),
        });
    call$.subscribe({
      next: () => { this.saving.set(false); this.goBack(); },
      error: err => {
        this.saving.set(false);
        const { key, detail } = StWorkflowService.errorKey(err);
        const translated = key ? this.translate.instant(key) : null;
        this.saveError.set(translated && translated !== key ? translated
          : detail || err?.error?.message || this.translate.instant('SUBCONTRACTING.ST.ERROR_SAVE'));
        // Une partie des contacts a pu être enregistrée : on repart de l'état serveur.
        if (edit) {
          this.contactSvc.list(edit.id).subscribe(cs => {
            const drafts = cs.map(toDraft);
            this.initialContacts = drafts;
            this.contacts.set(drafts);
          });
        }
      },
    });
  }
}
