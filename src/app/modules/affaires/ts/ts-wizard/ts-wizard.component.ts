import { Component, OnInit, computed, effect, inject, input, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, forkJoin, of } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, ButtonOptions, CardComponent, PageComponent, PageHeaderComponent,
  StepperComponent, StepperConfig, StepperStep,
} from '@khalilrebhiitec/daf360';
import type { BreadcrumbItem, PageHeaderBadge } from '@khalilrebhiitec/daf360';

import { AffaireService } from '../../affaire.service';
import { AffaireWizardService } from '../../affaire-wizard.service';
import { AffaireDraftState, mapDraftToState } from '../../affaire-wizard.model';
import { AffaireDetail, CreateTsRequest, PaysRefDto, TsDto } from '../../affaire.model';
import { EmployeeCostService } from '../../../cost/employee-costs/employee-cost.service';
import { currencyFractionDigits } from '../../../../shared/currency-decimals.util';
import { WizardStepBillingComponent } from '../../wizard/steps/wizard-step-billing.component';
import { WizardStepResponsablesComponent } from '../../wizard/steps/wizard-step-responsables.component';
import { WizardStepPlanningComponent } from '../../wizard/steps/wizard-step-planning.component';
import { WizardStepRecapComponent } from '../../wizard/steps/wizard-step-recap.component';
import { TsExtras, TsWizardStepInfoComponent } from './ts-wizard-step-info.component';

const STEP_ICONS = ['post_add', 'receipt_long', 'group', 'calendar_month', 'fact_check'];

/**
 * Page « Nouveau TS » / « Modifier le TS » (`affaires/:id/ts/new`, `affaires/:id/ts/:tsId/edit`).
 *
 * Un TS est une sous-affaire : il se crée avec les MÊMES étapes qu'une affaire, sur une page
 * à lui et non plus dans une modale — infos du TS et mode (FORFAIT / REGIE), facturation,
 * responsables, planning, récapitulatif. Les étapes 2 à 5 sont les composants de l'assistant
 * affaire, nourris d'un `AffaireDraftState` construit sur l'affaire parente : client, pays,
 * contacts et référentiel de répartition en viennent ; `draft.id` est l'id du PARENT, pour
 * que l'étape régie calcule les taux et les heures sur l'affaire parente.
 *
 * Différence assumée avec l'assistant affaire : un TS n'a pas de brouillon. Rien n'est écrit
 * avant la dernière étape ; « Créer le TS » envoie tout en une fois et le serveur revérifie
 * chaque règle (TsConfigService). Abandonner la page ne laisse donc aucun TS à moitié créé.
 *
 * Ce qui suit la création ne change pas : validations technique puis commerciale depuis
 * l'onglet TS, puis déclarations d'avancement dans l'onglet TS WIP.
 */
@Component({
  selector: 'app-ts-wizard',
  standalone: true,
  imports: [
    TranslatePipe,
    PageComponent, PageHeaderComponent, StepperComponent, ButtonComponent, CardComponent,
    TsWizardStepInfoComponent,
    WizardStepBillingComponent, WizardStepResponsablesComponent,
    WizardStepPlanningComponent, WizardStepRecapComponent,
  ],
  templateUrl: './ts-wizard.component.html',
  styleUrls: ['../../wizard/affaire-wizard.component.scss', './ts-wizard.component.scss'],
})
export class TsWizardComponent implements OnInit {

  private readonly router         = inject(Router);
  private readonly route          = inject(ActivatedRoute);
  private readonly affaireSvc     = inject(AffaireService);
  private readonly wizardSvc      = inject(AffaireWizardService);
  private readonly translate      = inject(TranslateService);
  private readonly employeeCostSvc = inject(EmployeeCostService);

  /** `:id` — l'affaire parente. */
  readonly id   = input<string>();
  /** `:tsId` — présent en modification. */
  readonly tsId = input<string>();

  readonly editMode = computed(() => !!this.tsId());

  readonly parent     = signal<AffaireDetail | null>(null);
  readonly editedTs   = signal<TsDto | null>(null);
  readonly isLoading  = signal(true);
  readonly isSaving   = signal(false);
  readonly serverError = signal<string | null>(null);
  /** Non nul quand le TS ne peut pas (ou plus) être enregistré : statut, affaire non active. */
  readonly blockedReason = signal<string | null>(null);
  /** Erreurs « requis » de l'étape 1, après une première tentative de « Suivant ». */
  readonly showInfoErrors = signal(false);

