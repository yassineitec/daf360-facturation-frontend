import { Component, OnInit, signal, computed, viewChild, inject, effect, HostListener } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FinancePaths } from '../../../core/finance-paths';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import { Observable } from 'rxjs';
import {
  ButtonComponent, ButtonOptions, PageComponent, PageHeaderComponent, StepperComponent,
  ModalService,
} from '@khalilrebhiitec/daf360';
import type {
  BreadcrumbItem, PageHeaderBadge, StepperConfig, StepperStep,
} from '@khalilrebhiitec/daf360';
import { StepAffaireComponent, StepAffaireValue } from './steps/step-affaire.component';
import { invoiceTypeLabel } from '../../../core/invoice-type-labels.service';
import { StepLinesComponent,  StepLinesValue  } from './steps/step-lines.component';
import { StepConditionsComponent, StepConditionsValue } from './steps/step-conditions.component';
import { StepRecapComponent } from './steps/step-recap.component';
import { InvoiceService } from '../invoice.service';
import { InvoicePdfPreviewModalComponent } from '../invoice-detail/invoice-pdf-preview-modal.component';
import { BillingService } from '../../affaires/billing/billing.service';
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';

/**
 * Guides de l'assistant : `invoice-new` en création, `invoice-edit` en modification. Les
 * étapes S1…S4 sont expliquées sur la carte, sans être affichées : chacune n'existe qu'avec
 * les données de la précédente (`@if` du gabarit). La modification réécrit l'intro et les
 * boutons de fin ; le reste est commun.
 */
const g = (page: string, key: string, icon: string, target?: string): GuideStep => ({
  icon, titleKey: `GUIDE.${page}.${key}_TITLE`, textKey: `GUIDE.${page}.${key}_TEXT`, target,
});
const invoiceGuide = (p: 'INVOICE_NEW' | 'INVOICE_EDIT'): GuideStep[] => [
  g(p,             'INTRO',   p === 'INVOICE_NEW' ? 'add_card' : 'edit_note'),
  g('INVOICE_NEW', 'HEADER',  'label',          'invoice-wizard-header'),
  g('INVOICE_NEW', 'RAIL',    'linear_scale',   'invoice-wizard-rail'),
  g('INVOICE_NEW', 'S1',      'folder_open',    'invoice-wizard-card'),
  g('INVOICE_NEW', 'S2',      'receipt',        'invoice-wizard-card'),
  g('INVOICE_NEW', 'S3',      'calendar_month', 'invoice-wizard-card'),
  g('INVOICE_NEW', 'S4',      'summarize',      'invoice-wizard-card'),
  g(p,             'ACTIONS', 'smart_button',   'invoice-wizard-actions'),
  g('INVOICE_NEW', 'END',     'help'),
];
const NEW_GUIDE  = invoiceGuide('INVOICE_NEW');
const EDIT_GUIDE = invoiceGuide('INVOICE_EDIT');

type Step = 1 | 2 | 3 | 4;

const STEP_KEYS  = ['AFFAIRE', 'LINES', 'CONDITIONS', 'RECAP'] as const;
const STEP_ICONS = ['folder_open', 'receipt', 'calendar_month', 'summarize'] as const;

@Component({
  selector: 'app-invoice-new',
  standalone: true,
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, StepperComponent, ButtonComponent,
    StepAffaireComponent, StepLinesComponent, StepConditionsComponent, StepRecapComponent,
    PageGuideComponent, InvoicePdfPreviewModalComponent,
  ],
  templateUrl: './invoice-new.component.html',
  styleUrl:    './invoice-new.component.scss',
})
export class InvoiceNewComponent implements OnInit {
  private readonly router    = inject(Router);
  private readonly paths     = inject(FinancePaths);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly route     = inject(ActivatedRoute);
  private readonly translate = inject(TranslateService);
  private readonly invSvc    = inject(InvoiceService);
  private readonly billingSvc = inject(BillingService);
  private readonly modal      = inject(ModalService);

