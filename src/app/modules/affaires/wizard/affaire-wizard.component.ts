import { Component, OnInit, effect, inject, signal, computed, input } from '@angular/core';
import { Router, ActivatedRoute, RouterLink }   from '@angular/router';
import { Observable, forkJoin, of, switchMap }  from 'rxjs';
import { TranslatePipe, TranslateService }       from '@ngx-translate/core';
import {
  StepperStep, StepperConfig, StepperComponent,
  ButtonComponent, ButtonOptions,
  CardComponent, PageComponent, PageHeaderComponent,
} from '@khalilrebhiitec/daf360';
import type { BreadcrumbItem, PageHeaderBadge } from '@khalilrebhiitec/daf360';

import { AffaireWizardService }          from '../affaire-wizard.service';
import { AffaireDraftState, mapDraftToState } from '../affaire-wizard.model';
import { AffaireService }           from '../affaire.service';
import { UserStore }                from '../../../core/user.store';
import { currencyFractionDigits }   from '../../../shared/currency-decimals.util';
import { AffaireDetail }            from '../affaire.model';
import { EmployeeCostService }      from '../../cost/employee-costs/employee-cost.service';
import { WizardStepDoc360Component }     from './steps/wizard-step-doc360.component';
import { WizardStepInfoComponent }       from './steps/wizard-step-info.component';
import { WizardStepBillingComponent }    from './steps/wizard-step-billing.component';
import { WizardStepResponsablesComponent } from './steps/wizard-step-responsables.component';
import { WizardStepPlanningComponent }   from './steps/wizard-step-planning.component';
import { WizardStepRecapComponent }      from './steps/wizard-step-recap.component';
import { PageGuideComponent }            from '../../../shared/guide/page-guide.component';
import type { GuideStep }                from '../../../shared/guide/page-guide.types';

const STEP_ICONS = ['description', 'business_center', 'receipt_long', 'group', 'calendar_month', 'fact_check'];

/**
 * Guide de la création. Il PARCOURT les six étapes de l'assistant : chaque étape du guide
 * qui porte `tab: '1'`…`'6'` affiche cette étape en aperçu (`previewStep`), sans rien
 * enregistrer ; `tab: 'real'` revient à l'étape réelle. À la fermeture du guide, l'aperçu
 * tombe et l'assistant est exactement là où l'utilisateur l'avait laissé.
 */
const GUIDE_STEPS: GuideStep[] = [
  { icon: 'add_business', titleKey: 'GUIDE.AFFAIRE_NEW.INTRO_TITLE',  textKey: 'GUIDE.AFFAIRE_NEW.INTRO_TEXT',  tab: 'real' },
  { icon: 'linear_scale', titleKey: 'GUIDE.AFFAIRE_NEW.RAIL_TITLE',   textKey: 'GUIDE.AFFAIRE_NEW.RAIL_TEXT',   target: 'wizard-rail', tab: 'real' },
  { icon: 'description',    titleKey: 'GUIDE.AFFAIRE_NEW.DOC.S1_TITLE', textKey: 'GUIDE.AFFAIRE_NEW.DOC.S1_TEXT', target: 'wizard-card', tab: '1' },
  { icon: 'business_center', titleKey: 'GUIDE.AFFAIRE_NEW.DOC.S2_TITLE', textKey: 'GUIDE.AFFAIRE_NEW.DOC.S2_TEXT', target: 'wizard-card', tab: '2' },
  { icon: 'receipt_long',   titleKey: 'GUIDE.AFFAIRE_NEW.DOC.S3_TITLE', textKey: 'GUIDE.AFFAIRE_NEW.DOC.S3_TEXT', target: 'wizard-card', tab: '3' },
  { icon: 'group',          titleKey: 'GUIDE.AFFAIRE_NEW.DOC.S4_TITLE', textKey: 'GUIDE.AFFAIRE_NEW.DOC.S4_TEXT', target: 'wizard-card', tab: '4' },
  { icon: 'calendar_month', titleKey: 'GUIDE.AFFAIRE_NEW.DOC.S5_TITLE', textKey: 'GUIDE.AFFAIRE_NEW.DOC.S5_TEXT', target: 'wizard-card', tab: '5' },
  { icon: 'fact_check',     titleKey: 'GUIDE.AFFAIRE_NEW.DOC.S6_TITLE', textKey: 'GUIDE.AFFAIRE_NEW.DOC.S6_TEXT', target: 'wizard-card', tab: '6' },
  { icon: 'arrow_forward', titleKey: 'GUIDE.AFFAIRE_NEW.NEXT_TITLE',  textKey: 'GUIDE.AFFAIRE_NEW.NEXT_TEXT',   target: 'wizard-next', tab: 'real' },
  { icon: 'label',        titleKey: 'GUIDE.AFFAIRE_NEW.HEADER_TITLE', textKey: 'GUIDE.AFFAIRE_NEW.HEADER_TEXT', target: 'wizard-header', tab: 'real' },
  { icon: 'history',      titleKey: 'GUIDE.AFFAIRE_NEW.DRAFTS_TITLE', textKey: 'GUIDE.AFFAIRE_NEW.DRAFTS_TEXT', target: 'wizard-drafts', tab: 'real' },
];

/**
 * Guide de la modification (`affaires/:id/edit`) : le même assistant, sans l'étape 1
 * (Origine), et des textes propres — chaque « Suivant » y enregistre l'étape tout de suite,
 * le mode reste modifiable, l'entité est verrouillée. Même aperçu par `tab` que la création.
 */