  readonly currentStep    = signal(1);
  readonly maxStepReached = signal(1);

  readonly draft  = signal<AffaireDraftState>({
    paysId: 0, intitule: '', contractCurrency: 'EUR', billingPeriod: 'MONTHLY',
    responsables: [], contactIds: [], repartitions: [], repartitionTotal: 0,
    jalons: [], jalonTotal: 0, ressources: [], eligibleCostCategoryIds: [], eligibleExpenseCategoryIds: [],
  });
  readonly extras = signal<TsExtras>({ perimetre: '', impactBudgetaire: '' });

  constructor() {
    effect(() => {
      const step = this.currentStep();
      if (step > this.maxStepReached()) this.maxStepReached.set(step);
    });
  }

  // ── Chargement ────────────────────────────────────────────────────────────

  private get parentId(): number { return Number(this.id()); }

  ngOnInit(): void {
    const tsId = this.tsId() ? Number(this.tsId()) : null;
    forkJoin({
      detail: this.affaireSvc.getAffaire(this.parentId),
      draft:  this.wizardSvc.loadDraft(this.parentId) as Observable<any>,
      pays:   this.affaireSvc.getPays(),
      ts:     tsId ? this.affaireSvc.getTsById(tsId) : of(null),
    }).subscribe({
      next: ({ detail, draft, pays, ts }) => {
        this.parent.set(detail);
        this.draft.set(this.baseDraft(detail, draft, pays, ts));
        if (ts) {
          this.editedTs.set(ts);
          this.extras.set({ perimetre: ts.perimetre ?? '', impactBudgetaire: ts.impactBudgetaire ?? '' });
          // Un TS existant a franchi toutes les étapes : le rail est entièrement ouvert.
          this.maxStepReached.set(this.wizardSteps().length);
          if (ts.statut !== 'CREATED') {
            this.blockedReason.set(this.translate.instant('AFFAIRES.ts.wizard.err.not_editable'));
          }
        } else if (detail.statut !== 'EN_COURS') {
          this.blockedReason.set(this.translate.instant('AFFAIRES.ts.wizard.err.parent_not_active'));
        }
        this.isLoading.set(false);
      },
      error: () => {
        this.serverError.set(this.translate.instant('AFFAIRES.ts.wizard.err.load'));
        this.isLoading.set(false);
      },
    });
  }

  /**
   * Le brouillon que les étapes affaire attendent, bâti sur l'affaire PARENTE (client, pays,
   * pays du client pour la répartition, contacts, DOC360 pour les disciplines) puis vidé de
   * tout ce qui appartient à l'affaire elle-même et rempli avec le TS en modification.
   */
  private baseDraft(detail: AffaireDetail, parentDraft: any, pays: PaysRefDto[], ts: TsDto | null): AffaireDraftState {
    const base = mapDraftToState(parentDraft, detail.clientName ?? '', true);
    this.parentPeriod.set({ from: base.dateDebutFacturation ?? detail.dateDebut, to: base.dateFinContractuelle ?? detail.dateFin });
    if (!ts) return this.inheritFromParent(base, pays);

    const c = ts.config ?? null;
    const repartitions = (c?.repartitions ?? []).map(r => ({
      repartitionTypeId: r.repartitionTypeId, percentage: Number(r.percentage), label: r.label ?? undefined,
    }));
    return {
      ...base,
      // L'id du PARENT : l'étape régie lit ses taux et heures travaillées sur l'affaire.
      id: this.parentId,
      paysLabel: pays.find(p => p.id === base.paysId)?.frenchLabel,
      reference: ts?.referenceTs ?? undefined,
      intitule: ts?.intitule ?? '',
      notes: ts?.description ?? '',
      billingMode: c?.billingMode,
      billingModeLocked: false,
      budgetPrevisionnel: ts ? Number(ts.montantEstime) : undefined,
      contractAmount: undefined,
      contractCurrency: ts?.devise || base.contractCurrency || detail.devise,
      repartitions,
      repartitionTotal: repartitions.reduce((s, r) => s + r.percentage, 0),
      jalons: [], jalonTotal: 0, livrablesSaved: undefined,
      ressources: (c?.ressources ?? []).map(r => ({
        userId: r.userId, userName: r.fullName ?? undefined, rateType: r.rateType,
        rateAmount: Number(r.rateAmount), rateCurrency: r.rateCurrency,
        costAmount: r.costAmount != null ? Number(r.costAmount) : undefined,
      })),
      eligibleCostCategoryIds: [], eligibleExpenseCategoryIds: [],
      responsables: (c?.responsables ?? []).map(r => ({
        userId: r.userId, userName: r.fullName ?? '', role: r.role ?? undefined,
        budgetAllocation: Number(r.budgetAllocation),
        activiteId: r.activiteId, activiteLabel: r.activiteLabel ?? undefined,
        disciplineId: r.disciplineId, disciplineLabel: r.disciplineLabel ?? undefined,
      })),
      dateDebutFacturation: c?.dateDebutFacturation ?? undefined,
      dureeMois:            c?.dureeMois ?? undefined,
      dateFinContractuelle: c?.dateFinContractuelle ?? undefined,
      datePremireEcheance:  c?.datePremiereEcheance ?? undefined,
    };
  }