  step            = signal<Step>(1);
  affaireValue    = signal<StepAffaireValue    | null>(null);
  linesValue      = signal<StepLinesValue      | null>(null);
  conditionsValue = signal<StepConditionsValue | null>(null);

  /** Non-null when editing an existing DRAFT (route `invoicing/:id/edit`) — passed down
   * to each step to pre-fill it, and to step-recap so it calls updateDraft() on save. */
  editInvoiceId      = signal<number | null>(null);
  /** True when the invoice being edited is already EMITTED/SENT (not DRAFT) — step-recap then
   * calls amendEmittedInvoice() instead of updateDraft() on save. */
  amendMode          = signal(false);
  initialAffaire     = signal<StepAffaireValue    | null>(null);
  initialLines       = signal<StepLinesValue      | null>(null);
  initialConditions  = signal<StepConditionsValue | null>(null);
  loadingExisting    = signal(false);

  // ── Approval flow (`?fromApproval=1`) ─────────────────────────────────────
  // The DF approval that opened this page already created the DRAFT and flipped its billing
  // line(s) to FACTURE. Every way out that doesn't go through a save must undo that:
  // "Annuler" (cancel()), any in-app navigation (canDeactivate(), via
  // approvalDraftLeaveGuard) and closing/reloading the tab (onBeforeUnload/onPageHide).
  private readonly fromApproval = this.route.snapshot.queryParamMap.get('fromApproval') === '1';
  /** Read from the route rather than editInvoiceId(), which is only set once the invoice
   * has loaded — leaving during that load must still revert. */
  private readonly routeInvoiceId = Number(this.route.snapshot.paramMap.get('id')) || null;

  /** Création ou modification (`invoicing/:id/edit`) : chacune son guide. */
  readonly guideKey   = this.routeInvoiceId ? 'invoice-edit' : 'invoice-new';
  readonly guideSteps = signal(this.routeInvoiceId ? EDIT_GUIDE : NEW_GUIDE).asReadonly();

  /** Fiche d'où l'assistant a été ouvert — fil d'Ariane seulement. Posé par la fiche
   * affaire (`?affaire=&fromAffaireRef=&fromTab=`) ou la fiche client
   * (`?fromClient=&fromClientRef=&fromTab=`). Sans la référence, on garde le fil habituel. */
  private readonly origin = ((): { listKey: string; section: string; id: number; ref: string; tab: string | null } | null => {
    const q   = this.route.snapshot.queryParamMap;
    const tab = q.get('fromTab');
    const affaireId  = Number(q.get('affaire')) || null;
    const affaireRef = q.get('fromAffaireRef');
    if (affaireId && affaireRef) {
      return { listKey: 'AFFAIRES.DETAIL.BACK_TO_LIST', section: 'affaires', id: affaireId, ref: affaireRef, tab };
    }
    const clientId  = Number(q.get('fromClient')) || null;
    const clientRef = q.get('fromClientRef');
    if (clientId && clientRef) {
      return { listKey: 'CLIENTS.DETAIL.BACK_TO_LIST', section: 'clients', id: clientId, ref: clientRef, tab };
    }
    return null;
  })();
  cancelling = signal(false);
  /** Sticky: step-recap (and its savedInvoiceId) is destroyed when the user steps back, so
   * a save done at the recap must be remembered here for cancel() to respect it. */
  private readonly draftSaved = signal(false);
  /** The revert was attempted (or deliberately skipped) — never ask or send it twice. */
  private settled = false;

  constructor() {
    effect(() => {
      if (this.stepRecapRef()?.savedInvoiceId() != null) this.draftSaved.set(true);
    });
  }

  /** True while leaving this page would strand an approval nobody confirmed. */
  private get revertPending(): boolean {
    return this.fromApproval && this.routeInvoiceId !== null && !this.draftSaved() && !this.settled;
  }

  private revert$(): Observable<void> {
    this.settled = true;
    return this.billingSvc.revertDfValidation(this.routeInvoiceId!);
  }

