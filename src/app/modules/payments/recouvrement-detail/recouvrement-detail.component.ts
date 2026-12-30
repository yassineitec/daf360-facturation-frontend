import { InvoiceHistoryTabComponent } from '../../invoicing/invoice-detail/invoice-history-tab.component';
import { Component, OnInit, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, DrawerComponent,
  FormFieldComponent, MetricCardComponent, ModalService, PageComponent, PageHeaderComponent,
  SearchToolbarComponent, SectionCardComponent, TabsComponent,
  tabParam,
} from '@khalilrebhiitec/daf360';
import type {
  BadgeVariant, BreadcrumbItem, DrawerConfig, MetricCardOptions, MetricDelta, PageHeaderBadge,
  TabItem, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';

import { InvoiceService } from '../../invoicing/invoice.service';
import {
  InvoiceDetail, InvoicePaymentDto, ReminderDto, PAYMENT_MODES,
  INVOICE_STATUT_CONFIG, OVERDUE_STATUTS,
} from '../../invoicing/invoice.model';
import { STATUT_BADGE_VARIANT } from '../../invoicing/invoice-display';
import { PaymentModalComponent } from '../../invoicing/payment-modal.component';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { sumInCurrency } from '../../../shared/display-sum';
import { FactListService } from '../../../core/fact-list.service';
import { ListValueDto, localizedLabel } from '../../cost/cost.model';
import { PermissionDirective } from '../../../shared/permission.directive';
import { daysPastDue, formatDate, offsetLabel, retardVariant } from '../payments-display';
import { newestFirst, searchTableRows, tableTools } from '../../../shared/table-tools';
import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import { ExportService } from '../../../core/export.service';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';
import { RecouvrementCaseService, asOptionalSection, asSection } from '../recouvrement-approvals/recouvrement-case.service';
import type {
  ContentiousRequestDto, DisputeCaseDto, DunningEventHistoryDto, ReceivableStatus, ReceivableSummaryDto,
  SectionResult, WriteOffRequestDto,
} from '../recouvrement-approvals/recouvrement-case.model';
import {
  dunningActionKey, dunningStatusView, eventStepLabel, hasMail, latestReminderSentAt, mailOutcomeKey, receivableAgingLabel,
} from './recouvrement-timeline.logic';
import {
  REMINDER_STATE_RANK, REMINDERS_SUMMARY_KEY, isReminderPending, isReminderSent, reminderRowState, remindersSummary,
} from '../reminder-state.logic';
import { ownerRolesLabel } from '../role-tokens';
import {
  RATIONALE_MIN, RECEIVABLE_BADGE, REQUEST_BADGE, TEXT_MAX, DISPUTE_REASON_MAX,
  agingBucketFor, amountError, canCancel, canOpenDispute, canRequestContentious, canRequestWriteOff,
  contentiousSteps, deriveReceivableStatus, disputeReasonError, parseAmount, rationaleError,
  receivableLabelKey, remainingDue, round3,
} from '../recouvrement-approvals/recouvrement-case.logic';
import type { ApprovalStep } from '../recouvrement-approvals/recouvrement-case.logic';
import { agingBucketLabel, stepCodeLabel, stepLabelsFrom } from '../recouvrement-queue/recouvrement-queue.logic';
import { PaymentPlanService } from '../recouvrement-plans/payment-plan.service';
import type { PaymentPlanDto } from '../recouvrement-plans/payment-plan.model';
import {
  MAX_INSTALMENTS, activePlan, addMonthsIso, cancelReasonError, checkPlanDraft, instalmentErrorField,
  instalmentStatusView, isoOfDate, nextInstalment, paidCount, planActions, planNotesError, planStatusView, splitEvenly,
} from '../recouvrement-plans/payment-plan.logic';
import type { InstalmentDraft } from '../recouvrement-plans/payment-plan.logic';
import { formatNativeAmount } from '../recouvrement-format';
import type { DunningOverrideRequestDto } from '../recouvrement-queue/recouvrement-dunning.model';
import { communicationHref, overrideDecisionActions, overrideStepLabel } from '../recouvrement-escalation/escalation.logic';
import { ReceiptService } from '../recouvrement-receipts/receipt.service';
import {
  channelDetailParts, channelLabelKey, countedPayments, receiptStatusBadge, sumCountedPayments,
} from '../recouvrement-receipts/receipt.logic';
import { saveBlob } from '../../../shared/blob-download';

/** Permissions d'une demande de contentieux / perte (RecouvrementApprovalController). */
const ACT_PERMISSIONS = ['FACT_ACT_DUNNING', 'FACT_MANAGE_PAYMENT'];

/** Ce que la modale « dossier » en cours édite — un seul gabarit de formulaire, quatre usages. */
type CaseForm = 'dispute' | 'resolve' | 'contentious' | 'writeOff';

const CHIP_CLASS: Record<string, string> = {
  success:   'bg-success/10 text-success',
  teal:      'bg-teal/10 text-teal',
  warning:   'bg-warning/10 text-warning',
  danger:    'bg-danger/10 text-danger',
  info:      'bg-info/10 text-info',
  primary:   'bg-primary/10 text-primary',
  secondary: 'bg-secondary/10 text-secondary',
  neutral:   'bg-surface-container text-on-surface-variant',
};

const emptySection =<T,>(data: T): SectionResult<T> => ({ data, forbidden: false, failed: false });

/** Guide du dossier — `target` = un `data-guide` du gabarit, `tab` = l'onglet à ouvrir. */
const step = (key: string, icon: string, target?: string, tab?: string): GuideStep => ({
  icon, titleKey: `GUIDE.COLLECTION_DETAIL.${key}_TITLE`, textKey: `GUIDE.COLLECTION_DETAIL.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  step('INTRO',     'request_quote'),
  step('HEADER',    'label',         'collection-header'),
  step('IDENTITY',  'badge',         'collection-identity'),
  step('ACTIONS',   'bolt',          'collection-actions'),
  step('KPIS',      'monitoring',    'collection-kpis'),
  step('TABS',      'tab',           'collection-tabs'),
  step('REMINDERS', 'notifications', 'collection-panel', 'reminders'),
  step('PAYMENTS',  'payments',      'collection-panel', 'payments'),
  step('END',       'help'),
];

/** Une paire libellé/valeur en lecture seule. `label` est toujours une clé i18n. */
interface DetailField { label: string; value: string; }

interface KpiTile {
  label:   string;
  value:   string;
  delta:   MetricDelta | null;
  options: MetricCardOptions;
}

/**
 * Fiche de recouvrement d'une facture — `/finance/payments/:id`.
 *
 * Elle répond à une question que la fiche de facturation (`/finance/invoicing/:id`) ne
 * pose pas : **où en est l'encaissement**. D'où le partage :
 *
 * | Fiche facture              | Fiche recouvrement (ici)                 |
 * |----------------------------|------------------------------------------|
 * | lignes, TVA, totaux        | reste dû, retard, ancienneté             |
 * | cycle de vie du document   | échéancier de relances, envois effectués |
 * | avoir, litige, émission    | encaissements reçus, suspension relances |
 *
 * Aucune donnée n'est dupliquée : les trois appels (`getInvoice`, `getReminders`,
 * `getPayments`) sont les endpoints existants du service facturation. `getPayments`
 * n'avait jamais été appelé côté front — l'écran de recouvrement est son premier
 * consommateur.
 *
 * Squelette identique à la fiche facture et à la fiche affaire (UI-PLAYBOOK) : deux
 * colonnes en **flex inline**, jamais `grid` ni classes de point de rupture, parce que
 * le `styles.css` d'un remote ne contient que les classes que Tailwind a déjà vues.
 */
@Component({
  selector: 'app-recouvrement-detail',
  // `DisplayCurrencyPipe` n'est plus dans `imports` : depuis que le pied de tableau passe
  // par `paymentTotals()`, plus aucune expression du gabarit ne l'utilise. Il reste dans
  // `providers` — il est injecté comme service et mis en forme en TypeScript.
  imports: [
    TranslatePipe, PermissionDirective,
    PageComponent, PageHeaderComponent, SectionCardComponent, TabsComponent,
    MetricCardComponent, ButtonComponent, FormFieldComponent,
    DataTableComponent, DafCellDirective, SearchToolbarComponent, PaymentModalComponent,
    PageGuideComponent, DrawerComponent, InvoiceHistoryTabComponent, NgTemplateOutlet,
  ],
  // Conversion du P&L : la facture au taux moyen de son mois d'émission, chaque règlement au taux
  // de son mois, le reste dû au taux de fin du mois en cours (voir MonthlyCurrencyRateService).
  providers: [DisplayCurrencyPipe, { provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  host: { class: 'block' },
  templateUrl: './recouvrement-detail.component.html',
})
export class RecouvrementDetailComponent implements OnInit {
  private readonly svc       = inject(InvoiceService);
  private readonly translate = inject(TranslateService);
  private readonly listSvc   = inject(FactListService);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly exportSvc = inject(ExportService);
  private readonly caseSvc   = inject(RecouvrementCaseService);
  private readonly userStore = inject(UserStore);
  private readonly modals    = inject(ModalService);
  private readonly toast     = inject(ToastService);

  // ═══ Dossier de recouvrement (F.06 WP1F.2) ════════════════════════════════

  /**
   * La fiche facture (`GET /invoices/{id}`, FACT_VIEW_INVOICING) a répondu 403 : un profil « file
   * de relance » seule (directeur pays, responsable de pôle…) arrive ici depuis sa file. La page
   * passe alors en mode réduit — demandes de contentieux / perte seulement, avec une note.
   */
  readonly invoiceForbidden = signal(false);

  readonly disputes    = signal<SectionResult<DisputeCaseDto[]>>(emptySection([]));
  readonly contentious = signal<SectionResult<ContentiousRequestDto[]>>(emptySection([]));
  readonly writeOffs   = signal<SectionResult<WriteOffRequestDto[]>>(emptySection([]));
  /**
   * La créance vue par le serveur (`…/receivable`) : statut, reste dû, tranche. `data = null` sur
   * un 404 (facture sans créance) — la fiche retombe alors sur son propre calcul.
   */
  readonly receivable = signal<SectionResult<ReceivableSummaryDto | null>>(emptySection(null));
  /** Chronologie de relance (`…/dunning-events`), la plus récente d'abord. */
  readonly dunningEvents = signal<SectionResult<DunningEventHistoryDto[]>>(emptySection([]));
  /** Plans de paiement de la facture (F.06 phase 2, WP2F.3), le plus récent d'abord. */
  readonly plans = signal<SectionResult<PaymentPlanDto[]>>(emptySection([]));
  /** Demandes de saut d'étape de la facture (F.06 phase 2, WP2F.4), la plus récente d'abord. */
  readonly overrideRequests = signal<SectionResult<DunningOverrideRequestDto[]>>(emptySection([]));
  /** Événements dont le courriel envoyé est déplié. */
  readonly openMails = signal<ReadonlySet<number>>(new Set());
  /** Bornes d'ancienneté de l'entité ; `null` tant qu'inconnues ou si `/settings` est refusé. */
  readonly agingBounds = signal<number[] | null>(null);

  readonly rationaleMin = RATIONALE_MIN;
  readonly textMax      = TEXT_MAX;

  private readonly me = computed(() => this.userStore.user()?.userId ?? null);
  /** Demander contentieux / perte, annuler sa demande : FACT_ACT_DUNNING ou FACT_MANAGE_PAYMENT. */
  readonly canAct = computed(() => {
    this.userStore.permissions();
    return ACT_PERMISSIONS.some(p => this.userStore.hasPermission(p));
  });
  /** Ouvrir / résoudre un litige : FACT_MANAGE_INVOICING (InvoiceController). */
  readonly canManageDispute = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('FACT_MANAGE_INVOICING');
  });

  /** Statut de la créance : celui du serveur, sinon déduit de la facture et des demandes. */
  readonly receivableStatus = computed<ReceivableStatus | null>(() => {
    const server = this.receivable().data?.status;
    if (server && server in RECEIVABLE_BADGE) return server as ReceivableStatus;
    return deriveReceivableStatus(this.invoice()?.statut, this.contentious().data, this.writeOffs().data);
  });

  /** Reste dû : celui de la créance, sinon net à payer − encaissements − pertes approuvées. */
  readonly amountDue = computed(() => {
    const server = this.receivable().data?.amountDue;
    if (server != null) return Math.max(0, server);
    const inv = this.invoice();
    if (!inv) return null;
    return remainingDue(inv.montantNetAPayer, inv.montantTtc, this.collected(), this.writeOffs().data);
  });

  /**
   * Tranche d'ancienneté : celle de la créance (serveur, `null` si soldée), sinon calculée d'après
   * les bornes de l'entité ; rien pour une créance soldée ou sans bornes.
   */
  readonly agingBucket = computed(() => {
    const rec = this.receivable().data;
    if (rec) return rec.agingBucket ?? null;
    const bounds = this.agingBounds();
    const inv = this.invoice();
    const status = this.receivableStatus();
    if (!bounds || !inv || !status || status === 'PAID' || status === 'WRITTEN_OFF') return null;
    return agingBucketFor(daysPastDue(inv.dateEcheance), bounds);
  });

  readonly showOpenDispute = computed(() =>
    this.canManageDispute() && !this.disputes().forbidden && canOpenDispute(this.invoice()?.statut, this.disputes().data));
  readonly showResolveDispute = computed(() =>
    this.canManageDispute() && this.invoice()?.statut === 'DISPUTED');
  readonly showRequestContentious = computed(() =>
    this.canAct() && !this.contentious().forbidden
      && canRequestContentious(this.receivableStatus(), !!this.invoice(), this.contentious().data));
  readonly showRequestWriteOff = computed(() =>
    this.canAct() && !this.writeOffs().forbidden
      && canRequestWriteOff(this.receivableStatus(), !!this.invoice(), this.writeOffs().data, this.amountDue()));

  // ── Modale de formulaire ─────────────────────────────────────────────────
  private readonly caseFormTpl = viewChild.required<TemplateRef<unknown>>('caseFormTpl');
  readonly caseForm     = signal<CaseForm>('dispute');
  readonly formText     = signal('');
  readonly formAmount   = signal<string | number | null>(null);
  readonly formError    = signal<string | null>(null);
  readonly formBusy     = signal(false);
  /** Compteur « 12 / 20 caractères minimum » sous la justification. */
  readonly formTextLength = computed(() => this.formText().trim().length);

  /** Plafond du montant de la modale : le reste dû (inconnu en mode réduit). */
  readonly formAmountMax = computed(() => this.amountDue());

  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  /**
   * Lu sur `paramMap` plutôt que par `input()` lié à la route : ce remote est monté par
   * le routeur du shell, et `withComponentInputBinding()` est une option du *routeur
   * hôte*. Le paramètre d'URL, lui, est toujours là.
   */
  readonly invoiceId = Number(this.route.snapshot.paramMap.get('id'));

  invoice     = signal<InvoiceDetail | null>(null);

  /** Panneau « Activité » : le fil de la facture (paiements, relances, litiges…). */
  readonly activityLogOpen = signal(false);
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('PAYMENTS.DETAIL.ACTIONS.ACTIVITY_TITLE'),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('PAYMENTS.DETAIL.ACTIONS.ACTIVITY'),
      showToggle: false,
    };
  });
  /** Modes d'encaissement de l'admin (`PAYMENT_METHOD`), pour le libellé des encaissements. */
  readonly paymentMethods = signal<ListValueDto[]>([]);
  reminders   = signal<ReminderDto[]>([]);
  payments    = signal<InvoicePaymentDto[]>([]);

  loading = signal(true);
  error       = signal<string | null>(null);
  actionError = signal<string | null>(null);

  private readonly paymentModal = viewChild.required<PaymentModalComponent>('paymentModal');
  showSuspendForm  = signal(false);
  suspendReason    = signal('');

  /** Adossé au paramètre d'URL — voir tabParam : survit au rechargement et au précédent. */
  activeTab = tabParam(computed(() => this.tabs().map(t => t.id)), 'reminders');

  readonly guideSteps = GUIDE_STEPS;

  /** L'onglet de l'utilisateur, rendu à la fermeture du guide (qui ouvre ceux qu'il explique). */
  private tabBeforeGuide: string | null = null;

  onGuideTab(tab: string): void {
    this.tabBeforeGuide ??= this.activeTab();
    this.activeTab.set(tab);
  }

  onGuideClosed(): void {
    if (this.tabBeforeGuide) this.activeTab.set(this.tabBeforeGuide);
    this.tabBeforeGuide = null;
  }

  // ═══ Dérivés métier ═══════════════════════════════════════════════════════

  /**
   * Total encaissé — la somme des règlements, pas un champ de la facture. Sans les encaissements
   * en attente de validation ni les rejetés (F.06 WP1F.3) : le serveur ne les compte pas non plus.
   * Le reste dû (`outstanding`, `amountDue`) en découle.
   */
  readonly collected = computed(() => sumCountedPayments(this.payments()));

  private readonly rates = inject(CurrencyRateService);
  private readonly displaySvc = inject(CurrencyDisplayService);

  /** Date de conversion de la facture : son émission (sa création si elle n'est pas émise). */
  private invAt(): string | null {
    const inv = this.invoice();
    return inv?.dateEmission ?? inv?.createdAt ?? null;
  }

  /** Total encaissé dans la devise d'affichage : chaque règlement au taux de son mois. */
  private collectedText(): string {
    const devise = this.invoice()?.devise ?? 'EUR';
    const target = this.displaySvc.selectedCurrency();
    const sum = sumInCurrency(this.rates, target, countedPayments(this.payments()).map(p => ({
      amount: p.amountLocal ?? 0, currency: p.currency || devise, at: p.paymentDate,
    })));
    return this.currency.transform(sum.amount, target, undefined, sum.approximate);
  }

  /**
   * Reste dû, plancher à zéro : un trop-perçu n'est pas une dette négative. Celui de la créance
   * quand le serveur en a une (il déduit aussi les pertes approuvées), sinon TTC − encaissé.
   */
  readonly outstanding = computed(() => {
    const server = this.receivable().data?.amountDue;
    if (server != null) return Math.max(0, server);
    return Math.max(0, (this.invoice()?.montantTtc ?? 0) - this.collected());
  });

  /**
   * Jours de retard, recalculés ici : la fiche facture ne porte pas ce champ.
   *
   * En **jours de calendrier** (`daysPastDue`), comme les compte le serveur pour la liste
   * — les deux écrans annonçaient sinon un jour d'écart selon le fuseau du navigateur.
   */
  readonly daysLate = computed(() =>
    this.isOverdue() ? Math.max(0, daysPastDue(this.invoice()?.dateEcheance)) : 0);

  readonly isOverdue = computed(() => {
    const inv = this.invoice();
    if (!inv || !OVERDUE_STATUTS.has(inv.statut)) return false;
    return daysPastDue(inv.dateEcheance) > 0;
  });

  /**
   * L'échéancier est actif tant qu'il reste au moins une relance ni envoyée ni
   * suspendue. Déduit de la liste plutôt que lu sur `invoice.remindersActive` : c'est
   * la même source que ce que l'onglet affiche, donc la pastille ne peut pas contredire
   * les lignes juste en dessous.
   */
  readonly remindersActive = computed(() =>
    this.reminders().some(isReminderPending));

  /** Il n'y a rien à réactiver si aucune relance en attente n'est suspendue. */
  readonly hasSuspended = computed(() =>
    this.reminders().some(r => reminderRowState(r) === 'suspended'));

  // ═══ En-tête ══════════════════════════════════════════════════════════════

  readonly headerSubtitle = computed(() => {
    const inv = this.invoice();
    return inv ? [inv.clientNom, inv.affaireRef].filter(Boolean).join(' · ') : '';
  });

  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    const inv = this.invoice();
    if (!inv) return [];
    this.translate.currentLang();

    const badges: PageHeaderBadge[] = [{
      label:   this.statutLabel(inv.statut),
      variant: STATUT_BADGE_VARIANT[inv.statut] ?? 'neutral',
      dot:     true,
    }];

    if (this.isOverdue()) {
      badges.push({
        label:   this.translate.instant('PAYMENTS.DASHBOARD.DAYS', { n: this.daysLate() }),
        variant: retardVariant(this.daysLate()) as BadgeVariant,
        icon:    'schedule',
      });
    }
    // Statut de la créance, seulement quand il dit autre chose que le statut de la facture
    // (CONTENTIOUS, WRITTEN_OFF) — sinon la même information s'afficherait deux fois.
    const rs = this.receivableStatus();
    if (rs === 'CONTENTIOUS' || rs === 'WRITTEN_OFF') {
      badges.push({
        label:   this.translate.instant(receivableLabelKey(rs)),
        variant: RECEIVABLE_BADGE[rs].variant,
        icon:    RECEIVABLE_BADGE[rs].icon,
      });
    }
    return badges;
  });

  /**
   * Ouverte depuis la Trésorerie (`?from=tresorerie`) : le retour y ramène, là où
   * l'utilisateur a laissé son horizon et ses recherches, plutôt qu'à la liste du
   * Recouvrement. Relatif (`../../tresorerie`), comme les autres liens de la page.
   */
  private readonly fromTreasury = this.route.snapshot.queryParamMap.get('from') === 'tresorerie';

  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    this.translate.currentLang();
    return [
      this.fromTreasury
        ? { label: this.translate.instant('TREASURY.TITLE'), link: ['../../tresorerie'] }
        : { label: this.translate.instant('PAYMENTS.DETAIL.BACK'), link: ['..'] },
      { label: this.invoice()?.invoiceNumber
          ?? (this.invoiceForbidden() ? `#${this.invoiceId}` : this.translate.instant('PAYMENTS.COMMON.DRAFT')) },
      // Dernier fil = onglet daf-tabs actif ; le n° (sans lien → bouton de la lib) ramène au
      // premier onglet via onCrumb.
      ...this.tabCrumb(),
    ];
  });

  private tabCrumb(): BreadcrumbItem[] {
    const tab = this.tabs().find(t => t.id === this.activeTab());
    return tab ? [{ label: tab.label }] : [];
  }

  onCrumb(crumb: BreadcrumbItem): void {
    const first = this.tabs()[0]?.id;
    if (!crumb.link && first) this.activeTab.set(first);
  }

  // ═══ Colonne identité ═════════════════════════════════════════════════════

  readonly identityLeadFields = computed<DetailField[]>(() => {
    const inv = this.invoice();
    if (!inv) return [];
    const fields: DetailField[] = [
      { label: 'PAYMENTS.DETAIL.INFO.CLIENT', value: inv.clientNom },
    ];
    if (inv.affaireRef) {
      fields.push({
        label: 'PAYMENTS.DETAIL.INFO.AFFAIRE',
        value: [inv.affaireRef, inv.affaireIntitule].filter(Boolean).join(' — '),
      });
    }
    return fields;
  });

  readonly identityGridFields = computed<DetailField[]>(() => {
    const inv = this.invoice();
    if (!inv) return [];
    const lang = this.translate.currentLang();
    return [
      { label: 'PAYMENTS.DETAIL.INFO.ISSUE_DATE', value: formatDate(inv.dateEmission, lang) },
      { label: 'PAYMENTS.DETAIL.INFO.DUE_DATE',   value: formatDate(inv.dateEcheance, lang) },
      { label: 'PAYMENTS.DETAIL.INFO.CURRENCY',   value: inv.devise },
      {
        label: 'PAYMENTS.DETAIL.INFO.REMINDERS_STATE',
        value: this.translate.instant(REMINDERS_SUMMARY_KEY[remindersSummary(this.reminders(), { planActive: this.planSuspended() })]),
      },
      {
        label: 'PAYMENTS.DETAIL.INFO.LAST_SENT',
        value: formatDate(this.lastSentAt(), lang),
      },
    ];
  });

  /** Statut de la créance et tranche d'ancienneté — pastilles de la carte d'identité. */
  readonly receivableChips = computed<{ label: string; value: string; variant: BadgeVariant; icon: string }[]>(() => {
    const lang = this.translate.currentLang();
    const out: { label: string; value: string; variant: BadgeVariant; icon: string }[] = [];
    const rs = this.receivableStatus();
    if (rs) {
      out.push({ label: 'RECOUVREMENT.CASE.RECEIVABLE_STATUS', value: this.translate.instant(receivableLabelKey(rs)),
                 variant: RECEIVABLE_BADGE[rs].variant, icon: RECEIVABLE_BADGE[rs].icon });
    }
    const bucket = this.agingBucket();
    if (bucket) {
      out.push({ label: 'RECOUVREMENT.CASE.AGING_BUCKET',
                 value: receivableAgingLabel(this.receivable().data, lang) ?? agingBucketLabel(bucket, lang),
                 variant: bucket === 'NOT_DUE' ? 'neutral' : retardVariant(daysPastDue(this.invoice()?.dateEcheance)) as BadgeVariant,
                 icon: 'hourglass_bottom' });
    }
    return out;
  });

  /**
   * Dernière relance envoyée : la plus récente entre l'ancien circuit (courriel réellement envoyé —
   * une proposition de la file ou un palier dépassé n'en sont pas) et la file de relance (événement
   * traité : courriel envoyé, y compris en mode test, appel, courrier… — voir latestReminderSentAt).
   */
  private readonly lastSentAt = computed<string | null>(() => {
    const sent = this.reminders().filter(r => isReminderSent(r) && r.sentAt);
    const legacy = sent.length ? sent.reduce((a, b) => (a.sentAt! > b.sentAt! ? a : b)).sentAt : null;
    return latestReminderSentAt(legacy, this.dunningEvents().data);
  });

  // ═══ Indicateurs ══════════════════════════════════════════════════════════

  readonly kpiTiles = computed<KpiTile[]>(() => {
    const inv = this.invoice();
    if (!inv) return [];
    this.translate.currentLang();

    const paidPct = inv.montantTtc > 0
      ? Math.round((this.collected() / inv.montantTtc) * 100)
      : 0;

    return [
      {
        label: 'PAYMENTS.DETAIL.KPI.AMOUNT',
        value: this.currency.transform(inv.montantTtc, inv.devise, this.invAt()),
        delta: null,
        options: { icon: 'receipt_long', iconColor: 'text-primary', iconBg: 'bg-primary/10' },
      },
      {
        label: 'PAYMENTS.DETAIL.KPI.COLLECTED',
        value: this.collectedText(),
        // « 0 % » ne monte pas. `direction: 'up'` était inconditionnel et peignait donc en
        // vert le taux de recouvrement d'une facture dont rien n'a été encaissé ; ce n'est
        // d'ailleurs pas une variation mais une part, d'où `deltaColor` explicite plutôt
        // qu'une direction. Le libellé dit de quoi c'est la part — un « 42 % » nu sous un
        // montant encaissé pouvait tout aussi bien être lu comme une évolution.
        delta: {
          value: this.translate.instant('PAYMENTS.DETAIL.KPI.COLLECTED_PCT', { pct: paidPct }),
        },
        options: {
          icon: 'payments', iconColor: 'text-teal', iconBg: 'bg-teal/10',
          deltaColor: paidPct > 0 ? 'text-teal' : 'text-on-surface-variant',
        },
      },
      {
        label: 'PAYMENTS.DETAIL.KPI.OUTSTANDING',
        value: this.currency.transform(this.outstanding(), inv.devise, 'stock'),
        delta: null,
        options: this.outstanding() > 0
          ? { icon: 'account_balance_wallet', iconColor: 'text-warning', iconBg: 'bg-warning/10', valueColor: 'text-warning' }
          : { icon: 'task_alt', iconColor: 'text-teal', iconBg: 'bg-teal/10', valueColor: 'text-teal' },
      },
      {
        label: 'PAYMENTS.DETAIL.KPI.DAYS_LATE',
        value: this.isOverdue()
          ? this.translate.instant('PAYMENTS.DASHBOARD.DAYS', { n: this.daysLate() })
          : this.translate.instant('PAYMENTS.DETAIL.KPI.ON_TIME'),
        delta: null,
        options: this.isOverdue()
          ? { icon: 'schedule', iconColor: 'text-danger', iconBg: 'bg-danger/10', valueColor: 'text-danger' }
          : { icon: 'schedule', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' },
      },
    ];
  });

  // ═══ Onglets ══════════════════════════════════════════════════════════════

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    return [
      // `count: null` plutôt qu'omis : l'espace du compteur est réservé dès le premier
      // rendu, donc le libellé ne se décale pas quand les listes arrivent.
      { id: 'reminders', label: this.translate.instant('PAYMENTS.DETAIL.TABS.REMINDERS'), count: this.reminders().length || null },
      { id: 'payments',  label: this.translate.instant('PAYMENTS.DETAIL.TABS.PAYMENTS'),  count: this.payments().length  || null },
      // F.06 phase 2 (WP2F.3) : plan de paiement — échéances, affectation des encaissements, historique.
      { id: 'plan',      label: this.translate.instant('RECOUVREMENT.PLAN.TAB'),
        count: this.plans().data.length || null },
      // F.06 : la chronologie de relance — propositions, envois, actions consignées, qui et quand.
      { id: 'dunning',   label: this.translate.instant('RECOUVREMENT.TIMELINE.TAB'),
        count: this.dunningEvents().data.length || null },
      // F.06 WP1F.2 : dossier de litige, puis demandes de contentieux / perte et leurs approbations.
      { id: 'disputes',  label: this.translate.instant('RECOUVREMENT.CASE.TABS.DISPUTES'),
        count: this.disputes().data.length || null },
      { id: 'approvals', label: this.translate.instant('RECOUVREMENT.CASE.TABS.APPROVALS'),
        count: (this.contentious().data.length + this.writeOffs().data.length) || null },
    ];
  });

  // ── Litiges ────────────────────────────────────────────────────────────────

  readonly disputeCards = computed(() => {
    const lang = this.translate.currentLang();
    const devise = this.invoice()?.devise ?? '';
    return this.disputes().data.map(d => ({
      id:       d.id,
      open:     d.status === 'OPEN',
      amount:   d.disputedAmount != null ? this.currency.transform(d.disputedAmount, d.currency || devise, 'stock') : '—',
      reason:   d.reason?.trim() || '—',
      openedAt: formatDate(d.openedAt, lang),
      openedBy: d.openedByName?.trim() || (d.openedBy != null ? this.userLabel(d.openedBy) : '—'),
      resolution: d.resolution?.trim() || '',
      resolvedAt: d.resolvedAt ? formatDate(d.resolvedAt, lang) : '',
      resolvedBy: d.resolvedByName?.trim() || (d.resolvedBy != null ? this.userLabel(d.resolvedBy) : ''),
    }));
  });

  // ── Contentieux / perte ────────────────────────────────────────────────────

  readonly contentiousCards = computed(() => {
    const lang = this.translate.currentLang();
    const me = this.me();
    return this.contentious().data.map(r => ({
      id:        r.id,
      status:    r.status,
      variant:   REQUEST_BADGE[r.status] ?? 'neutral',
      rationale: r.rationale ?? '',
      steps:     contentiousSteps(r).map(s => this.stepView(s, lang)),
      canCancel: this.canAct() && canCancel(r, me),
    }));
  });

  readonly writeOffCards = computed(() => {
    const lang = this.translate.currentLang();
    const me = this.me();
    const devise = this.invoice()?.devise ?? '';
    return this.writeOffs().data.map(r => ({
      id:        r.id,
      status:    r.status,
      variant:   REQUEST_BADGE[r.status] ?? 'neutral',
      amount:    this.currency.transform(r.amount, r.currency || devise, 'stock'),
      partial:   r.status === 'APPROVED' && r.partial,
      rationale: r.rationale ?? '',
      requestedBy: r.requestedByName ?? (r.requestedBy != null ? this.userLabel(r.requestedBy) : '—'),
      requestedAt: formatDate(r.requestedAt, lang),
      decidedBy:   r.decidedByName ?? (r.decidedBy != null ? this.userLabel(r.decidedBy) : ''),
      decidedAt:   r.decidedAt ? formatDate(r.decidedAt, lang) : '',
      decisionNote: r.decisionNote ?? '',
      cancelledAt: r.cancelledAt ? formatDate(r.cancelledAt, lang) : '',
      ref:         r.creditRecordRef ?? '',
      canCancel:   this.canAct() && canCancel(r, me),
    }));
  });

  private stepView(s: ApprovalStep, lang: string | null) {
    return {
      key:   s.key,
      state: s.state,
      label: this.translate.instant(`RECOUVREMENT.CASE.STEPS.${s.key}`),
      by:    s.by ?? '',
      at:    s.at ? formatDate(s.at, lang) : '',
      note:  s.note ?? '',
    };
  }

  /** Classes de pastille d'une variante — littérales et complètes (le CSS du remote ne voit que celles-ci). */
  chipClass(variant: BadgeVariant | string): string {
    return CHIP_CLASS[variant] ?? CHIP_CLASS['neutral'];
  }

  // ── Chronologie de relance (F.06) ─────────────────────────────────────────

  readonly timelineEntries = computed(() => {
    const lang = this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const open = this.openMails();
    return this.dunningEvents().data.map(e => {
      const status = dunningStatusView(e.status);
      const actionKey = dunningActionKey(e.action);
      const outcomeKey = mailOutcomeKey(e.mailOutcome);
      const channelKey = e.channel ? `RECOUVREMENT.TIMELINE.CHANNEL.${e.channel.toUpperCase()}` : null;
      const channel = channelKey ? this.translate.instant(channelKey) : '';
      return {
        id:          e.id,
        step:        eventStepLabel(e, lang),
        statusLabel: status.key ? t(status.key) : (e.status ?? ''),
        statusChip:  status.chip,
        statusIcon:  status.icon,
        triggered:   formatDate(e.triggerDate, lang),
        proposedAt:  e.proposedAt ? formatDate(e.proposedAt, lang) : '',
        owner:       ownerRolesLabel(e.ownerRoles, t),
        actedAt:     e.actedAt ? formatDate(e.actedAt, lang) : '',
        actor:       e.actorName?.trim() || (e.actorUserId != null ? this.userLabel(e.actorUserId) : ''),
        action:      actionKey ? t(actionKey) : (e.action ?? ''),
        // Un canal non traduit (code inconnu) s'affiche brut plutôt que sous sa clé.
        channel:     channel && channel !== channelKey ? channel : (e.channel ?? ''),
        outcome:     outcomeKey ? t(outcomeKey) : (e.mailOutcome ?? ''),
        outcomeWarn: !!e.mailOutcome && !['SENT', 'SUNK'].includes(e.mailOutcome.toUpperCase()),
        language:    e.templateLanguage ?? '',
        recipients:  e.recipientsCount,
        notes:       e.notes?.trim() ?? '',
        evidence:    e.evidenceRef?.trim() ?? '',
        hasMail:     hasMail(e),
        mailOpen:    open.has(e.id),
        subject:     e.emailSubject ?? '',
        body:        e.emailBody ?? '',
      };
    });
  });

  toggleMail(id: number): void {
    this.openMails.update(set => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  /**
   * Demandes de saut d'étape (F.06 phase 2, WP2F.4) : palier, jours ouvrés sans réponse, justification,
   * référence de la communication, décision du Country Director ; le demandeur annule la sienne tant
   * qu'elle est en attente.
   */
  readonly overrideCards = computed(() => {
    const lang = this.translate.currentLang();
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const labels = this.stepLabels();
    this.userStore.permissions();
    return this.overrideRequests().data.map(r => {
      const actions = overrideDecisionActions(r, this.me(), c => this.userStore.hasPermission(c));
      const by = (name: string | null, id: number | null) => name?.trim() || (id != null ? this.userLabel(id) : '—');
      return {
        id:        r.id,
        status:    r.status,
        chip:      this.chipClass(REQUEST_BADGE[r.status] ?? 'neutral'),
        // Libellé porté par la demande (lot backend BG-P2), sinon celui des événements de la facture.
        step:      overrideStepLabel(r, labels, lang),
        silence:   t('RECOUVREMENT.OVERRIDE.SILENCE', { n: r.unresponsiveWorkingDays ?? 0, at: formatDate(r.lastActionAt, lang) }),
        rationale: r.rationale ?? '',
        ref:       r.communicationRef ?? '',
        href:      communicationHref(r.communicationRef),
        requested: t('RECOUVREMENT.CASE.REQUESTED_BY_AT', { by: by(r.requestedByName, r.requestedBy), at: formatDate(r.requestedAt, lang) }),
        decided:   r.decidedAt
          ? t(r.status === 'REJECTED' ? 'RECOUVREMENT.OVERRIDE.REJECTED_BY_AT' : 'RECOUVREMENT.OVERRIDE.APPROVED_BY_AT',
              { by: by(r.decidedByName, r.decidedBy), at: formatDate(r.decidedAt, lang) })
          : r.cancelledAt ? t('RECOUVREMENT.CASE.CANCELLED_AT', { at: formatDate(r.cancelledAt, lang) }) : '',
        note:      r.decisionNote ?? '',
        canCancel: actions.canCancel,
      };
    });
  });

  cancelOverride(id: number): void {
    this.confirmCancel(() => this.caseSvc.cancelOverride(id));
  }

  /** La file de relance, à la proposition de cette facture si elle est encore ouverte. */
  openQueue(): void {
    const proposed = this.dunningEvents().data.find(e => (e.status ?? '').toUpperCase() === 'PROPOSED');
    this.router.navigate(['../queue'], {
      relativeTo: this.route,
      queryParams: proposed ? { event: proposed.id } : {},
    });
  }

  /** Accès à la file : le lien « Action proposée » n'y mène que pour ses utilisateurs. */
  readonly canOpenQueue = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('FACT_VIEW_RECOUVREMENT_QUEUE');
  });

  /** Les DTO de litige ne portent que l'id : « vous » quand c'est l'utilisateur, sinon « utilisateur n° X ». */
  private userLabel(id: number): string {
    return id === this.me()
      ? this.translate.instant('RECOUVREMENT.CASE.YOU')
      : this.translate.instant('RECOUVREMENT.CASE.USER_ID', { id });
  }

  // ── Plan de paiement (F.06 phase 2, WP2F.3) ──────────────────────────────

  private readonly planSvc = inject(PaymentPlanService);

  /** Le plan ACTIVE : tant qu'il est honoré, le serveur ne propose aucune relance pour la facture. */
  readonly activePlan    = computed(() => activePlan(this.plans().data));
  readonly planSuspended = computed(() => this.activePlan() != null);

  /** Devise du plan : celle de la créance (serveur), sinon celle de la facture. */
  readonly planCurrency = computed(() => this.receivable().data?.currency ?? this.invoice()?.devise ?? null);

  /** Créer / annuler un plan : FACT_MANAGE_PAYMENT_PLAN, et l'état de la créance le permet. */
  readonly planActions = computed(() => {
    this.userStore.permissions();
    return planActions({
      plans: this.plans().data, receivableStatus: this.receivableStatus(), amountDue: this.amountDue(),
      has: c => this.userStore.hasPermission(c),
    });
  });

  /**
   * « Enregistrer un encaissement » depuis le plan : le geste existant de la carte (FACT_MANAGE_INVOICING).
   * Le serveur affecte ensuite lui-même l'encaissement VALIDÉ aux échéances, dans l'ordre.
   */
  readonly canRecordPayment = computed(() => {
    this.userStore.permissions();
    return !!this.invoice() && this.userStore.hasPermission('FACT_MANAGE_INVOICING') && this.outstanding() > 0;
  });

  /** Libellés des paliers connus par la chronologie (le plan ne porte que les codes). */
  private readonly stepLabels = computed(() => stepLabelsFrom(this.dunningEvents().data));

  readonly planViews = computed(() => {
    const lang = this.translate.currentLang();
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const labels = this.stepLabels();
    return this.plans().data.map(p => {
      const status = planStatusView(p.status);
      const currency = p.currency ?? this.planCurrency();
      const fmt = (n: number | null | undefined) => formatNativeAmount(n, currency, lang);
      const instalments = [...(p.instalments ?? [])].sort((a, b) => a.seq - b.seq);
      return {
        id:         p.id,
        raw:        p,
        active:     (p.status ?? '').toUpperCase() === 'ACTIVE',
        status:     p.status,
        statusKey:  status.key,
        statusChip: status.chip,
        statusIcon: status.icon,
        total:      fmt(p.totalAmount),
        allocated:  fmt(p.allocatedAmount),
        remaining:  fmt(p.remainingAmount),
        progress:   t('RECOUVREMENT.PLAN.PROGRESS', { paid: paidCount(instalments), total: instalments.length }),
        created:    t('RECOUVREMENT.PLAN.CREATED_BY_AT', {
          by: p.createdByName?.trim() || (p.createdBy != null ? this.userLabel(p.createdBy) : '—'),
          at: formatDate(p.createdAt, lang) }),
        graceDays:  p.graceDays ?? 0,
        step:       p.stepAtCreation ? stepCodeLabel(p.stepAtCreation, labels, lang) : '',
        notes:      p.notes?.trim() ?? '',
        ended:      p.completedAt ? t('RECOUVREMENT.PLAN.COMPLETED_AT', { at: formatDate(p.completedAt, lang) })
                  : p.brokenAt    ? t('RECOUVREMENT.PLAN.BROKEN_AT',    { at: formatDate(p.brokenAt, lang) })
                  : p.cancelledAt ? t('RECOUVREMENT.PLAN.CANCELLED_AT', { at: formatDate(p.cancelledAt, lang) })
                  : '',
        cancelReason: p.cancelReason?.trim() ?? '',
        resumed:    p.resumedOn
          ? (p.resumeStepCode
              ? t('RECOUVREMENT.PLAN.RESUMED_STEP', { step: stepCodeLabel(p.resumeStepCode, labels, lang), at: formatDate(p.resumedOn, lang) })
              : t('RECOUVREMENT.PLAN.RESUMED_NONE', { at: formatDate(p.resumedOn, lang) }))
          : '',
        instalments: instalments.map(i => {
          const v = instalmentStatusView(i);
          return {
            id: i.id, seq: i.seq, due: formatDate(i.dueDate, lang), amount: fmt(i.amount),
            paid: (i.paidAmount ?? 0) > 0 ? fmt(i.paidAmount) : '',
            statusKey: v.key, chip: v.chip, icon: v.icon,
            when: i.paidAt ? t('RECOUVREMENT.PLAN.PAID_AT', { at: formatDate(i.paidAt, lang) })
                : i.missedAt ? t('RECOUVREMENT.PLAN.MISSED_AT', { at: formatDate(i.missedAt, lang) }) : '',
          };
        }),
      };
    });
  });

  // ── Éditeur de plan ──────────────────────────────────────────────────────
  readonly planEditorOpen = signal(false);
  readonly planRows       = signal<InstalmentDraft[]>([]);
  readonly planNotes      = signal('');
  readonly planError      = signal<string | null>(null);
  readonly planBusy       = signal(false);
  readonly maxInstalments = MAX_INSTALMENTS;
  /** Jour de saisie, `AAAA-MM-JJ` : plancher des dates d'échéance. */
  readonly planToday = isoOfDate(new Date());

  /** Le plan saisi, revérifié à chaque frappe : erreurs de ligne, total courant, écart au reste dû. */
  readonly planCheck = computed(() => checkPlanDraft(this.planRows(), this.amountDue(), this.planCurrency(), this.planToday));

  readonly planTotals = computed(() => {
    const check = this.planCheck();
    const lang = this.translate.currentLang();
    const currency = this.planCurrency();
    return {
      due:        formatNativeAmount(this.amountDue(), currency, lang),
      total:      formatNativeAmount(check.total, currency, lang),
      difference: check.difference != null ? formatNativeAmount(Math.abs(check.difference), currency, lang) : '—',
      balanced:   check.balanced,
      over:       check.difference != null && check.difference < 0,
    };
  });

  readonly activePlanView = computed(() => this.planViews().find(v => v.active) ?? null);
  readonly pastPlanViews  = computed(() => this.planViews().filter(v => !v.active));

  /** L'erreur d'un champ d'une ligne, traduite (ou `undefined` : pas d'erreur sur ce champ). */
  planFieldError(index: number, field: keyof InstalmentDraft): string | undefined {
    const key = this.planCheck().rowErrors[index];
    return key && instalmentErrorField(key) === field ? this.translate.instant(key) : undefined;
  }

  openPlanEditor(): void {
    if (!this.planActions().canCreate) return;
    this.planRows.set([nextInstalment([], this.amountDue(), this.planCurrency(), this.planToday)]);
    this.planNotes.set('');
    this.planError.set(null);
    this.planBusy.set(false);
    this.planEditorOpen.set(true);
    this.activeTab.set('plan');
  }

  addPlanRow(): void {
    if (this.planRows().length >= MAX_INSTALMENTS) return;
    this.planRows.update(rows => [...rows, nextInstalment(rows, this.amountDue(), this.planCurrency(), this.planToday)]);
    this.planError.set(null);
  }

  removePlanRow(index: number): void {
    this.planRows.update(rows => rows.filter((_, i) => i !== index));
    this.planError.set(null);
  }

  setPlanRow(index: number, field: keyof InstalmentDraft, value: unknown): void {
    this.planRows.update(rows => rows.map((r, i) => (i === index
      ? { ...r, [field]: field === 'dueDate' ? String(value ?? '') : (value as string | number | null) }
      : r)));
    this.planError.set(null);
  }

  /** Répartit le reste dû également sur le nombre d'échéances saisi, mensuellement à partir de la 1re date. */
  splitPlanEvenly(): void {
    const due = this.amountDue();
    if (due == null || due <= 0) return;
    const rows = this.planRows();
    const first = rows[0]?.dueDate && rows[0].dueDate >= this.planToday ? rows[0].dueDate : addMonthsIso(this.planToday, 1);
    this.planRows.set(splitEvenly(due, Math.max(1, rows.length), this.planCurrency(), first));
    this.planError.set(null);
  }

  submitPlan(): void {
    if (this.planBusy()) return;
    const check = this.planCheck();
    const notesErr = planNotesError(this.planNotes());
    if (check.errorKey || !check.instalments || notesErr) {
      const key = check.errorKey ?? notesErr ?? 'RECOUVREMENT.PLAN.ERRORS.TOTAL_MISMATCH';
      this.planError.set(this.translate.instant(key, { n: (check.index ?? 0) + 1, max: MAX_INSTALMENTS }));
      return;
    }
    this.planBusy.set(true);
    this.planSvc.create(this.invoiceId, {
      instalments: check.instalments, notes: this.planNotes().trim() || null,
    }).subscribe({
      next: () => {
        this.planBusy.set(false);
        this.planEditorOpen.set(false);
        this.toast.success(this.translate.instant('RECOUVREMENT.PLAN.CREATED'));
        this.refresh();
      },
      error: e => {
        this.planBusy.set(false);
        this.planError.set(e?.error?.message ?? this.translate.instant('RECOUVREMENT.PLAN.ERRORS.SAVE'));
      },
    });
  }

  // ── Annulation du plan (motif obligatoire) ───────────────────────────────
  private readonly planCancelTpl = viewChild.required<TemplateRef<unknown>>('planCancelTpl');
  readonly planCancelReason = signal('');
  readonly planCancelError  = signal<string | null>(null);

  openPlanCancel(plan: PaymentPlanDto): void {
    if (!this.planActions().canCancel) return;
    this.planCancelReason.set('');
    this.planCancelError.set(null);
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: t('RECOUVREMENT.PLAN.CANCEL_TITLE'),
      icon: 'block',
      size: 'md',
      body: this.planCancelTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: t('RECOUVREMENT.CASE.CANCEL_REQUEST.KEEP'), variant: 'secondary', action: r => r.close() },
        { label: t('RECOUVREMENT.PLAN.CANCEL_CONFIRM'), variant: 'primary', icon: 'block',
          action: r => this.submitPlanCancel(plan.id, () => r.close()) },
      ],
    });
  }

  private submitPlanCancel(planId: number, close: () => void): void {
    if (this.planBusy()) return;
    const reason = this.planCancelReason().trim();
    const err = cancelReasonError(reason);
    if (err) {
      this.planCancelError.set(this.translate.instant(err, { max: TEXT_MAX }));
      return;
    }
    this.planBusy.set(true);
    this.planSvc.cancel(planId, reason).subscribe({
      next: () => {
        this.planBusy.set(false);
        close();
        this.toast.success(this.translate.instant('RECOUVREMENT.PLAN.CANCELLED'));
        this.refresh();
      },
      error: e => {
        this.planBusy.set(false);
        this.planCancelError.set(e?.error?.message ?? this.translate.instant('PAYMENTS.DETAIL.ACTION_ERROR'));
      },
    });
  }

  // ── Échéancier de relances ────────────────────────────────────────────────

  readonly reminderColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Tri local (relances et encaissements de la facture arrivent entiers, sans
    // pagination), sur les valeurs brutes : les dates sont formatées pour l'affichage.
    const src = (row: TableRow) => row['_source'] as ReminderDto;
    return [
      { key: 'type',      label: t('PAYMENTS.DETAIL.REMINDERS.COL_TYPE'),      type: 'custom', sortable: true,
        sortAccessor: row => src(row).offsetDays },
      { key: 'scheduled', label: t('PAYMENTS.DETAIL.REMINDERS.COL_SCHEDULED'), type: 'text',   sortable: true,
        sortAccessor: row => src(row).scheduledDate },
      { key: 'sent',      label: t('PAYMENTS.DETAIL.REMINDERS.COL_SENT'),      type: 'text',   sortable: true,
        sortAccessor: row => src(row).sentAt },
      // En attente, puis suspendue, puis envoyée — l'ordre du cycle d'une relance.
      { key: 'state',     label: t('PAYMENTS.DETAIL.REMINDERS.COL_STATUS'),    type: 'custom', sortable: true,
        sortAccessor: row => REMINDER_STATE_RANK[row['_state'] as keyof typeof REMINDER_STATE_RANK] ?? 0 },
    ];
  });

  readonly reminderRows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);

    return newestFirst(this.reminders(), x => x.scheduledDate, x => x.id).map(r => {
      // Le libellé vient de la règle : les paliers sont configurables, leur liste n'est
      // plus connue à la compilation. Sans règle, la relance vient d'un échéancier retiré
      // depuis — elle est nommée comme telle, avec son code en second plan, plutôt
      // qu'affichée sous la forme brute « J_PLUS_30 » ou effacée de l'historique.
      const label = lang === 'en' ? r.labelEn : r.labelFr;
      return {
        id: r.id,
        _source: r,
        _label:   label ?? t('PAYMENTS.DETAIL.REMINDERS.RETIRED_STAGE'),
        _code:    label ? '' : r.reminderType,
        _offset:  offsetLabel(r.offsetDays, t),
        scheduled: formatDate(r.scheduledDate, lang),
        sent:      formatDate(r.sentAt, lang),
        // Rendus par le gabarit projeté : la pastille et son motif de suspension. F.06 : une ligne
        // traitée par le recouvrement (proposition créée, palier dépassé) n'est pas « envoyée ».
        _state:  reminderRowState(r),
        _reason: r.suspensionReason ?? '',
      };
    });
  });

  /**
   * Recherche de la barre au-dessus de l'échéancier — filtre local (liste entière).
   * Les accesseurs de tri lisent des valeurs brutes (décalage, rang) : la recherche lit
   * plutôt le texte affiché par les gabarits (palier, pastille de statut, motif).
   */
  readonly reminderSearch = signal('');
  readonly filteredReminderRows = computed(() => {
    const t = (k: string) => this.translate.instant(k);
    const STATE_KEY: Record<string, string> = {
      proposal:   'RECOUVREMENT.REMINDER_STATE.PROPOSAL',
      stepPassed: 'RECOUVREMENT.REMINDER_STATE.STEP_PASSED',
      sent:      'PAYMENTS.DETAIL.REMINDERS.STATUS_SENT',
      suspended: 'PAYMENTS.DETAIL.REMINDERS.STATUS_SUSPENDED',
      pending:   'PAYMENTS.DETAIL.REMINDERS.STATUS_PENDING',
    };
    const columns = this.reminderColumns().map((c): TableColumn => {
      if (c.key === 'type')  return { ...c, sortAccessor: row => `${row['_label']} ${row['_offset']} ${row['_code']}` };
      if (c.key === 'state') return { ...c, sortAccessor: row => `${t(STATE_KEY[row['_state'] as string] ?? '')} ${row['_reason']}` };
      return { ...c, sortAccessor: undefined };
    });
    return searchTableRows(this.reminderRows(), columns, this.reminderSearch());
  });

  readonly reminderConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    false,
      loading:      false,
      emptyMessage: this.translate.instant('PAYMENTS.DETAIL.REMINDERS.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  // ── Encaissements reçus ───────────────────────────────────────────────────

  /**
   * Quatre colonnes plutôt que cinq : la référence bancaire glisse sous le mode de
   * règlement (elle ne se lit jamais sans lui), et la date de saisie sous la date de
   * valeur. Cela laisse une colonne pleine aux **notes**, que la table n'affichait pas
   * du tout — c'est pourtant la seule trace écrite de ce qui a été convenu avec le client
   * (« virement annoncé », « chèque reçu, à déposer »), et le recouvrement la cherche.
   */
  readonly paymentColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as InvoicePaymentDto;
    return [
      { key: 'date',   label: t('PAYMENTS.DETAIL.PAYMENTS.COL_DATE'),   type: 'custom', sortable: true,
        sortAccessor: row => src(row).paymentDate },
      { key: 'method', label: t('PAYMENTS.DETAIL.PAYMENTS.COL_METHOD'), type: 'custom', sortable: true,
        sortAccessor: row => row['_method'] as string },
      { key: 'notes',  label: t('PAYMENTS.DETAIL.PAYMENTS.COL_NOTES'),  type: 'text',   sortable: true },
      { key: 'amount', label: t('PAYMENTS.DETAIL.PAYMENTS.COL_AMOUNT'), type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => src(row).amountLocal },
    ];
  });

  readonly paymentRows = computed<TableRow[]>(() => {
    const lang   = this.translate.currentLang();
    const devise = this.invoice()?.devise ?? '';
    return this.payments().map(p => ({
      id:     p.id,
      _source: p,
      notes:  p.notes?.trim() || '—',
      amount: this.currency.transform(p.amountLocal, p.currency || devise, p.paymentDate),
      // Rendus par les gabarits projetés : chacun une valeur et sa précision en dessous.
      _date:       formatDate(p.paymentDate, lang),
      _recordedAt: p.recordedAt
        ? this.translate.instant('PAYMENTS.DETAIL.PAYMENTS.RECORDED_AT',
            { date: formatDate(p.recordedAt, lang) })
        : '',
      _method: this.paymentModeLabel(p.paymentMethod),
      _ref:    p.bankReference?.trim() || '',
      _channel: this.channelText(p),
      _document: !!p.hasSourceDocument && this.canReadReceiptDocument(),
      _sourceRef: p.sourceDocumentRef?.trim() || '',
      _badge:  receiptStatusBadge(p.validationStatus),
      _validationNote: p.validationNote ?? '',
    }));
  });

  /**
   * Recherche de la barre au-dessus des encaissements — filtre local (liste entière),
   * sur le texte affiché (dates formatées, mode + référence, montant formaté).
   */
  readonly paymentSearch = signal('');
  readonly filteredPaymentRows = computed(() => {
    const columns = this.paymentColumns().map((c): TableColumn => {
      if (c.key === 'date')   return { ...c, sortAccessor: row => `${row['_date']} ${row['_recordedAt']}` };
      if (c.key === 'method') return { ...c, sortAccessor: row => `${row['_method']} ${row['_ref']}` };
      return { ...c, sortAccessor: undefined };
    });
    return searchTableRows(this.paymentRows(), columns, this.paymentSearch());
  });

  /**
   * Le pied de l'onglet « encaissements » : facturé − encaissé = reste dû, dans l'ordre
   * du calcul. Chaque montant porte son propre libellé au-dessus de lui — l'ancien pied
   * en alignait un seul, « TOTAL », deux éléments avant la valeur qu'il nommait.
   */
  readonly paymentTotals = computed<{ label: string; value: string; tone: string }[]>(() => {
    const inv = this.invoice();
    if (!inv) return [];
    return [
      { label: 'PAYMENTS.DETAIL.KPI.AMOUNT',
        value: this.currency.transform(inv.montantTtc, inv.devise, this.invAt()), tone: 'text-on-surface' },
      { label: 'PAYMENTS.DETAIL.PAYMENTS.TOTAL',
        value: this.collectedText(), tone: 'text-teal' },
      { label: 'PAYMENTS.DETAIL.KPI.OUTSTANDING',
        value: this.currency.transform(this.outstanding(), inv.devise, 'stock'),
        // Classes littérales et complètes (§3). Un reste dû nul est une facture soldée,
        // pas un avertissement.
        tone: this.outstanding() > 0 ? 'text-warning' : 'text-on-surface-variant' },
    ];
  });

  readonly paymentConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader:   false,
      hoverable:    false,
      loading:      false,
      emptyMessage: this.translate.instant('PAYMENTS.DETAIL.PAYMENTS.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  // ═══ Chargement ═══════════════════════════════════════════════════════════

  ngOnInit(): void {
    if (!this.invoiceId) {
      this.loading.set(false);
      this.error.set(this.translate.instant('PAYMENTS.DETAIL.LOAD_ERROR'));
      return;
    }
    this.load();
  }

  /**
   * Un seul `forkJoin` : les trois listes composent une même lecture, et les afficher
   * l'une après l'autre ferait sauter les indicateurs (le reste dû dépend des
   * encaissements). `getReminders` / `getPayments` avalent déjà leurs erreurs et
   * renvoient `[]`, donc seule la facture peut faire échouer l'écran.
   *
   * F.06 WP1F.2 : le dossier (litiges, contentieux, perte) est lu en même temps, chaque section
   * à part (`asSection`) — un 403 masque la section, il ne casse jamais la page. Un 403 sur la
   * facture elle-même fait passer la page en mode réduit (`invoiceForbidden`).
   */
  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.invoiceForbidden.set(false);
    forkJoin({
      main: forkJoin({
        invoice:   this.svc.getInvoice(this.invoiceId),
        reminders: this.svc.getReminders(this.invoiceId),
        payments:  this.svc.getPayments(this.invoiceId),
      }).pipe(
        map(ok => ({ ok, err: null as unknown })),
        catchError((err: unknown) => of({ ok: null, err })),
      ),
      kase: this.caseSections(),
    }).subscribe(({ main, kase }) => {
      this.applyCase(kase);
      if (main.ok) {
        const { invoice, reminders, payments } = main.ok;
        this.invoice.set(invoice);
        this.reminders.set(reminders);
        this.payments.set(payments);
        this.listSvc.getListValues('PAYMENT_METHOD', invoice.paysId)
          .subscribe(values => this.paymentMethods.set(values));
        this.loadAgingBounds(invoice.paysId);
      } else if (main.err instanceof HttpErrorResponse && main.err.status === 403) {
        this.invoiceForbidden.set(true);
      } else {
        this.error.set(this.translate.instant('PAYMENTS.DETAIL.LOAD_ERROR'));
      }
      this.loading.set(false);
      this.handleActionParam();
    });
  }

  /**
   * Les sections du dossier, chacune tolérante au 403 : litiges, demandes, créance (404 = pas de
   * créance, repli sur le calcul local) et chronologie de relance.
   */
  private caseSections() {
    return forkJoin({
      disputes:    asSection(this.caseSvc.disputes(this.invoiceId), [] as DisputeCaseDto[]),
      contentious: asSection(this.caseSvc.contentiousHistory(this.invoiceId), [] as ContentiousRequestDto[]),
      writeOffs:   asSection(this.caseSvc.writeOffHistory(this.invoiceId), [] as WriteOffRequestDto[]),
      receivable:  asOptionalSection(this.caseSvc.receivable(this.invoiceId)),
      events:      asSection(this.caseSvc.dunningEvents(this.invoiceId), [] as DunningEventHistoryDto[]),
      plans:       asSection(this.planSvc.history(this.invoiceId), [] as PaymentPlanDto[]),
      overrides:   asSection(this.caseSvc.overrideHistory(this.invoiceId), [] as DunningOverrideRequestDto[]),
    });
  }

  private applyCase(kase: {
    disputes: SectionResult<DisputeCaseDto[]>;
    contentious: SectionResult<ContentiousRequestDto[]>;
    writeOffs: SectionResult<WriteOffRequestDto[]>;
    receivable: SectionResult<ReceivableSummaryDto | null>;
    events: SectionResult<DunningEventHistoryDto[]>;
    plans: SectionResult<PaymentPlanDto[]>;
    overrides: SectionResult<DunningOverrideRequestDto[]>;
  }): void {
    this.disputes.set(kase.disputes);
    this.contentious.set(kase.contentious);
    this.writeOffs.set(kase.writeOffs);
    this.receivable.set(kase.receivable);
    this.dunningEvents.set(kase.events);
    this.plans.set(kase.plans);
    this.overrideRequests.set(kase.overrides);
  }

  /** Bornes de l'entité (`/recouvrement/settings`, FACT_VIEW_PAYMENT) ; refusé → pas de tranche. */
  private loadAgingBounds(paysId: number | null | undefined): void {
    if (paysId == null) return;
    this.caseSvc.settings(paysId).subscribe({
      next:  s => this.agingBounds.set(Array.isArray(s?.agingBounds) ? s.agingBounds : null),
      error: () => this.agingBounds.set(null),
    });
  }

  /**
   * `?action=contentious` (bouton « Demander le contentieux » de la file) : ouvre la demande une
   * fois le dossier chargé, puis retire le paramètre pour qu'un rechargement ne la rouvre pas.
   */
  private actionHandled = false;
  private handleActionParam(): void {
    if (this.actionHandled) return;
    this.actionHandled = true;
    if (this.route.snapshot.queryParamMap.get('action') !== 'contentious') return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.activeTab.set('approvals');
    if (this.showRequestContentious()) {
      this.openContentiousRequest();
    } else if (!this.canAct()) {
      this.toast.warning(this.translate.instant('RECOUVREMENT.CASE.CONTENTIOUS.NO_PERMISSION'));
    } else {
      this.toast.warning(this.translate.instant('RECOUVREMENT.CASE.CONTENTIOUS.NOT_AVAILABLE'));
    }
  }

  /** Rechargement partiel après une action — la page reste affichée pendant. */
  private refresh(): void {
    this.refreshCase();
    if (this.invoiceForbidden()) return;
    forkJoin({
      invoice:   this.svc.getInvoice(this.invoiceId),
      reminders: this.svc.getReminders(this.invoiceId),
      payments:  this.svc.getPayments(this.invoiceId),
    }).subscribe({
      next: ({ invoice, reminders, payments }) => {
        this.invoice.set(invoice);
        this.reminders.set(reminders);
        this.payments.set(payments);
      },
      error: () => this.actionError.set(this.translate.instant('PAYMENTS.DETAIL.LOAD_ERROR')),
    });
  }

  private refreshCase(): void {
    this.caseSections().subscribe(kase => this.applyCase(kase));
  }

  // ═══ Actions ══════════════════════════════════════════════════════════════

  // ── Dossier : litige, contentieux, perte ─────────────────────────────────

  openDispute(): void {
    // Montant contesté par défaut = tout le reste dû (le serveur fait de même sans montant).
    const due = this.amountDue();
    this.openCaseForm('dispute', 'RECOUVREMENT.CASE.DISPUTE.OPEN_TITLE', 'report',
      'RECOUVREMENT.CASE.DISPUTE.OPEN_CONFIRM', due != null ? round3(due) : null);
  }

  openResolveDispute(): void {
    this.openCaseForm('resolve', 'RECOUVREMENT.CASE.DISPUTE.RESOLVE_TITLE', 'gavel',
      'RECOUVREMENT.CASE.DISPUTE.RESOLVE_CONFIRM', null);
  }

  openContentiousRequest(): void {
    this.openCaseForm('contentious', 'RECOUVREMENT.CASE.CONTENTIOUS.TITLE', 'gavel',
      'RECOUVREMENT.CASE.CONTENTIOUS.CONFIRM', null);
  }

  openWriteOffRequest(): void {
    const due = this.amountDue();
    this.openCaseForm('writeOff', 'RECOUVREMENT.CASE.WRITE_OFF.TITLE', 'money_off',
      'RECOUVREMENT.CASE.WRITE_OFF.CONFIRM', due != null ? round3(due) : null);
  }

  private openCaseForm(form: CaseForm, titleKey: string, icon: string, confirmKey: string,
                       amount: number | null): void {
    this.actionError.set(null);
    this.caseForm.set(form);
    this.formText.set('');
    this.formAmount.set(amount);
    this.formError.set(null);
    this.formBusy.set(false);
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: t(titleKey),
      icon,
      size: 'md',
      body: this.caseFormTpl(),
      closeOnBackdrop: false,
      minWidth: '360px',
      buttons: [
        { label: t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t(confirmKey), variant: 'primary', icon,
          action: r => this.submitCaseForm(() => r.close()) },
      ],
    });
  }

  /** Validation locale (mêmes bornes que le serveur), puis appel ; la modale reste ouverte en cas d'erreur. */
  private submitCaseForm(close: () => void): void {
    if (this.formBusy()) return;
    const form = this.caseForm();
    const text = this.formText().trim();
    const amount = parseAmount(this.formAmount());
    let err: string | null = null;
    switch (form) {
      case 'dispute':
        err = disputeReasonError(text) ?? amountError(amount, this.formAmountMax());
        break;
      case 'resolve':
        err = text.length > DISPUTE_REASON_MAX ? 'RECOUVREMENT.CASE.ERRORS.REASON_MAX' : null;
        break;
      case 'contentious':
        err = rationaleError(text);
        break;
      case 'writeOff':
        err = amountError(amount, this.formAmountMax()) ?? rationaleError(text);
        break;
    }
    if (err) {
      this.formError.set(this.translate.instant(err, { min: RATIONALE_MIN, max: TEXT_MAX }));
      return;
    }
    const call = (() => {
      switch (form) {
        case 'dispute':     return this.caseSvc.openDispute(this.invoiceId, { reason: text, disputedAmount: amount });
        case 'resolve':     return this.caseSvc.resolveDispute(this.invoiceId, text || null);
        case 'contentious': return this.caseSvc.requestContentious(this.invoiceId, { rationale: text });
        case 'writeOff':    return this.caseSvc.requestWriteOff(this.invoiceId, { amount: amount!, rationale: text });
      }
    })();
    this.formBusy.set(true);
    call.subscribe({
      next: () => {
        this.formBusy.set(false);
        close();
        this.toast.success(this.translate.instant(`RECOUVREMENT.CASE.SUCCESS.${form.toUpperCase()}`));
        if (form === 'contentious' || form === 'writeOff') this.activeTab.set('approvals');
        if (form === 'dispute' || form === 'resolve') this.activeTab.set('disputes');
        this.refresh();
      },
      error: e => {
        this.formBusy.set(false);
        this.formError.set(e?.error?.message ?? this.translate.instant('PAYMENTS.DETAIL.ACTION_ERROR'));
      },
    });
  }

  cancelContentious(id: number): void {
    this.confirmCancel(() => this.caseSvc.cancelContentious(id));
  }

  cancelWriteOff(id: number): void {
    this.confirmCancel(() => this.caseSvc.cancelWriteOff(id));
  }

  private confirmCancel(call: () => Observable<unknown>): void {
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: t('RECOUVREMENT.CASE.CANCEL_REQUEST.TITLE'),
      icon: 'undo',
      body: t('RECOUVREMENT.CASE.CANCEL_REQUEST.TEXT'),
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: t('RECOUVREMENT.CASE.CANCEL_REQUEST.KEEP'), variant: 'secondary', action: r => r.close() },
        { label: t('RECOUVREMENT.CASE.CANCEL_REQUEST.CONFIRM'), variant: 'primary', icon: 'undo',
          action: r => {
            r.close();
            call().subscribe({
              next: () => { this.toast.success(t('RECOUVREMENT.CASE.SUCCESS.CANCELLED')); this.refreshCase(); },
              error: e => this.toast.error(e?.error?.message ?? t('PAYMENTS.DETAIL.ACTION_ERROR')),
            });
          } },
      ],
    });
  }

  openPaymentModal(): void {
    this.actionError.set(null);
    const inv = this.invoice();
    if (inv) this.paymentModal().open(inv, () => this.refresh());
  }

  openSuspend(): void {
    this.actionError.set(null);
    this.suspendReason.set('');
    this.showSuspendForm.set(true);
  }

  confirmSuspend(): void {
    this.svc.suspendReminders(this.invoiceId, this.suspendReason().trim() || null).subscribe({
      next:  () => { this.showSuspendForm.set(false); this.refresh(); },
      error: err => this.actionError.set(err?.error?.message
        ?? this.translate.instant('PAYMENTS.DETAIL.ACTION_ERROR')),
    });
  }

  reactivate(): void {
    this.actionError.set(null);
    this.svc.reactivateReminders(this.invoiceId).subscribe({
      next:  () => this.refresh(),
      error: err => this.actionError.set(err?.error?.message
        ?? this.translate.instant('PAYMENTS.DETAIL.ACTION_ERROR')),
    });
  }

  /** Fiche de recouvrement en Excel : identité et indicateurs, relances, encaissements. */
  exportExcel(): void {
    const num = this.invoice()?.invoiceNumber ?? String(this.invoiceId);
    this.exportSvc.download(this.exportSvc.recouvrementDetail(this.invoiceId),
      `Recouvrement_${num.replace(/[^\w.-]+/g, '_')}.xlsx`, this.exporting);
  }

  /** La fiche du **document** — l'autre moitié de l'histoire (lignes, TVA, avoir). */
  goToInvoice(): void {
    this.router.navigate(['../../invoicing', this.invoiceId], { relativeTo: this.route });
  }

  goToAffaire(): void {
    const affaireId = this.invoice()?.affaireId;
    if (affaireId) this.router.navigate(['../../affaires', affaireId], { relativeTo: this.route });
  }

  // ═══ Libellés ═════════════════════════════════════════════════════════════

  private statutLabel(statut: string): string {
    const key = INVOICE_STATUT_CONFIG[statut]?.label;
    return key ? this.translate.instant(key) : statut;
  }

  /**
   * Libellé du mode d'encaissement : d'abord la liste admin `PAYMENT_METHOD` (celle que
   * propose la modale de paiement), puis l'ancienne table i18n pour un code qui n'y est
   * plus, puis le code brut.
   */
  private paymentModeLabel(mode: string | null): string {
    if (!mode) return '—';
    const value = this.paymentMethods().find(m => m.code === mode);
    if (value) return localizedLabel(value.labelFr, value.labelEn, this.translate.currentLang()) ?? mode;
    const key = PAYMENT_MODES[mode];
    return key ? this.translate.instant(key) : mode;
  }

  /** « SWIFT international · MT103 … » — le canal et son détail (F.06 WP1F.3). */
  private channelText(p: InvoicePaymentDto): string {
    const key = channelLabelKey(p.channel ?? null);
    if (!key) return '';
    return [this.translate.instant(key), ...channelDetailParts(p)].join(' · ');
  }

  // ── Pièce justificative (F.06 WP1F.3) ─────────────────────────────────────

  private readonly receiptSvc = inject(ReceiptService);

  /** Lecture de la pièce : FACT_VIEW_PAYMENT ou FACT_VALIDATE_MANUAL_RECEIPT. */
  private canReadReceiptDocument(): boolean {
    this.userStore.permissions();
    return this.userStore.hasPermission('FACT_VIEW_PAYMENT') || this.userStore.hasPermission('FACT_VALIDATE_MANUAL_RECEIPT');
  }

  downloadReceiptDocument(paymentId: number): void {
    this.receiptSvc.downloadDocument(paymentId).subscribe({
      next: ({ blob, filename }) => saveBlob(blob, filename),
      error: () => this.toast.error(this.translate.instant('RECOUVREMENT.RECEIPTS.DOCUMENT_ERROR')),
    });
  }
}