  // ── Ce qu'un nouveau TS reprend de son affaire ────────────────────────────
  //
  // Un TS est une sous-affaire : même client, même équipe, mêmes taux négociés. Le partir
  // de listes vides obligeait à ressaisir l'équipe (responsables, activités, disciplines)
  // et les taux de l'affaire. Tout reste modifiable ; seule la liste du mode choisi part
  // au serveur.

  /** Période contractuelle de l'affaire parente — repère affiché à l'étape Planning. */
  readonly parentPeriod = signal<{ from: string | null | undefined; to: string | null | undefined }>({ from: null, to: null });

  /** Part de chaque responsable dans le budget de l'affaire, pour répartir le montant du TS. */
  private parentShares: number[] = [];

  /** Empreinte des responsables tels que posés automatiquement : tant qu'elle est intacte,
   *  l'utilisateur n'y a pas touché et un changement de montant les re-répartit. */
  private autoResponsablesKey: string | null = null;

  readonly inherited = signal({ repartitions: false, ressources: false, responsables: false });

  private inheritFromParent(base: AffaireDraftState, pays: PaysRefDto[]): AffaireDraftState {
    const parentBudget = base.budgetPrevisionnel ?? 0;
    const responsables = base.responsables.map(r => ({ ...r }));
    this.parentShares = responsables.map(r =>
      parentBudget > 0 ? (r.budgetAllocation ?? 0) / parentBudget : 1 / Math.max(1, responsables.length));
    // Le verrou de taux est celui des factures de l'AFFAIRE : il ne vaut pas pour un TS.
    const ressources = base.ressources.map(r => ({ ...r, rateLocked: false }));
    this.inherited.set({
      repartitions: base.repartitions.length > 0,
      ressources:   ressources.length > 0,
      responsables: responsables.length > 0,
    });
    const draft: AffaireDraftState = {
      ...base,
      id: this.parentId,
      paysLabel: pays.find(p => p.id === base.paysId)?.frenchLabel,
      reference: undefined,
      intitule: '',
      notes: '',
      billingMode: undefined,
      billingModeLocked: false,
      budgetPrevisionnel: undefined,
      contractAmount: undefined,
      repartitions: base.repartitions.map(r => ({ ...r })),
      repartitionTotal: base.repartitions.reduce((s, r) => s + r.percentage, 0),
      jalons: [], jalonTotal: 0, livrablesSaved: undefined,
      ressources,
      eligibleCostCategoryIds: [], eligibleExpenseCategoryIds: [],
      // Montants posés au passage de l'étape 1, quand le montant du TS est connu.
      responsables: responsables.map(r => ({ ...r, budgetAllocation: undefined })),
      dateDebutFacturation: undefined, dureeMois: undefined,
      dateFinContractuelle: undefined, datePremireEcheance: undefined,
    };
    this.autoResponsablesKey = this.responsablesKey(draft);
    return draft;
  }