  /** In-app navigation away (breadcrumb, side nav, browser back) — asks first, then
   * reverts. Called by approvalDraftLeaveGuard. */
  canDeactivate(): boolean | Observable<boolean> {
    if (!this.revertPending) return true;
    const t = (key: string) => this.translate.instant(key);
    return new Observable<boolean>(sub => {
      const done = (leave: boolean) => { sub.next(leave); sub.complete(); };
      this.modal.open({
        title: t('INVOICING.NEW.LEAVE_TITLE'),
        body:  t('INVOICING.NEW.LEAVE_BODY'),
        size:  'sm',
        closeOnBackdrop: false,
        buttons: [
          { label: t('INVOICING.NEW.LEAVE_STAY'), variant: 'secondary', action: r => { r.close(); done(false); } },
          { label: t('INVOICING.NEW.LEAVE_CONFIRM'), variant: 'primary', action: r => {
              r.close();
              // Leave even if the revert fails (e.g. the invoice left DRAFT meanwhile) —
              // the server kept the data consistent either way; trapping the user here
              // would fix nothing.
              this.revert$().subscribe({ next: () => done(true), error: () => done(true) });
            } },
        ],
      });
    });
  }

  /** Tab close / reload: the browser shows its own "leave site?" prompt... */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(e: BeforeUnloadEvent): void {
    if (!this.revertPending) return;
    e.preventDefault();
    e.returnValue = '';
  }

  /** ...and only once the page is really going away is the revert sent — as a keepalive
   * request, since an ordinary HttpClient call dies with the page. */
  @HostListener('window:pagehide')
  onPageHide(): void {
    if (!this.revertPending) return;
    this.settled = true;
    this.billingSvc.revertDfValidationOnUnload(this.routeInvoiceId!);
  }

  ngOnInit(): void {
    const raw = this.route.snapshot.paramMap.get('id');
    const id = raw ? Number(raw) : null;
    if (!id || !Number.isFinite(id)) return;

    this.loadingExisting.set(true);
    this.invSvc.getInvoice(id).subscribe({
      next: inv => {
        this.editInvoiceId.set(id);
        this.amendMode.set(['EMITTED', 'SENT', 'PARTIALLY_PAID', 'PAID', 'DISPUTED'].includes(inv.statut ?? ''));
        // Only meaningful for a combined invoice (affaireId == null): the backend sets that
        // null unconditionally for any DF-combined invoice, whether it really spans several
        // distinct affaires or is just several billing-mode lines from the SAME affaire (see
        // StepAffaireValue.combinedAffaireCount) -- so the real count comes from the lines.
        const combinedAffaireIds = new Set(
          inv.lines.map(l => l.affaireId).filter((id): id is number => id != null));
        // Since 2026-11-11 a combined invoice whose lines all come from ONE affaire carries
        // that real affaireId (DFValidationService.validateDFCombined), so a null affaireId
        // no longer catches every combined invoice. MIXED is the other signal: no single-mode
        // branch of step-lines can carry such an invoice's lines without dropping their
        // avancement columns (same-mode combined invoices still go through their mode's own
        // branch, which handles them).
        const combined = inv.affaireId == null || inv.billingMode === 'MIXED';
        this.initialAffaire.set({
          affaireId:   inv.affaireId,
          tsId:        inv.tsId,
          // Le code configurable (INVOICE_TYPE), pas inv.invoiceType qui vaut toujours
          // INVOICE/CREDIT_NOTE et ne correspondait à aucune option de la liste.
          invoiceType: inv.invoiceTypeCode ?? '',
          clientId:    inv.clientId,
          paysId:      inv.paysId,
          currency:    inv.devise,
          billingMode: inv.billingMode,
          combined,
          combinedAffaireCount: combined ? combinedAffaireIds.size : undefined,
        });
        this.initialLines.set({
          lines: inv.lines.map(l => ({
            description:     l.description,
            quantity:        l.quantity,
            unitRate:        l.unitRate,
            vatRatePct:      l.vatRatePct,
            budgetAffaire:   l.budgetAffaire,
            pctFacture:      l.pctFacture,
            pctAvancement:   l.pctAvancement,
            pctAFacturer:    l.pctAFacturer,
            sourceExpenseId: l.sourceExpenseId,
            sourceCarryForwards: l.sourceCarryForwards,
            affaireId:       l.affaireId   ?? undefined,
            billingMode:     l.billingMode ?? undefined,
            tsId:            l.tsId        ?? undefined,
            sourceLineId:    l.id          ?? undefined,
            deductionPct1:   l.deductionPct1,
            deductionPct2:   l.deductionPct2,
            deductionPct3:   l.deductionPct3,
          })),
          periodFrom: inv.periodFrom,
          periodTo:   inv.periodTo,
          deductionColumns: [inv.deductionLabel1, inv.deductionLabel2, inv.deductionLabel3],
        });
        this.initialConditions.set({
          dateEcheance:       inv.dateEcheance ?? '',
          conditionsPaiement: inv.conditionsPaiement ?? '',
          bonDeCommande:      inv.bonDeCommande,
          notes:              inv.notes,
          // API returns emittedAt as a full timestamp (2026-11-13T16:57:16+01:00); the amend
          // endpoint takes a plain date (UpdateInvoiceRequest.emittedAt is a LocalDate). Keep
          // the date part as written -- the same day the picker shows (step-conditions reads
          // the first 10 chars) -- or an untouched issue date made every amend fail with 500.
          dateEmission:       inv.dateEmission ? inv.dateEmission.slice(0, 10) : '',
          invoiceNumber:      inv.invoiceNumber ?? '',
        });
        this.loadingExisting.set(false);
      },
      error: () => {
        this.loadingExisting.set(false);
        // A reload of this page already reverted the approval on the way out (onPageHide),
        // so the draft is gone — back to the queue, where the request is pending again.
        if (this.fromApproval) {
          this.settled = true;
          this.router.navigate(this.paths.approvalQueue());
        }
      },
    });
  }