const edit = (key: string, icon: string, target?: string, tab = 'real'): GuideStep => ({
  icon, titleKey: `GUIDE.AFFAIRE_EDIT.${key}_TITLE`, textKey: `GUIDE.AFFAIRE_EDIT.${key}_TEXT`, target, tab,
});
const EDIT_GUIDE_STEPS: GuideStep[] = [
  edit('INTRO',  'edit_note'),
  edit('HEADER', 'label',           'wizard-header'),
  edit('RAIL',   'linear_scale',    'wizard-rail'),
  edit('S2',     'business_center', 'wizard-card', '2'),
  edit('S3',     'receipt_long',    'wizard-card', '3'),
  edit('S4',     'group',           'wizard-card', '4'),
  edit('S5',     'calendar_month',  'wizard-card', '5'),
  edit('S6',     'fact_check',      'wizard-card', '6'),
  edit('NEXT',   'arrow_forward',   'wizard-next'),
  edit('BACK',   'arrow_back',      'wizard-back'),
  edit('END',    'help'),
];

/** Modes ayant encore un endpoint `PATCH /config/{mode}` à l'étape 3. */
const CONFIGURABLE_MODES = new Set<string>(['FORFAIT', 'REGIE']);

@Component({
  selector: 'app-affaire-wizard',
  standalone: true,
  imports: [
    RouterLink,
    TranslatePipe,
    PageComponent,
    PageHeaderComponent,
    StepperComponent,
    ButtonComponent,
    CardComponent,
    WizardStepDoc360Component,
    WizardStepInfoComponent,
    WizardStepBillingComponent,
    WizardStepResponsablesComponent,
    WizardStepPlanningComponent,
    WizardStepRecapComponent,
    PageGuideComponent,
  ],
  templateUrl: './affaire-wizard.component.html',
  styleUrl: './affaire-wizard.component.scss',
})
export class AffaireWizardComponent implements OnInit {

  private readonly wizardService  = inject(AffaireWizardService);
  private readonly router         = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly affaireSvc     = inject(AffaireService);
  private readonly userStore      = inject(UserStore);
  private readonly translate      = inject(TranslateService);
  private readonly employeeCostSvc = inject(EmployeeCostService);

  /** Création et modification ont chacune leur guide (clé `affaire-new` / `affaire-edit`). */
  readonly guideKey   = computed(() => this.editMode() ? 'affaire-edit' : 'affaire-new');
  readonly guideSteps = computed(() => this.editMode() ? EDIT_GUIDE_STEPS : GUIDE_STEPS);

  constructor() {
    effect(() => {
      const step = this.currentStep();
      if (step > this.maxStepReached()) this.maxStepReached.set(step);
    });
  }

  // Relative path back to the affaires list:
  // new  → mounted at affaires/new  → '..' = affaires/
  // edit → mounted at affaires/:id/edit → '../..' = affaires/
  readonly cancelRoute = computed(() => this.editMode() ? ['../..'] : ['..']);

  // Edit mode
  readonly id       = input<string>();   // bound from route :id via withComponentInputBinding()
  readonly editMode = signal(false);

  /** En édition, seul FACT_SUPER_ADMIN peut changer l'entité propriétaire (même garde
   *  côté serveur sur PATCH /affaires/{id}/owner-entity). */
  get canChangeOwner(): boolean { return this.userStore.hasPermission('FACT_SUPER_ADMIN'); }

  /** Entité propriétaire telle que relue au chargement : sert à savoir s'il faut
   *  appeler la bascule d'entité avant l'enregistrement des infos générales. */
  private originalPaysId: number | null = null;

  /** Client tel qu'enregistré côté serveur (création ou relecture) : sert à savoir s'il
   *  faut détacher les contacts avant de changer de client — le serveur refuse le
   *  changement tant que des contacts de l'ancien client sont rattachés. */
  private savedClientId: number | null = null;

  /**
   * Les six étapes, dans l'ordre des numéros portés par `currentStep` (1-based).
   * `firstStep()` dit laquelle est la première ATTEIGNABLE : en édition l'origine
   * DOC360 n'a plus de sens, l'assistant démarre donc à « Infos générales ».
   */
  readonly wizardSteps = computed<StepperStep[]>(() => {
    this.translate.currentLang();
    return [
      { title: this.translate.instant('AFFAIRES.wizard.shell.step.origine') },
      { title: this.translate.instant('AFFAIRES.wizard.shell.step.infos') },
      { title: this.translate.instant('AFFAIRES.wizard.shell.step.facturation') },
      { title: this.translate.instant('AFFAIRES.wizard.shell.step.responsables') },
      { title: this.translate.instant('AFFAIRES.wizard.shell.step.planning') },
      { title: this.translate.instant('AFFAIRES.wizard.shell.step.recap') },
    ];
  });

  /** Numéro (1-based) de la première étape atteignable. */
  readonly firstStep = computed(() => this.editMode() ? 2 : 1);

  /**
   * Ce que la barre affiche : les étapes réellement atteignables. En édition, l'étape
   * 1 est retirée du rail plutôt que grisée — un rail qui montre une étape à laquelle
   * on ne peut pas aller n'aide personne.
   */
  /**
   * L'étape la plus avancée à afficher comme atteinte. `maxStepReached` est relevée par un
   * `effect`, donc d'UN cycle en retard sur `currentStep` : pendant ce cycle l'étape qu'on
   * vient d'atteindre est encore `disabled`, et `stepTitleClass` teste `disabled` AVANT
   * l'état — son libellé clignotait donc en gris avant de passer en teal. Le maximum des
   * deux supprime la fenêtre sans toucher à l'effect ni aux huit `currentStep.set(...)`.
   */
  private readonly reachedStep = computed(() => Math.max(this.maxStepReached(), this.currentStep()));

  readonly stepperSteps = computed<StepperStep[]>(() =>
    this.wizardSteps().slice(this.firstStep() - 1).map((s, i) => this.previewStep() !== null
      // Aperçu du guide : aucune étape n'est présentée comme faite ni verrouillée, le rail
      // ne sert qu'à situer l'étape expliquée.
      ? { ...s, completed: false, disabled: false }
      : {
      ...s,
      // Une étape déjà franchie est marquée terminée ET reste atteignable ; celles qu'on
      // n'a pas encore vues sont désactivées, ce qui bloque le saut en avant au niveau du
      // rail lui-même plutôt que dans `onStepClick` (un bouton cliquable qui ne fait rien
      // reste focusable et annoncé comme actionnable).
      completed: i + this.firstStep() < this.reachedStep(),
      disabled:  i + this.firstStep() > this.reachedStep(),
    }));