  private responsablesKey(d: AffaireDraftState): string {
    return JSON.stringify(d.responsables.map(r => [r.userId, r.activiteId, r.disciplineLabel ?? null, r.budgetAllocation ?? null]));
  }

  /**
   * Montant du TS × part de chaque responsable sur l'affaire, arrondi au millième ; le
   * dernier prend le reste pour que le total tombe juste. Seulement si l'utilisateur n'a pas
   * déjà modifié les responsables.
   */
  private spreadInheritedResponsables(): void {
    const d = this.draft();
    const amount = d.budgetPrevisionnel ?? 0;
    if (this.editMode() || amount <= 0 || !d.responsables.length) return;
    if (this.autoResponsablesKey === null || this.responsablesKey(d) !== this.autoResponsablesKey) return;
    if (d.responsables.length !== this.parentShares.length) return;
    let allocated = 0;
    const last = d.responsables.length - 1;
    const responsables = d.responsables.map((r, i) => {
      const value = i === last
        ? +(amount - allocated).toFixed(3)
        : Math.round(amount * this.parentShares[i] * 1000) / 1000;
      allocated += value;
      return { ...r, budgetAllocation: value };
    });
    const next = { ...d, responsables };
    this.draft.set(next);
    this.autoResponsablesKey = this.responsablesKey(next);
  }

  // ── Étapes ────────────────────────────────────────────────────────────────