  summaryAffaire = signal('—');
  summaryClient  = signal('—');
  summaryType    = signal('—');
  summaryLines   = signal(0);
  summaryTotal   = signal('—');

  readonly stepAffaireRef    = viewChild(StepAffaireComponent);
  readonly stepLinesRef      = viewChild(StepLinesComponent);
  readonly stepConditionsRef = viewChild(StepConditionsComponent);
  readonly stepRecapRef      = viewChild(StepRecapComponent);

  readonly steps = computed(() => {
    this.translate.currentLang();
    return STEP_KEYS.map((k, i) => ({
      title: this.translate.instant('INVOICING.NEW.STEPS.' + k),
      icon:  STEP_ICONS[i],
    }));
  });

  readonly stepTitle = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('INVOICING.NEW.STEP_INFO.' + STEP_KEYS[this.step() - 1] + '.TITLE');
  });

  readonly stepSub = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('INVOICING.NEW.STEP_INFO.' + STEP_KEYS[this.step() - 1] + '.SUB');
  });

  // ── En-tête ─────────────────────────────────────────────────────────────

  /** Same component for `invoicing/new` and `invoicing/:id/edit`. */
  readonly pageTitleKey = this.routeInvoiceId !== null ? 'INVOICING.NEW.EDIT_TITLE' : 'INVOICING.NEW.TITLE';

  /** The first crumb mirrors where cancel() goes. In edit mode the URL is one segment
   * deeper (`:id/edit`), so `..` alone would land on the detail page, not the list. */
  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();

    // Ouverte depuis une fiche affaire ou client (`goToInvoicing`) : le fil part de cette
    // fiche, et y ramène sur l'onglet qu'on avait quitté.
    const origin = this.origin;
    if (origin) {
      return [
        { label: this.translate.instant(origin.listKey), link: ['../..', origin.section] },
        {
          label: origin.ref,
          link: ['../..', origin.section, origin.id],
          queryParams: origin.tab ? { tab: origin.tab } : undefined,
        },
        { label: this.translate.instant(this.pageTitleKey) },
      ];
    }

    const root: BreadcrumbItem = this.fromApproval
      ? { label: this.translate.instant('AFFAIRES.billing.approval.title'), link: this.paths.approvalQueue() }
      : { label: this.translate.instant('INVOICING.NEW.BREADCRUMB_LIST'),
          link: this.routeInvoiceId !== null ? ['../..'] : ['..'] };
    return [root, { label: this.translate.instant(this.pageTitleKey) }];
  });

  /** Le sous-titre porte l'affaire dès qu'elle est choisie — c'est le fil du dossier. */
  readonly pageSubtitle = computed(() => {
    this.translate.currentLang();
    const aff = this.summaryAffaire();
    return aff !== '—' ? aff : this.translate.instant('INVOICING.NEW.SUBTITLE');
  });

  /**
   * Le résumé de la saisie, en pastilles sur le titre — ce qui a remplacé la carte
   * « Résumé » de la colonne de droite. Une valeur non encore saisie ne produit pas de
   * pastille : la rangée se remplit au fil des étapes.
   */
  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    this.translate.currentLang();
    const badges: PageHeaderBadge[] = [];

    if (this.summaryClient() !== '—') badges.push({ label: this.summaryClient(), icon: 'business',     variant: 'neutral' });
    if (this.summaryType()   !== '—') badges.push({ label: this.summaryType(),   icon: 'receipt_long', variant: 'neutral' });
    if (this.summaryLines() > 0) {
      badges.push({
        label: this.translate.instant('INVOICING.NEW.SIDEBAR.LINES_COUNT', { count: this.summaryLines() }),
        icon: 'list', variant: 'neutral',
      });
    }
    if (this.summaryTotal() !== '—') badges.push({ label: this.summaryTotal(), icon: 'payments', variant: 'secondary' });
    return badges;
  });

  // ── Barre d'actions ─────────────────────────────────────────────────────

  readonly stepperSteps = computed<StepperStep[]>(() =>
    this.steps().map(s => ({ title: s.title })));

  readonly stepperConfig = computed<StepperConfig>(() => {
    this.translate.currentLang();
    return {
      nextLabel:   this.translate.instant('INVOICING.NEW.NEXT'),
      prevLabel:   this.translate.instant('INVOICING.NEW.BACK'),
      cancelLabel: this.translate.instant('INVOICING.NEW.CANCEL'),
      finishLabel: this.translate.instant('INVOICING.NEW.SUBMIT'),
      chrome: 'header-only',
      clickableSteps: true,
      stepperLabel: this.translate.instant('INVOICING.NEW.SIDEBAR.PROGRESS'),
    };
  });

  /**
   * Retour en arrière au clic sur le rail, jamais de saut en avant : chaque étape valide
   * et transmet ses données à la suivante (`onAffaireDone`, `onLinesDone`…). Sauter
   * dessus laisserait l'étape d'arrivée sans les données qu'elle attend — son `@if` ne
   * la rendrait même pas.
   */
  onStepClick(index: number): void {
    const target = (index + 1) as Step;
    if (target < this.step()) this.step.set(target);
  }

  readonly nextButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    const last = this.step() === 4;
    return {
      variant: 'teal',
      pill: true,
      label: this.translate.instant(last ? 'INVOICING.NEW.SUBMIT' : 'INVOICING.NEW.NEXT'),
      iconEnd: last ? 'send' : 'arrow_forward',
      loading: this.isSaving(),
      disabled: !this.canGoNext() || this.isSaving(),
    };
  });

  readonly isSaving  = computed(() => this.stepRecapRef()?.saving() ?? false);

  /**
   * Vrai dès que le brouillon a été créé (l'étape Récapitulatif n'en navigue plus
   * automatiquement — elle reste affichée pour permettre l'export PDF). Sans ce garde,
   * "Enregistrer le brouillon"/"Soumettre" restent cliquables après un enregistrement
   * réussi et créeraient un DEUXIÈME brouillon en double.
   */
  readonly alreadySaved = computed(() => this.stepRecapRef()?.savedInvoiceId() != null);

  readonly canGoNext = computed(() => {
    const s = this.step();
    if (s === 1) {
      // routeInvoiceId !== null means this is an existing invoice being edited/amended, not
      // created new -- rafBlocked() must never stop reopening one (see step-affaire's own
      // next(), which applies the identical exemption). amountsLocked() in step-lines is
      // what actually keeps the amount fields read-only in that case.
      const exempt = this.routeInvoiceId !== null;
      return (exempt || !(this.stepAffaireRef()?.rafBlocked() ?? false))
          && !(this.stepAffaireRef()?.rafLoading() ?? false);
    }
    if (s === 4) return !this.isSaving() && !this.alreadySaved();
    return true;
  });

  goNext(): void {
    const s = this.step();
    if (s === 1) this.stepAffaireRef()?.next();
    else if (s === 2) this.stepLinesRef()?.next();
    else if (s === 3) this.stepConditionsRef()?.next();
    else if (s === 4) this.stepRecapRef()?.saveAndSubmit();
  }

  goPrev(): void {
    const s = this.step();
    if (s > 1) this.step.set((s - 1) as Step);
  }

  saveDraft(): void { this.stepRecapRef()?.saveDraft(); }

  // ── « Voir la facture » ─────────────────────────────────────────────────
  readonly pdfPreviewRef = viewChild(InvoicePdfPreviewModalComponent);

  /**
   * Au récapitulatif d'un brouillon existant, avant enregistrement : le même PDF que
   * « Prévisualiser la facture » de la fiche, mais avec les valeurs de l'assistant (le
   * serveur les simule sans rien enregistrer). Pas en création (aucune facture à
   * simuler), pas en amendement (l'amendement d'une facture émise n'est pas simulable),
   * pas après l'enregistrement (le récapitulatif propose alors son propre export), et
   * seulement pour les modes qui ont un PDF (mêmes modes que la fiche).
   */
  readonly canPreviewPdf = computed(() =>
    this.step() === 4 && this.editInvoiceId() !== null && !this.amendMode()
    && !this.alreadySaved() && (this.stepRecapRef()?.usesAvancementColumns() ?? false));

  previewPdf(): void {
    const req = this.stepRecapRef()?.buildRequest();
    if (req) this.pdfPreviewRef()?.open(req);
  }

  onAffaireDone(v: StepAffaireValue): void {
    const aff = this.stepAffaireRef()?.selectedAffaire();
    this.summaryAffaire.set(aff?.intitule ?? '—');
    this.summaryClient.set(aff?.clientName ?? '—');
    this.summaryType.set(invoiceTypeLabel(
      this.stepAffaireRef()?.invoiceTypeValues() ?? [], v.invoiceType, this.translate));
    this.affaireValue.set(v);
    this.step.set(2);
  }

  onLinesDone(v: StepLinesValue): void {
    this.summaryLines.set(v.lines.length);
    const ttc = v.lines.reduce(
      (s, l) => s + l.quantity * l.unitRate * (1 + l.vatRatePct / 100), 0
    );
    this.summaryTotal.set(
      new Intl.NumberFormat('fr-FR', {
        style: 'currency', currency: this.affaireValue()?.currency ?? this.currencyContext.defaultCurrency() ?? 'EUR',
      }).format(ttc)
    );
    this.linesValue.set(v);
    this.step.set(3);
  }

  onConditionsDone(v: StepConditionsValue): void {
    this.conditionsValue.set(v);
    this.step.set(4);
  }

  /**
   * "Annuler" is an explicit choice, so no confirmation: in the approval flow it reverts
   * straight away (draft deleted, line(s) back in the queue — see the approval-flow block
   * above), unless the user explicitly saved the draft at the recap step first.
   */
  cancel(): void {
    if (!this.revertPending) {
      this.router.navigate(this.fromApproval ? this.paths.approvalQueue() : this.paths.invoices());
      return;
    }
    if (this.cancelling()) return;
    this.cancelling.set(true);
    const id = this.routeInvoiceId!;
    this.revert$().subscribe({
      next:  () => this.router.navigate(this.paths.approvalQueue()),
      // Revert refused (e.g. the invoice already left DRAFT) — show the invoice as it
      // really is rather than pretending the cancel happened.
      error: () => { this.cancelling.set(false); this.router.navigate(this.paths.invoice(id)); },
    });
  }
}