  /** Le rail est 0-based et peut être tronqué en tête : d'où le décalage. */
  readonly stepperIndex = computed(() => this.shownStep() - this.firstStep());

  readonly stepperConfig = computed((): StepperConfig => {
    this.translate.currentLang();
    return {
      nextLabel:   this.translate.instant('AFFAIRES.wizard.shell.next'),
      prevLabel:   this.translate.instant('AFFAIRES.wizard.shell.prev'),
      cancelLabel: this.translate.instant('AFFAIRES.wizard.shell.cancel'),
      finishLabel: (this.editMode() && !this.resumeDraft()) ? this.translate.instant('AFFAIRES.wizard.shell.save') : this.translate.instant('AFFAIRES.wizard.shell.activate'),
      showCancel:  true,
      // Le rail est une bande de progression : la navigation reste dans la barre.
      chrome: 'header-only',
      // Rail dense : le nom de l'étape est déjà imprimé en titre dans la carte juste
      // au-dessus, en capitales gras il lui faisait concurrence au lieu de l'accompagner.
      labelDensity: 'quiet',
      // Navigation libre sur tout ce qui a DÉJÀ été franchi (`maxStepReached`) : chaque
      // « Suivant » a enregistré son étape, revenir dessus puis repartir en avant ne perd
      // rien. Seules les étapes jamais atteintes restent verrouillées — sauter dessus
      // laisserait le brouillon incomplet.
      clickableSteps: true,
      stepperLabel: this.translate.instant('AFFAIRES.wizard.shell.progression'),
    };
  });

  /**
   * L'action affirmative de la barre, en `daf-button variant: 'teal'` — le même bouton que
   * les assistants fournisseur et facture, qui ne l'avaient jamais perdu. Le retour et
   * l'annulation restent des actions de texte : une barre à deux boutons dessinés ferait
   * concurrence au rail, une seule action colorée dit où continuer.
   *
   * `wizardSteps().length` plutôt qu'un 6 en dur : le libellé de fin et l'icône suivaient
   * jusqu'ici un nombre écrit à la main dans le gabarit, à trois endroits.
   */
  readonly nextButtonOptions = computed<ButtonOptions>(() => {
    const last = this.currentStep() === this.wizardSteps().length;
    return {
      variant:  'teal',
      pill:     true,
      label:    last ? this.stepperConfig().finishLabel : this.stepperConfig().nextLabel,
      iconEnd:  last ? 'check' : 'arrow_forward',
      loading:  this.isSaving(),
      disabled: !this.canGoNext() || this.isSaving(),
    };
  });

  /** `index` est relatif au rail tronqué — on le ramène en numéro d'étape. */
  onStepClick(index: number): void {
    const target = index + this.firstStep();
    if (target !== this.currentStep() && target <= this.maxStepReached()) {
      this.serverError.set(null);
      this.currentStep.set(target);
    }
  }

  // ── En-tête de page ────────────────────────────────────────────────────

  readonly pageTitle = computed(() => {
    this.translate.currentLang();
    return this.translate.instant(this.editMode()
      ? 'AFFAIRES.wizard.shell.title_edit'
      : 'AFFAIRES.wizard.shell.title_new');
  });

  /** Le sous-titre porte la référence dès qu'elle existe : c'est ce qu'on cherche des yeux. */
  readonly pageSubtitle = computed(() => {
    this.translate.currentLang();
    const d = this.draft();
    return [d.reference, d.intitule].filter(Boolean).join(' · ')
      || this.translate.instant('AFFAIRES.wizard.shell.subtitle_new');
  });

  /**
   * Le résumé de l'affaire en cours de saisie, en pastilles sur le titre — ce qui a
   * remplacé la carte « Résumé » de la colonne de droite (et donc la colonne elle-même,
   * le formulaire prenant toute la largeur).
   *
   * Une valeur non encore saisie ne produit PAS de pastille vide : une pastille
   * « Client — » n'apprend rien et occupe la ligne. La rangée se remplit donc au fil des
   * étapes, ce qui est aussi ce qui la rend lisible d'un coup d'œil.
   *
   * Le mode et le budget sont teintés (ils portent l'engagement financier), le reste
   * reste neutre pour que la rangée ne devienne pas un arc-en-ciel.
   */
  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    this.translate.currentLang();
    const d = this.draft();
    const badges: PageHeaderBadge[] = [];