  readonly wizardSteps = computed<StepperStep[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { title: t('AFFAIRES.ts.wizard.step.infos') },
      { title: t('AFFAIRES.wizard.shell.step.facturation') },
      { title: t('AFFAIRES.wizard.shell.step.responsables') },
      { title: t('AFFAIRES.wizard.shell.step.planning') },
      { title: t('AFFAIRES.wizard.shell.step.recap') },
    ];
  });

  private readonly reachedStep = computed(() => Math.max(this.maxStepReached(), this.currentStep()));

  readonly stepperSteps = computed<StepperStep[]>(() => this.wizardSteps().map((s, i) => ({
    ...s,
    completed: i + 1 < this.reachedStep(),
    disabled:  i + 1 > this.reachedStep(),
  })));

  readonly stepperConfig = computed((): StepperConfig => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      nextLabel:   t('AFFAIRES.wizard.shell.next'),
      prevLabel:   t('AFFAIRES.wizard.shell.prev'),
      cancelLabel: t('AFFAIRES.wizard.shell.cancel'),
      finishLabel: t(this.editMode() ? 'AFFAIRES.ts.form.save' : 'AFFAIRES.ts.form.create'),
      showCancel:  true,
      chrome: 'header-only',
      labelDensity: 'quiet',
      clickableSteps: true,
      stepperLabel: t('AFFAIRES.wizard.shell.progression'),
    };
  });

  readonly nextButtonOptions = computed<ButtonOptions>(() => {
    const last = this.currentStep() === this.wizardSteps().length;
    return {
      variant:  'teal',
      pill:     true,
      label:    last ? this.stepperConfig().finishLabel : this.stepperConfig().nextLabel,
      iconEnd:  last ? 'check' : 'arrow_forward',
      loading:  this.isSaving(),
      disabled: this.isSaving() || this.isLoading() || (last && !!this.blockedReason()),
    };
  });

  onStepClick(index: number): void {
    const target = index + 1;
    if (target !== this.currentStep() && target <= this.maxStepReached()) {
      if (this.currentStep() === 1) this.spreadInheritedResponsables();
      this.serverError.set(null);
      this.currentStep.set(target);
    }
  }

  readonly cardTitle = computed(() => { this.translate.currentLang(); return this.translate.instant('AFFAIRES.ts.wizard.card.t' + this.currentStep()); });
  readonly cardSub   = computed(() => { this.translate.currentLang(); return this.translate.instant('AFFAIRES.ts.wizard.card.s' + this.currentStep()); });
  readonly cardIcon  = computed(() => STEP_ICONS[this.currentStep() - 1]);

  // ── Validation par étape (mêmes règles que l'assistant affaire) ───────────

  readonly stepValidationError = computed((): string | null => {
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const d = this.draft();
    switch (this.currentStep()) {
      case 1: {
        const missing: string[] = [];
        if (!d.intitule?.trim())                                  missing.push(t('AFFAIRES.wizard.shell.val.intitule'));
        if (d.billingMode !== 'FORFAIT' && d.billingMode !== 'REGIE') missing.push(t('AFFAIRES.wizard.shell.val.billing_mode'));
        if (!d.budgetPrevisionnel || d.budgetPrevisionnel <= 0)   missing.push(t('AFFAIRES.ts.wizard.val.amount'));
        if (!d.contractCurrency?.trim())                          missing.push(t('AFFAIRES.wizard.shell.val.currency'));
        return missing.length ? t('AFFAIRES.wizard.shell.val.required_fields', { fields: missing.join(' · ') }) : null;
      }
      case 2:
        if (d.billingMode === 'FORFAIT' && !this.billingValid(d)) return t('AFFAIRES.wizard.shell.val.forfait');
        if (d.billingMode === 'REGIE'   && !this.billingValid(d)) return t('AFFAIRES.wizard.shell.val.regie');
        return null;
      case 3: {
        if (!d.responsables.length) return t('AFFAIRES.wizard.shell.val.resp_add');
        if (!d.responsables.every(r => r.userId > 0 && (r.budgetAllocation ?? 0) > 0))
          return t('AFFAIRES.wizard.shell.val.resp_alloc');
        const noActivite = d.responsables.filter(r => r.activiteId == null);
        if (noActivite.length) {
          return t('AFFAIRES.wizard.shell.val.resp_activite', { names: noActivite.map(r => r.userName || '?').join(', ') });
        }
        const seen = new Set<string>();
        const dup = d.responsables.find(r => {
          const key = `${r.userId}|${r.activiteId}`;
          if (seen.has(key)) return true;
          seen.add(key);
          return false;
        });
        if (dup) return t('AFFAIRES.wizard.shell.val.resp_duplicate', { name: dup.userName || '?', activite: dup.activiteLabel || '?' });
        const total = d.responsables.reduce((s, r) => s + (r.budgetAllocation ?? 0), 0);
        const budget = d.budgetPrevisionnel ?? 0;
        return Math.abs(total - budget) >= 0.001
          ? t('AFFAIRES.ts.wizard.val.resp_total', { total: total.toLocaleString('fr-FR'), amount: budget.toLocaleString('fr-FR') })
          : null;
      }
      case 4:
        if (!d.dateDebutFacturation || !((d.dureeMois ?? 0) > 0)) return t('AFFAIRES.wizard.shell.val.planning');
        return this.firstDueOutOfContract(d)
          ? t('AFFAIRES.wizard.shell.val.first_due_range', {
              start: this.formatIsoDate(d.dateDebutFacturation), end: this.formatIsoDate(d.dateFinContractuelle) })
          : null;
      default:
        return null;
    }
  });

  readonly canGoNext = computed(() => !this.isSaving() && this.stepValidationError() === null);

  private billingValid(d: AffaireDraftState): boolean {
    if (d.billingMode === 'FORFAIT') {
      return d.repartitions.length > 0 && Math.abs(d.repartitionTotal - 100) < 0.0001
        && d.repartitions.every(r => r.repartitionTypeId > 0);
    }
    return d.ressources.length > 0 && d.ressources.every(r => r.userId > 0 && r.rateAmount > 0);
  }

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

  // ── Navigation ────────────────────────────────────────────────────────────

  goNext(): void {
    this.serverError.set(null);
    if (this.currentStep() === 1) this.showInfoErrors.set(true);
    if (!this.canGoNext()) {
      this.serverError.set(this.stepValidationError() ?? this.translate.instant('AFFAIRES.wizard.shell.val.incomplete'));
      return;
    }
    if (this.currentStep() === 1) this.spreadInheritedResponsables();
    if (this.currentStep() < this.wizardSteps().length) {
      this.currentStep.update(s => s + 1);
      return;
    }
    this.submit();
  }

  goPrev(): void {
    if (this.currentStep() > 1) this.currentStep.update(s => s - 1);
  }

  /** Retour à la fiche de l'affaire parente, sur l'onglet TS (`?tab=` porte l'onglet actif). */
  backToParent(): void {
    this.router.navigate(this.parentLink(), { relativeTo: this.route, queryParams: { tab: 'ts' } });
  }

  /** `affaires/:id/ts/new` → `../..` ; `affaires/:id/ts/:tsId/edit` → `../../..`. */
  private parentLink(): string[] { return [this.editMode() ? '../../..' : '../..']; }

  // ── Enregistrement ────────────────────────────────────────────────────────

  /** Toutes les étapes en une requête : le TS n'existe qu'une fois complet. */
  private submit(): void {
    if (this.blockedReason()) { this.serverError.set(this.blockedReason()); return; }
    const d = this.draft();
    const x = this.extras();
    const forfait = d.billingMode === 'FORFAIT';
    const dto: CreateTsRequest = {
      intitule:         d.intitule.trim(),
      montantEstime:    Number(d.budgetPrevisionnel),
      devise:           d.contractCurrency,
      perimetre:        x.perimetre.trim()        || null,
      impactBudgetaire: x.impactBudgetaire.trim() || null,
      description:      d.notes?.trim()           || null,
      config: {
        billingMode: forfait ? 'FORFAIT' : 'REGIE',
        repartitions: forfait
          ? d.repartitions.map(r => ({ repartitionTypeId: r.repartitionTypeId, percentage: r.percentage }))
          : [],
        ressources: forfait ? [] : d.ressources.map(r => ({
          userId: r.userId, rateType: r.rateType, rateAmount: r.rateAmount,
          rateCurrency: r.rateCurrency, costAmount: r.costAmount ?? null,
        })),
        responsables: d.responsables.map(r => ({
          userId: r.userId, role: r.role ?? null, budgetAllocation: r.budgetAllocation ?? 0,
          activiteId: r.activiteId, disciplineId: r.disciplineId, disciplineLabel: r.disciplineLabel ?? null,
        })),
        planning: {
          dateDebutFacturation: d.dateDebutFacturation!,
          dureeMois:            d.dureeMois!,
          dateFinContractuelle: d.dateFinContractuelle ?? null,
          datePremireEcheance:  d.datePremireEcheance  ?? null,
        },
      },
    };

    const edited = this.editedTs();
    const call$ = edited ? this.affaireSvc.updateTS(edited.id, dto) : this.affaireSvc.createTS(this.parentId, dto);
    this.isSaving.set(true);
    call$.subscribe({
      next: () => {
        if (!forfait) this.writeBackMissingEmployeeCosts(d);
        this.backToParent();
      },
      error: err => {
        this.isSaving.set(false);
        this.serverError.set(this.apiError(err, edited ? 'AFFAIRES.ts.errors.update' : 'AFFAIRES.ts.errors.create'));
      },
    });
  }

  /** Comme l'assistant affaire : un coût saisi à la main pour un collaborateur sans coût de
   *  référence devient son coût de référence. Au mieux, sans jamais bloquer la page. */
  private writeBackMissingEmployeeCosts(d: AffaireDraftState): void {
    for (const r of d.ressources) {
      if (!r.costDataMissing || r.costAmount == null || !r.userEmail) continue;
      this.employeeCostSvc.recordManualEntry({ employeeEmail: r.userEmail, basicCost: r.costAmount })
        .subscribe({ error: () => { /* best-effort */ } });
    }
  }

  /** Message serveur lisible : `rule` porte le texte des refus métier (BusinessRuleException),
   *  `errors` les refus de validation champ par champ. */
  private apiError(err: any, fallbackKey: string): string {
    const fieldErrors = err?.error?.errors;
    if (fieldErrors && typeof fieldErrors === 'object') {
      const msgs = Object.values(fieldErrors).filter((m): m is string => typeof m === 'string' && !!m.trim());
      if (msgs.length) return msgs.join(' ');
    }
    return err?.error?.rule ?? err?.error?.detail ?? err?.error?.message ?? this.translate.instant(fallbackKey);
  }

  onDraftChange(updated: AffaireDraftState): void {
    this.draft.set(updated);
    this.serverError.set(null);
  }

  onExtrasChange(updated: TsExtras): void {
    this.extras.set(updated);
  }

  // ── En-tête ───────────────────────────────────────────────────────────────

  readonly pageTitle = computed(() => {
    this.translate.currentLang();
    const ts = this.editedTs();
    return ts
      ? `${this.translate.instant('AFFAIRES.ts.form.edit_title')} — ${ts.referenceTs}`
      : this.translate.instant('AFFAIRES.ts.form.title');
  });

  readonly pageSubtitle = computed(() => {
    const p = this.parent();
    return p ? `${p.reference} · ${p.intitule}` : '';
  });

  /** Le TS en cours de saisie, en pastilles : affaire parente, client, mode, montant. */
  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    this.translate.currentLang();
    const p = this.parent();
    const d = this.draft();
    const badges: PageHeaderBadge[] = [];
    if (p)            badges.push({ label: p.reference, icon: 'account_tree', variant: 'neutral' });
    if (d.clientName) badges.push({ label: d.clientName, icon: 'business', variant: 'neutral' });
    if (d.billingMode) {
      badges.push({ label: this.translate.instant(`AFFAIRES.wizard.shell.mode.${d.billingMode}`), icon: 'receipt_long', variant: 'teal' });
    }
    if (d.budgetPrevisionnel) {
      const digits = currencyFractionDigits(d.contractCurrency);
      badges.push({
        label: d.budgetPrevisionnel.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
          + ' ' + d.contractCurrency,
        icon: 'payments', variant: 'secondary',
      });
    }
    return badges;
  });

  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();
    const up = this.parentLink()[0];
    return [
      { label: this.translate.instant('AFFAIRES.wizard.shell.breadcrumb_affaires'), link: [`${up}/..`] },
      { label: this.parent()?.reference ?? '…', link: [up], queryParams: { tab: 'ts' } },
      { label: this.editMode()
          ? this.editedTs()?.referenceTs ?? '…'
          : this.translate.instant('AFFAIRES.ts.form.title') },
    ];
  });

  /**
   * Repère « hérité de l'affaire » affiché en tête de chaque étape : ce qui vient du parent,
   * ou ce que le parent donne comme référence (sa période). Null = rien à dire.
   */
  readonly inheritedNote = computed((): string | null => {
    this.translate.currentLang();
    const p = this.parent();
    if (!p) return null;
    const t = (k: string, params?: object) => this.translate.instant(k, params);
    const ref = p.reference;
    const d = this.draft();
    const fresh = !this.editMode();
    switch (this.currentStep()) {
      case 1: {
        const parts = [
          d.clientName,
          d.paysLabel,
          p.billingMode ? t(`AFFAIRES.wizard.shell.mode.${p.billingMode}`) : null,
          this.periodText(this.parentPeriod().from, this.parentPeriod().to),
        ].filter(Boolean);
        return t('AFFAIRES.ts.wizard.inherit.parent', { ref, details: parts.join(' · ') });
      }
      case 2:
        if (!fresh) return null;
        if (d.billingMode === 'FORFAIT' && this.inherited().repartitions) return t('AFFAIRES.ts.wizard.inherit.repartition', { ref });
        if (d.billingMode === 'REGIE'   && this.inherited().ressources)   return t('AFFAIRES.ts.wizard.inherit.ressources', { ref });
        return null;
      case 3:
        return fresh && this.inherited().responsables ? t('AFFAIRES.ts.wizard.inherit.responsables', { ref }) : null;
      case 4: {
        const period = this.periodText(this.parentPeriod().from, this.parentPeriod().to);
        return period ? t('AFFAIRES.ts.wizard.inherit.period', { ref, period }) : null;
      }
      default:
        return null;
    }
  });

  private periodText(from: string | null | undefined, to: string | null | undefined): string | null {
    if (!from && !to) return null;
    return `${this.formatIsoDate(from?.slice(0, 10))} → ${this.formatIsoDate(to?.slice(0, 10))}`;
  }

  /** Ce que le récapitulatif affaire ne montre pas : le parent, le périmètre et l'impact.
   *  (La description y figure déjà, sous « Notes ».) */
  readonly recapTsFields = computed(() => {
    const x = this.extras();
    return [
      { labelKey: 'AFFAIRES.ts.wizard.recap.parent',  value: this.pageSubtitle() },
      { labelKey: 'AFFAIRES.ts.form.perimetre',       value: x.perimetre.trim() || '—' },
      { labelKey: 'AFFAIRES.ts.form.impact',          value: x.impactBudgetaire.trim() || '—' },
    ];
  });
}