    if (d.paysLabel)   badges.push({ label: d.paysLabel,   icon: 'public',      variant: 'neutral' });
    if (d.clientName)  badges.push({ label: d.clientName,  icon: 'business',    variant: 'neutral' });
    if (d.billingMode) badges.push({ label: this.billingModeLabel(), icon: 'receipt_long', variant: 'teal' });
    if (d.budgetPrevisionnel) {
      badges.push({ label: this.formatBudget(), icon: 'payments', variant: 'secondary' });
    }
    return badges;
  });

  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();
    return [
      { label: this.translate.instant('AFFAIRES.wizard.shell.breadcrumb_affaires'), link: this.cancelRoute() },
      { label: this.pageTitle() },
    ];
  });

  /**
   * Squelette pleine page réservé au chargement initial d'un brouillon existant (§5).
   * Signal explicite, et non `draftId() === null` : sur échec de chargement il n'y a
   * jamais d'id, et la page resterait en squelette au lieu d'afficher l'erreur.
   */
  readonly isLoading = signal(false);

  currentStep = signal(1);

  /**
   * Étape la plus avancée jamais atteinte. C'est elle, et non `currentStep`, qui dit ce
   * qui est cliquable dans le rail : une fois l'étape 4 franchie, revenir à l'étape 2 ne
   * doit pas re-verrouiller 3 et 4. Un `effect` la relève à chaque changement d'étape,
   * plutôt qu'un `goToStep()` qu'il faudrait penser à appeler dans les huit endroits qui
   * font `currentStep.set(...)`.
   */
  readonly maxStepReached = signal(1);

  /**
   * Étape montrée par le guide de la page, le temps du guide : il parcourt les six étapes
   * de l'assistant (`GuideStep.tab` = numéro, `'real'` = l'étape réelle). C'est un APERÇU :
   * `currentStep`, `maxStepReached` et le brouillon ne bougent pas, rien n'est enregistré,
   * et le voile du guide bloque toute saisie. null = pas d'aperçu.
   */
  readonly previewStep = signal<number | null>(null);

  /** L'étape affichée : celle de l'aperçu pendant le guide, l'étape réelle sinon. */
  readonly shownStep = computed(() => this.previewStep() ?? this.currentStep());

  /** Le guide change d'étape : `'1'`…`'6'` montre cette étape de l'assistant, `'real'` revient à la vraie. */
  onGuideStep(tab: string): void {
    const n = Number(tab);
    this.previewStep.set(Number.isInteger(n) && n >= this.firstStep() && n <= this.wizardSteps().length ? n : null);
  }

  draftId     = signal<number | null>(null);
  isSaving    = signal(false);
  serverError = signal<string | null>(null);
  // True when editing an affaire still in DRAFT status → finishing activates it,
  // unlike editing an already-active affaire (which only saves).
  resumeDraft = signal(false);

  draft = signal<AffaireDraftState>({
    paysId: 0,
    intitule: '',
    contractCurrency: 'EUR',
    billingPeriod: 'MONTHLY',
    responsables: [],
    contactIds: [],
    repartitions: [],
    repartitionTotal: 0,
    jalons: [],
    jalonTotal: 0,
    ressources: [],
    eligibleCostCategoryIds: [],
    eligibleExpenseCategoryIds: [],
  });

  /** Returns a user-facing message listing missing fields for the current step, or null when valid. */
  readonly stepValidationError = computed((): string | null => {
    this.translate.currentLang();
    const d = this.draft();
    switch (this.currentStep()) {
      case 2: {
        const missing: string[] = [];
        if (!d.paysId)                                          missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.pays'));
        if (!d.clientId)                                        missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.client'));
        else if (!d.clientKycDone)                              missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.kyc'));
        if (!d.intitule?.trim())                                missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.intitule'));
        if (!d.billingMode)                                     missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.billing_mode'));
        if (!d.budgetPrevisionnel || d.budgetPrevisionnel <= 0) missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.budget'));
        if (!d.contractCurrency?.trim())                        missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.currency'));
        if (d.rasClient && !(d.rasTauxPct != null && d.rasTauxPct > 0 && d.rasTauxPct <= 100))
                                                                missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.ras_taux'));
        // Au moins un contact : l'activation le refuse de toute façon, mais le dire
        // dès l'étape 2 vaut mieux que de le découvrir cinq étapes plus loin.
        if (!d.contactIds.length)                               missing.push(this.translate.instant('AFFAIRES.wizard.shell.val.contact'));
        return missing.length ? this.translate.instant('AFFAIRES.wizard.shell.val.required_fields', { fields: missing.join(' · ') }) : null;
      }
      case 3: {
        if (!d.billingMode) return this.translate.instant('AFFAIRES.wizard.shell.val.select_mode_prev');
        switch (d.billingMode) {
          case 'FORFAIT':  return this.translate.instant('AFFAIRES.wizard.shell.val.forfait');
          case 'REGIE':    return this.translate.instant('AFFAIRES.wizard.shell.val.regie');
          case 'LIVRABLE': return this.translate.instant('AFFAIRES.wizard.shell.val.livrable');
          default:         return null;
        }
      }
      case 4: {
        const d4 = this.draft();
        if (!d4.responsables.length) return this.translate.instant('AFFAIRES.wizard.shell.val.resp_add');
        if (!d4.responsables.every(r => r.userId > 0 && (r.budgetAllocation ?? 0) > 0))
          return this.translate.instant('AFFAIRES.wizard.shell.val.resp_alloc');
        // Mêmes règles que canGoNext, dans le même ordre : sans ces deux cas, le bouton
        // restait bloqué sur le message générique « Veuillez compléter… », sans dire quoi.
        const noActivite = d4.responsables.filter(r => r.activiteId == null);
        if (noActivite.length) {
          return this.translate.instant('AFFAIRES.wizard.shell.val.resp_activite',
            { names: noActivite.map(r => r.userName || '?').join(', ') });
        }
        const seen = new Set<string>();
        const dup = d4.responsables.find(r => {
          const key = `${r.userId}|${r.activiteId}`;
          if (seen.has(key)) return true;
          seen.add(key);
          return false;
        });
        if (dup) {
          return this.translate.instant('AFFAIRES.wizard.shell.val.resp_duplicate',
            { name: dup.userName || '?', activite: dup.activiteLabel || '?' });
        }
        const total = d4.responsables.reduce((s, r) => s + (r.budgetAllocation ?? 0), 0);
        const budget = d4.budgetPrevisionnel ?? 0;
        return Math.abs(total - budget) >= 0.001
          ? this.translate.instant('AFFAIRES.wizard.shell.val.resp_total', { total: total.toLocaleString('fr-FR'), budget: budget.toLocaleString('fr-FR') })
          : null;
      }
      case 5:
        if (!d.dateDebutFacturation || !((d.dureeMois ?? 0) > 0))
          return this.translate.instant('AFFAIRES.wizard.shell.val.planning');
        return this.firstDueOutOfContract(d)
          ? this.translate.instant('AFFAIRES.wizard.shell.val.first_due_range', {
              start: this.formatIsoDate(d.dateDebutFacturation),
              end:   this.formatIsoDate(d.dateFinContractuelle),
            })
          : null;
      default:
        return null;
    }
  });

  canGoNext = computed(() => {
    if (this.isSaving()) return false;
    const d = this.draft();
    switch (this.currentStep()) {
      case 1:
        return true; // DOC360 step is optional

      case 2:
        return !!(
          d.paysId && d.clientId && d.clientKycDone && d.intitule?.trim() &&
          d.billingMode && d.budgetPrevisionnel && d.budgetPrevisionnel > 0 &&
          d.contractCurrency?.trim() && d.contactIds.length > 0 &&
          // RG-01 : case RAS cochée → taux obligatoire (0 < taux ≤ 100).
          (!d.rasClient || (d.rasTauxPct != null && d.rasTauxPct > 0 && d.rasTauxPct <= 100))
        );

      case 3: {
        // Validated in edit too, now that step 3 is saved there: the old bypass let an
        // incomplete repartition through, and nothing was persisted anyway.
        if (!d.billingMode) return false;
        switch (d.billingMode) {
          case 'FORFAIT':
            return d.repartitionTotal === 100 && d.repartitions.length > 0
                   && d.repartitions.every(r => r.repartitionTypeId > 0);
          case 'REGIE':
            return d.ressources.length > 0 && d.ressources.every(r => r.userId > 0 && r.rateAmount > 0);
          case 'LIVRABLE':
            return d.livrablesSaved === true;
          default:
            // Legacy mode (old JAL/RMB affaire): nothing to configure, saveStep3 skips it —
            // don't strand its edit on step 3.
            return !CONFIGURABLE_MODES.has(d.billingMode);
        }
      }

      case 4: {
        if (d.responsables.length === 0) return false;
        if (!d.responsables.every(r => r.userId > 0 && (r.budgetAllocation ?? 0) > 0)) return false;
        if (!d.responsables.every(r => r.activiteId != null)) return false;
        const pairs = d.responsables.map(r => `${r.userId}|${r.activiteId}`);
        if (new Set(pairs).size !== pairs.length) return false;
        const totalAlloc = d.responsables.reduce((s, r) => s + (r.budgetAllocation ?? 0), 0);
        const budget = d.budgetPrevisionnel ?? 0;
        return Math.abs(totalAlloc - budget) < 0.001;
      }

      case 5:
        return !!d.dateDebutFacturation && (d.dureeMois ?? 0) > 0 && !this.firstDueOutOfContract(d);

      case 6:
        return true; // recap — activate button enabled always

      default:
        return false;
    }
  });

  /** Première échéance hors de la période du contrat (avant le début de facturation ou
   *  après la fin contractuelle). Facultative : vide = rien à contrôler. Les dates sont
   *  des ISO yyyy-MM-dd, comparables comme chaînes. */
  private firstDueOutOfContract(d: AffaireDraftState): boolean {
    const first = d.datePremireEcheance;
    if (!first) return false;
    if (d.dateDebutFacturation && first < d.dateDebutFacturation) return true;
    if (d.dateFinContractuelle && first > d.dateFinContractuelle) return true;
    return false;
  }

  private formatIsoDate(iso?: string | null): string {
    if (!iso) return '—';
    const [y, m, day] = iso.split('-');
    return `${day}/${m}/${y}`;
  }

  goNext(): void {
    this.serverError.set(null);
    if (!this.canGoNext()) {
      this.serverError.set(this.stepValidationError() ?? this.translate.instant('AFFAIRES.wizard.shell.val.incomplete'));
      return;
    }
    switch (this.currentStep()) {
      case 1: this.currentStep.set(2); break;
      case 2: this.saveStep2(); break;
      case 3: this.saveStep3(); break;
      case 4: this.saveStep4(); break;
      case 5: this.saveStep5(); break;
      case 6: this.activateAffaire(); break;
    }
  }

  goPrev(): void {
    if (this.currentStep() > this.firstStep()) this.currentStep.update(s => s - 1);
  }

  ngOnInit(): void {
    const rawId = this.id();
    if (rawId) {
      this.editMode.set(true);
      this.loadExistingDraft(Number(rawId));
      return;
    }
    // Création : le pays du créateur est le cas de très loin le plus fréquent, donc il
    // est proposé d'emblée — l'étape reste modifiable tant que l'affaire n'existe pas.
    const paysId = this.userStore.user()?.paysId;
    if (paysId) this.draft.update(d => ({ ...d, paysId }));
  }

  private loadExistingDraft(id: number): void {
    this.isSaving.set(true);
    this.isLoading.set(true);
    forkJoin({
      draft:  this.wizardService.loadDraft(id) as Observable<any>,
      detail: this.affaireSvc.getAffaire(id),
    }).subscribe({
      next: ({ draft, detail }: { draft: any; detail: AffaireDetail }) => {
        this.draft.set(
          mapDraftToState(
            draft,
            detail.clientName ?? '',
            true   // KYC already validated at affaire creation
          )
        );
        this.resumeDraft.set(detail.statut === 'DRAFT');
        this.originalPaysId = detail.paysId ?? null;
        this.savedClientId  = this.draft().clientId ?? null;
        this.draftId.set(id);
        this.currentStep.set(2);
        // Une affaire déjà active a franchi toutes les étapes : le rail est entièrement
        // ouvert, on vient éditer une section précise et non re-dérouler l'assistant. Un
        // brouillon repris, lui, garde la progression pas à pas.
        if (detail.statut !== 'DRAFT') this.maxStepReached.set(this.wizardSteps().length);
        this.isSaving.set(false);
        this.isLoading.set(false);
      },
      error: () => {
        this.serverError.set(this.translate.instant('AFFAIRES.wizard.shell.err.load'));
        this.isSaving.set(false);
        this.isLoading.set(false);
      },
    });
  }

  // ── Step 2 — create draft ──────────────────────────────────────────────

  /** Message serveur lisible. Un refus de validation (400) arrive avec le détail
   *  générique « Validation failed » et les vrais messages rangés champ par champ dans
   *  `errors` : ce sont eux qu'on affiche (ex. « La référence ne peut pas dépasser
   *  30 caractères. »). */
  private serverMessage(err: any, fallbackKey: string): string {
    const fieldErrors = err?.error?.errors;
    if (fieldErrors && typeof fieldErrors === 'object') {
      const msgs = Object.values(fieldErrors).filter((m): m is string => typeof m === 'string' && !!m.trim());
      if (msgs.length) return msgs.join(' ');
    }
    return err?.error?.rule ?? err?.error?.detail ?? err?.error?.message ?? this.translate.instant(fallbackKey);
  }

  private saveStep2(): void {
    // Modification, OU création dont le brouillon existe déjà (retour à l'étape 2 puis
    // « Suivant ») : les infos générales sont réenregistrées AVANT les contacts. Sans
    // cela, un client changé au retour n'était jamais envoyé — l'affaire gardait l'ancien
    // client et le serveur refusait les contacts du nouveau (422 sur config/contacts).
    if (this.editMode() || this.draftId()) {
      const d = this.draft();
      const id = this.draftId()!;
      this.isSaving.set(true);
      // Bascule de l'entité propriétaire d'abord (route dédiée, garde anti-collision de
      // référence côté serveur) : la devise et les listes suivent l'entité, l'enregistrement
      // des infos générales doit donc partir sur la nouvelle. Affaire active seulement : un
      // brouillon repris change de pays par updateInfo, avec sa référence dans le même
      // appel (la route admin garde l'ancienne référence et la heurte dans la nouvelle
      // entité, ex. AFF-2026-0016 qui existe des deux côtés).
      const ownerChanged = this.editMode() && !this.resumeDraft() && this.canChangeOwner
        && !!d.paysId && d.paysId !== this.originalPaysId;
      // Proposition de l'étape 2 gardée telle quelle (prochain numéro libre de la nouvelle
      // entité) : c'est le serveur qui attribue le numéro définitif — il a pu avancer
      // depuis l'aperçu. Une référence retouchée part telle quelle, avec le contrôle de doublon.
      const keepProposal = !!d.autoReference && d.reference === d.autoReference;
      const owner$: Observable<unknown> = ownerChanged
        ? this.affaireSvc.changeOwnerEntity(id, d.paysId, {
            renumber:  keepProposal,
            reference: keepProposal || d.doc360ServerReference ? null : (d.reference?.trim() || null),
          })
        : of(null);
      // Client changé : le serveur refuse le changement tant que des contacts de l'ancien
      // client sont rattachés (FK composite affaire/client) — on les détache d'abord, la
      // nouvelle sélection est rattachée juste après l'enregistrement des infos.
      const clientChanged = !!d.clientId && d.clientId !== this.savedClientId;
      owner$.pipe(
        switchMap(() => clientChanged
          ? this.wizardService.configureContacts(id, { contacts: [] })
          : of(null)),
        switchMap(() => {
          if (ownerChanged) this.originalPaysId = d.paysId;
          return this.wizardService.updateInfo(id, {
            intitule:           d.intitule.trim(),
            clientId:           d.clientId!,
            notes:              d.notes ?? null,
            doc360Ref:          d.doc360ServerReference ?? null,
            erpReference:       d.erpReference ?? null,
            contractCurrency:   d.contractCurrency,
            billingPeriod:      d.billingPeriod,
            budgetPrevisionnel: d.budgetPrevisionnel ?? null,
            billingMode:        d.billingMode ?? null,
            // Retenue à la source (V164) : toujours envoyée, décochée = taux effacé (RG-05).
            rasClient:          !!d.rasClient,
            rasTauxPct:         d.rasClient ? (d.rasTauxPct ?? null) : null,
            // Référence et pays n'étaient jamais renvoyés après la création : une
            // correction au retour sur l'étape 2 (ou en modification) se perdait sans
            // message. Le pays ne part qu'en création : en modification, il passe par la
            // route admin ci-dessus (le serveur le refuse hors brouillon).
            // Référence vide quand la route admin vient de la poser (ownerChanged) ou quand
            // la proposition est gardée : pays changé + vide = prochain numéro libre.
            reference:          d.doc360ServerReference || ownerChanged || keepProposal
                                  ? null : (d.reference?.trim() || null),
            paysId:             (!this.editMode() || this.resumeDraft()) && d.paysId ? d.paysId : null,
          });
        }),
        // Les contacts suivent l'info générale : le client peut avoir changé dans le
        // même « Suivant », et le serveur refuse un contact qui n'appartient pas au
        // client de l'affaire — l'ordre n'est donc pas indifférent.
        switchMap((saved: any) => {
          this.savedClientId = d.clientId ?? null;
          // Le serveur a le dernier mot (référence vidée = gardée, pays hors brouillon
          // ignoré) : l'écran reflète ce qui est réellement enregistré.
          if (saved) {
            this.draft.update(prev => ({
              ...prev,
              reference: saved.reference ?? prev.reference,
              paysId:    saved.paysId    ?? prev.paysId,
              autoReference: undefined,
            }));
            if (saved.paysId) this.originalPaysId = saved.paysId;
          }
          return this.saveContacts$(this.draftId()!);
        }),
      ).subscribe({
        next: () => { this.isSaving.set(false); this.currentStep.set(3); },
        error: err => {
          this.isSaving.set(false);
          this.serverError.set(this.serverMessage(err, 'AFFAIRES.wizard.shell.err.update'));
        },
      });
      return;
    }
    this.isSaving.set(true);
    const d = this.draft();
    this.wizardService.createDraft({
      refId:                 this.userStore.user()?.userId,
      paysId:                d.paysId || null,
      clientId:              d.clientId,
      intitule:              d.intitule.trim(),
      reference:             d.reference?.trim()    || null,
      notes:                 d.notes?.trim()        || null,
      doc360Ref:             d.doc360Ref?.trim()    || null,
      doc360ServerReference: d.doc360ServerReference || null,
      // Le DOC360 lié est prioritaire (rapprochement automatique) ; la saisie manuelle
      // ne sert que si l'affaire n'est pas liée à un projet DOC360.
      erpReference:          d.doc360ErpReference?.trim() || d.erpReference?.trim() || null,
      origin:                d.origin || null,
      // LIVRABLE part enfin sous son propre code : le backend le refusait (regex du
      // DTO limitée à AV|JAL|TM|CP|RMB), d'où l'ancien détour par JAL.
      billingMode:           d.billingMode || null,
      budgetPrevisionnel:    d.budgetPrevisionnel   ?? null,
      rasClient:             !!d.rasClient,
      rasTauxPct:            d.rasClient ? (d.rasTauxPct ?? null) : null,
      contractCurrency:      d.contractCurrency     || 'EUR',
      billingPeriod:         d.billingPeriod        || 'MONTHLY',
      // Les contacts partent AVEC l'affaire, en UN appel : le destinataire des factures
      // est mis en tête, parce que le serveur marque `is_billing` sur le premier de la
      // liste (voir AffaireContactService#attachContacts). Enchaîner un PATCH pour
      // poser le drapeau serait un aller-retour de plus pour le même résultat.
      contactIds:            this.orderedContactIds(),
    }).subscribe({
      next: result => {
        this.draftId.set(result['id'] as number);
        this.savedClientId = d.clientId ?? null;
        this.originalPaysId = (result['paysId'] as number) ?? d.paysId ?? null;
        this.draft.update(prev => ({
          ...prev,
          id:                 result['id']                 as number,
          // Le serveur a le dernier mot sur le pays : si le champ est resté vide il
          // le déduit du créateur, et l'étape doit refléter ce qui a été enregistré.
          paysId:             result['paysId']             as number  ?? prev.paysId,
          // Référence générée par le serveur quand le champ est resté vide : affichée au
          // retour sur l'étape 2, pour qu'on corrige la vraie et non un champ vide.
          reference:          result['reference']          as string  ?? prev.reference,
          contractAmount:     result['contractAmount']     as number  ?? undefined,
          budgetPrevisionnel: result['budgetPrevisionnel'] as number  ?? prev.budgetPrevisionnel,
        }));
        this.isSaving.set(false);
        this.currentStep.set(3);
      },
      error: err => {
        this.isSaving.set(false);
        this.serverError.set(this.serverMessage(err, 'AFFAIRES.wizard.shell.err.create'));
      },
    });
  }

  /**
   * Le destinataire des factures en tête de liste. Sert la création, où le serveur
   * marque `is_billing` sur le premier contact reçu.
   */
  private orderedContactIds(): number[] {
    const d = this.draft();
    const billing = d.billingContactId;
    if (!billing || !d.contactIds.includes(billing)) return [...d.contactIds];
    return [billing, ...d.contactIds.filter(id => id !== billing)];
  }

  /**
   * Rejoue la sélection de contacts sur une affaire qui existe déjà — remplacement
   * complet, comme les responsables à l'étape 4.
   *
   * Aucun contact désigné pour la facturation : on laisse le serveur promouvoir le
   * premier, plutôt que d'activer une affaire dont aucune facture n'a de destinataire.
   */
  private saveContacts$(affaireId: number): Observable<unknown> {
    const d = this.draft();
    const billing = d.billingContactId;
    return this.wizardService.configureContacts(affaireId, {
      contacts: d.contactIds.map(id => ({ contactId: id, isBilling: id === billing })),
    });
  }

  // ── Step 3 — configure billing ────────────────────────────────────────

  private saveStep3(): void {
    // Every case persists, an active affaire included. Activation locks the MODE, not its
    // configuration: this used to skip the call on an active affaire, so the repartition or
    // the ressources chosen on the edit page were silently dropped (the backend accepted
    // DRAFT only — it now accepts any affaire that is not closed or archived).
    const id   = this.draftId()!;
    const d    = this.draft();
    const mode = d.billingMode!;

    // LIVRABLE: livrables already saved directly by the component — just advance.
    // Idem pour un mode qui n'a plus d'endpoint de configuration (brouillon 'JAL'
    // d'avant le passage à LIVRABLE) : rien à enregistrer, on laisse l'utilisateur
    // finir son brouillon plutôt que de le bloquer sur une étape sans issue.
    if (mode === 'LIVRABLE' || !CONFIGURABLE_MODES.has(mode)) {
      this.currentStep.set(4);
      return;
    }

    this.isSaving.set(true);

    const save$: Observable<unknown> = (() => {
      switch (mode) {
        case 'FORFAIT':
          return this.wizardService.configureAV(id, {
            items: d.repartitions.map(r => ({
              repartitionTypeId: r.repartitionTypeId,
              percentage: r.percentage,
            })),
          });
        case 'REGIE':
          return this.wizardService.configureTM(id, {
            ressources: d.ressources.map(r => ({
              userId: r.userId,
              rateType: r.rateType, rateAmount: r.rateAmount,
              rateCurrency: r.rateCurrency, costAmount: r.costAmount ?? null,
            })),
          });
      }
    })();

    save$.subscribe({
      next: () => {
        this.isSaving.set(false);
        if (mode === 'REGIE') {
          this.writeBackMissingEmployeeCosts(d);
        }
        this.currentStep.set(4);
      },
      error: err => {
        this.isSaving.set(false);
        this.serverError.set(this.apiError(err, 'AFFAIRES.wizard.shell.err.config'));
      },
    });
  }

  /** Fire-and-forget: for every T&M collaborator that had no employee_costs row (flagged
   * costDataMissing during the wizard) and a valid manually-entered cost, persist it as
   * their new reference cost. Never blocks or fails the wizard step — this is a best-effort
   * side-effect, not something the user waits on. Reads r.userEmail (cached by
   * wizard-step-tm.component.ts's onUserChange the moment the collaborator was selected)
   * rather than re-resolving it from a second, independently-fetchable user list — that
   * second list could silently fail to load and skip every write-back with no signal to
   * anyone; the cached field can't go stale or come back empty this way. */
  private writeBackMissingEmployeeCosts(d: AffaireDraftState): void {
    for (const r of d.ressources) {
      if (!r.costDataMissing || r.costAmount == null || !r.userEmail) continue;
      this.employeeCostSvc.recordManualEntry({
        employeeEmail: r.userEmail,
        basicCost: r.costAmount,
      }).subscribe({ error: () => { /* best-effort — a failed write-back should never block wizard progress */ } });
    }
  }

  // ── Step 4 — configure responsables & budget ──────────────────────────

  private saveStep4(): void {
    const id = this.draftId()!;
    const d  = this.draft();
    this.isSaving.set(true);
    this.wizardService.configureResponsables(id, {
      responsables: d.responsables.map(r => ({
        userId:           r.userId,
        role:             r.role ?? null,
        budgetAllocation: r.budgetAllocation ?? 0,
        activiteId:       r.activiteId,
        disciplineId:     r.disciplineId,
        disciplineLabel:  r.disciplineLabel ?? null,
      })),
      budgetPrevisionnel: d.budgetPrevisionnel ?? null,
    }).subscribe({
      next: () => { this.isSaving.set(false); this.currentStep.set(5); },
      error: err => {
        this.isSaving.set(false);
        this.serverError.set(this.apiError(err, 'AFFAIRES.wizard.shell.err.config'));
      },
    });
  }

  // ── Step 5 — configure planning ───────────────────────────────────────

  private saveStep5(): void {
    const id = this.draftId()!;
    const d  = this.draft();
    this.isSaving.set(true);
    this.wizardService.configurePlanning(id, {
      dateDebutFacturation:  d.dateDebutFacturation,
      dureeMois:             d.dureeMois ?? null,
      // Dérivée de (début + durée) côté formulaire, mais transmise quand même : le
      // serveur la recalcule et la stocke, le client n'est pas la source de vérité.
      dateFinContractuelle:  d.dateFinContractuelle ?? null,
      datePremireEcheance:   d.datePremireEcheance  ?? null,
    }).subscribe({
      next: () => { this.isSaving.set(false); this.currentStep.set(6); },
      error: err => {
        this.isSaving.set(false);
        this.serverError.set(this.apiError(err, 'AFFAIRES.wizard.shell.err.config'));
      },
    });
  }

  // ── Step 6 — activate ─────────────────────────────────────────────────

  private activateAffaire(): void {
    // Pure edit of an already-active affaire → just persist & return to detail.
    if (this.editMode() && !this.resumeDraft()) {
      // edit → affaires/:id/edit → '../..' → affaires/ → then detail id
      this.router.navigate(['../..', this.draftId()], { relativeTo: this.activatedRoute });
      return;
    }
    // New affaire OR resuming a DRAFT → validate & activate.
    this.isSaving.set(true);
    this.wizardService.validateAndActivate(this.draftId()!).subscribe({
      next: affaire => {
        // new → affaires/new → '..' ; resume → affaires/:id/edit → '../..'
        const target = this.editMode() ? ['../..', affaire['id']] : ['..', affaire['id']];
        this.router.navigate(target, { relativeTo: this.activatedRoute });
      },
      error: err => {
        this.isSaving.set(false);
        this.serverError.set(this.apiError(err, 'AFFAIRES.wizard.shell.err.activate'));
      },
    });
  }

  cancelWizard(): void {
    this.router.navigate(this.cancelRoute(), { relativeTo: this.activatedRoute });
  }

  /** Reads the RFC-7807 `detail` from a facturation-service error (falls back to message). */
  private apiError(err: unknown, fallbackKey: string): string {
    const fallback = this.translate.instant(fallbackKey);
    // `rule` is the business-rule violation surfaced by the TM/livrable backend;
    // detail/message are the generic fallbacks.
    const e = err as { error?: { rule?: string; detail?: string; message?: string } };
    return e?.error?.rule ?? e?.error?.detail ?? e?.error?.message ?? fallback;
  }

  onDraftChange(updated: AffaireDraftState): void {
    this.draft.set(updated);
    this.serverError.set(null); // clear API error when user edits — forces re-validation before retry
  }

  readonly cardTitle = computed(() => { this.translate.currentLang(); return this.translate.instant('AFFAIRES.wizard.shell.card.t' + this.shownStep()); });
  readonly cardSub   = computed(() => { this.translate.currentLang(); return this.translate.instant('AFFAIRES.wizard.shell.card.s' + this.shownStep()); });
  readonly cardIcon  = computed(() => STEP_ICONS[this.shownStep() - 1]);

  /**
   * Le nom du mode dans le résumé. Une seule clé par code (`…shell.mode.AV`), donc
   * un mode ajouté demain n'a plus à être branché ici — et un mode hérité qui n'est
   * plus proposé (RMB, ou un vieux JAL) garde quand même un libellé lisible.
   */
  billingModeLabel(): string {
    const mode = this.draft().billingMode;
    if (!mode) return this.translate.instant('AFFAIRES.wizard.shell.mode.none');
    const key   = `AFFAIRES.wizard.shell.mode.${mode}`;
    const label = this.translate.instant(key);
    return label === key ? mode : label;
  }

  formatBudget(): string {
    const d = this.draft();
    if (!d.budgetPrevisionnel) return this.translate.instant('AFFAIRES.wizard.shell.dash');
    const digits = currencyFractionDigits(d.contractCurrency);
    return d.budgetPrevisionnel.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
      + ' ' + (d.contractCurrency ?? 'EUR');
  }
}
