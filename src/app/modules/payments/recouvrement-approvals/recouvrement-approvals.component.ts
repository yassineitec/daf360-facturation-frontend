import { Component, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, catchError, of } from 'rxjs';
import {
  ButtonComponent, FormFieldComponent, ModalService, PageComponent, PageHeaderComponent,
  PaginationComponent, SectionCardComponent, TabsComponent,
} from '@khalilrebhiitec/daf360';
import type { BadgeVariant, TabItem } from '@khalilrebhiitec/daf360';

import { RecouvrementCaseService } from './recouvrement-case.service';
import type {
  ApprovalHistoryItemDto, ContentiousRequestDto, ContentiousSide, WriteOffRequestDto,
} from './recouvrement-case.model';
import {
  REQUEST_BADGE, TEXT_MAX, canRejectContentious, contentiousApproveSides, contentiousSteps,
  rejectNoteError,
} from './recouvrement-case.logic';
import {
  HISTORY_PAGE_SIZE, historyKind, historyRangeInvalid, inboxPaysParam, keepInScope, pageCount,
} from './recouvrement-approvals.logic';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';
import { PermissionDirective } from '../../../shared/permission.directive';
import { formatDate } from '../payments-display';
import type { DunningOverrideRequestDto } from '../recouvrement-queue/recouvrement-dunning.model';
import {
  communicationHref, overrideDecisionActions, overrideStepLabel, stepLabelsForPays,
} from '../recouvrement-escalation/escalation.logic';
import { serverMessage } from '../recouvrement-format';
import { ReminderRuleService } from '../reminder-rule.service';
import type { ReminderRule } from '../reminder-rule.model';

/** Ouvrir la fiche d'une facture (route `:id`, payments.routes.ts). */
const DETAIL_PERMISSIONS = [
  'FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE',
  'FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD', 'FACT_APPROVE_WRITE_OFF',
  'FACT_APPROVE_DUNNING_OVERRIDE',
];

type Decision =
  | { kind: 'contentious'; action: 'approve'; side: ContentiousSide; request: ContentiousRequestDto }
  | { kind: 'contentious'; action: 'reject'; request: ContentiousRequestDto }
  | { kind: 'writeOff'; action: 'approve' | 'reject'; request: WriteOffRequestDto }
  | { kind: 'override'; action: 'approve' | 'reject'; request: DunningOverrideRequestDto };

const CHIP_CLASS: Record<string, string> = {
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  danger:  'bg-danger/10 text-danger',
  neutral: 'bg-surface-container text-on-surface-variant',
};

/**
 * Boîte d'approbation du recouvrement — `/finance/recouvrement/approvals` (F.06 WP1F.4).
 *
 * Onglet « À décider » : les demandes PENDING de contentieux (côtés RH / CD actionnables) et de
 * passage en perte que le serveur renvoie pour l'appelant (`GET /recouvrement/approvals/inbox`,
 * périmètre pays du drapeau). Un bouton par côté que l'utilisateur peut approuver ; refus avec
 * note obligatoire ; chaque décision est confirmée.
 *
 * Onglet « Historique » (lecture seule) : `GET /recouvrement/approvals/history` — les demandes
 * décidées (approuvées, refusées, annulées) du périmètre, la plus récente d'abord, paginées par le
 * serveur, filtrables par période de décision. Contentieux, pertes et — phase 2, lot backend BG-P2 —
 * sauts d'étape (`OVERRIDE`) mêlés, chacun avec son badge ; un approbateur des seuls sauts d'étape
 * n'y voit que les siens (le serveur filtre).
 */
@Component({
  selector: 'app-recouvrement-approvals',
  imports: [
    TranslatePipe, PermissionDirective, PageComponent, PageHeaderComponent, ButtonComponent,
    SectionCardComponent, TabsComponent, FormFieldComponent, NgTemplateOutlet, PaginationComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-approvals.component.html',
})
export class RecouvrementApprovalsComponent implements OnInit {
  private readonly svc       = inject(RecouvrementCaseService);
  private readonly translate = inject(TranslateService);
  private readonly modals    = inject(ModalService);
  private readonly toast     = inject(ToastService);
  private readonly userStore = inject(UserStore);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);

  /** Ids FINANCE des drapeaux cochés (`178,63`) ; undefined = « Tous les pays ». */
  private readonly headerPaysList = inject(HeaderPaysService).paysList;
  private loadedPaysKey: string | undefined;

  readonly firstLoad = signal(true);
  readonly loading   = signal(false);
  readonly error     = signal<string | null>(null);
  readonly contentious = signal<ContentiousRequestDto[]>([]);
  readonly writeOffs   = signal<WriteOffRequestDto[]>([]);
  /** Phase 2 (WP2F.4) : demandes de saut d'étape (FACT_APPROVE_DUNNING_OVERRIDE). */
  readonly overrides   = signal<DunningOverrideRequestDto[]>([]);
  /** Règles de relance (libellés des paliers) — lues si FACT_VIEW_PAYMENT, sinon codes lisibles. */
  private readonly rules = signal<ReminderRule[]>([]);
  private readonly ruleSvc = inject(ReminderRuleService);

  readonly activeTab = signal<'pending' | 'history'>('pending');

  // ── Historique (lecture seule, paginé serveur) ───────────────────────────
  readonly historyLoading   = signal(false);
  readonly historyLoaded    = signal(false);
  readonly historyForbidden = signal(false);
  readonly historyError     = signal<string | null>(null);
  readonly historyItems     = signal<ApprovalHistoryItemDto[]>([]);
  readonly historyTotal     = signal(0);
  /** Page courante, base 0 (comme `daf-pagination` et le serveur). */
  readonly historyPage      = signal(0);
  readonly historySize      = signal(HISTORY_PAGE_SIZE);
  readonly historyPageSizes = [10, 20, 50];
  /** Période de décision, `yyyy-MM-dd` (champs date), vide = pas de borne. */
  readonly historyFrom      = signal('');
  readonly historyTo        = signal('');
  readonly historyRangeError = computed(() => historyRangeInvalid(this.historyFrom(), this.historyTo()));
  readonly historyPages     = computed(() => pageCount(this.historyTotal(), this.historySize()));

  readonly canOpenDetail = computed(() => {
    this.userStore.permissions();
    return DETAIL_PERMISSIONS.some(p => this.userStore.hasPermission(p));
  });

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    return [
      { id: 'pending', label: this.translate.instant('RECOUVREMENT.APPROVALS.TABS.PENDING'),
        count: (this.contentious().length + this.writeOffs().length + this.overrides().length) || null },
      { id: 'history', label: this.translate.instant('RECOUVREMENT.APPROVALS.TABS.HISTORY') },
    ];
  });

  /** Changement de drapeau : recharger la boîte. */
  private readonly followHeaderCountry = effect(() => {
    const key = this.headerPaysList() ?? '';
    untracked(() => {
      if (key === this.loadedPaysKey) return;
      this.loadedPaysKey = key;
      this.load();
    });
  });

  ngOnInit(): void {
    this.loadedPaysKey = this.headerPaysList() ?? '';
    this.load();
    // Libellés des paliers des sauts d'étape ; refusé (sans FACT_VIEW_PAYMENT) → codes rendus lisibles.
    if (this.userStore.hasPermission('FACT_APPROVE_DUNNING_OVERRIDE')) {
      this.ruleSvc.list().pipe(catchError(() => of([] as ReminderRule[]))).subscribe(r => this.rules.set(r ?? []));
    }
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const scope = this.headerPaysList() ?? null;
    this.svc.inbox(inboxPaysParam(scope)).subscribe({
      next: inbox => {
        const contentious = keepInScope(inbox?.contentious ?? [], scope);
        const writeOffs = keepInScope(inbox?.writeOffs ?? [], scope);
        this.contentious.set(contentious);
        this.writeOffs.set(writeOffs);
        this.overrides.set(keepInScope(inbox?.overrides ?? [], scope));
        this.loading.set(false);
        this.firstLoad.set(false);
        if (this.activeTab() === 'history') this.loadHistory();
      },
      error: err => {
        this.error.set(serverMessage(err, this.translate.instant('RECOUVREMENT.APPROVALS.LOAD_ERROR')));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  onTab(id: string): void {
    this.activeTab.set(id === 'history' ? 'history' : 'pending');
    if (id === 'history') this.loadHistory();
  }

  /**
   * Une page de l'historique des décisions. Un seul pays coché → `paysId` ; plusieurs → tout le
   * périmètre serveur puis filtre local (le total reste celui du serveur). Une période incohérente
   * (début après fin) n'est pas envoyée.
   */
  loadHistory(): void {
    if (this.historyRangeError()) return;
    const scope = this.headerPaysList() ?? null;
    this.historyLoading.set(true);
    this.historyError.set(null);
    this.svc.approvalHistory({
      paysId: inboxPaysParam(scope),
      from:   this.historyFrom() || null,
      to:     this.historyTo() || null,
      page:   this.historyPage(),
      size:   this.historySize(),
    }).subscribe({
      next: res => {
        this.historyForbidden.set(false);
        this.historyItems.set(keepInScope(res?.items ?? [], scope));
        this.historyTotal.set(res?.total ?? 0);
        this.historyLoading.set(false);
        this.historyLoaded.set(true);
      },
      error: (err: unknown) => {
        const forbidden = err instanceof HttpErrorResponse && err.status === 403;
        this.historyForbidden.set(forbidden);
        this.historyItems.set([]);
        this.historyTotal.set(0);
        this.historyError.set(forbidden ? null : this.translate.instant('RECOUVREMENT.APPROVALS.HISTORY_ERROR'));
        this.historyLoading.set(false);
        this.historyLoaded.set(true);
      },
    });
  }

  onHistoryPage(page: number): void {
    this.historyPage.set(page);
    this.loadHistory();
  }

  onHistorySize(size: number): void {
    this.historySize.set(size);
    this.historyPage.set(0);
    this.loadHistory();
  }

  /** Changement de période : retour à la première page. */
  onHistoryRange(which: 'from' | 'to', value: unknown): void {
    (which === 'from' ? this.historyFrom : this.historyTo).set(typeof value === 'string' ? value : '');
    this.historyPage.set(0);
    this.loadHistory();
  }

  clearHistoryRange(): void {
    this.historyFrom.set('');
    this.historyTo.set('');
    this.historyPage.set(0);
    this.loadHistory();
  }

  // ── Cartes ────────────────────────────────────────────────────────────────

  readonly contentiousCards = computed(() => this.contentious().map(r => this.contentiousCard(r, true)));
  readonly writeOffCards    = computed(() => this.writeOffs().map(r => this.writeOffCard(r)));
  readonly overrideCards    = computed(() => this.overrides().map(r => this.overrideCard(r)));
  /** Une carte par décision, contentieux, pertes et sauts d'étape mêlés dans l'ordre du serveur (plus récente d'abord). */
  readonly historyCards = computed(() => {
    const lang = this.translate.currentLang();
    // `card` : le contexte des gabarits de carte, lu sans type par `let-c`.
    return this.historyItems().flatMap((item): { key: string; kind: 'contentious' | 'writeOff' | 'override'; decidedAt: string; card: object }[] => {
      const decidedAt = item.decidedAt ? formatDate(item.decidedAt, lang) : '';
      switch (historyKind(item)) {
        case 'writeOff':
          return [{ key: `W${item.id}`, kind: 'writeOff', decidedAt, card: this.writeOffCard(item.writeOff!) }];
        case 'contentious':
          return [{ key: `C${item.id}`, kind: 'contentious', decidedAt, card: this.contentiousCard(item.contentious!, false) }];
        case 'override':
          return [{ key: `O${item.id}`, kind: 'override', decidedAt, card: this.overrideCard(item.override!, false) }];
        default:
          return [];
      }
    });
  });

  private contentiousCard(r: ContentiousRequestDto, actionable: boolean) {
    const lang = this.translate.currentLang();
    this.userStore.permissions();
    const has = (c: string) => this.userStore.hasPermission(c);
    return {
      raw: r,
      id: r.id,
      invoiceId: r.invoiceId,
      invoice: r.invoiceNumber ?? `#${r.invoiceId}`,
      status: r.status,
      chip: this.chipClass(REQUEST_BADGE[r.status] ?? 'neutral'),
      rationale: r.rationale ?? '',
      requested: this.translate.instant('RECOUVREMENT.CASE.REQUESTED_BY_AT', {
        by: r.requestedByName ?? (r.requestedBy != null ? `#${r.requestedBy}` : '—'),
        at: formatDate(r.requestedAt, lang),
      }),
      steps: contentiousSteps(r).filter(s => s.key !== 'REQUESTED').map(s => ({
        key: s.key,
        state: s.state,
        label: this.translate.instant(`RECOUVREMENT.CASE.STEPS.${s.key}`),
        detail: s.at
          ? (s.by ? this.translate.instant('RECOUVREMENT.CASE.BY_AT', { by: s.by, at: formatDate(s.at, lang) }) : formatDate(s.at, lang))
          : this.translate.instant('RECOUVREMENT.CASE.STEPS.WAITING'),
        note: s.note ?? '',
      })),
      approveSides: actionable ? contentiousApproveSides(r.actionableSides as string[] | null, has) : [],
      canReject: actionable && canRejectContentious(r.actionableSides as string[] | null, has),
    };
  }

  private writeOffCard(r: WriteOffRequestDto) {
    const lang = this.translate.currentLang();
    return {
      raw: r,
      id: r.id,
      invoiceId: r.invoiceId,
      invoice: r.invoiceNumber ?? `#${r.invoiceId}`,
      status: r.status,
      chip: this.chipClass(REQUEST_BADGE[r.status] ?? 'neutral'),
      amount: formatAmount(r.amount, r.currency, lang),
      partial: r.status === 'APPROVED' && r.partial,
      rationale: r.rationale ?? '',
      requested: this.translate.instant('RECOUVREMENT.CASE.REQUESTED_BY_AT', {
        by: r.requestedByName ?? (r.requestedBy != null ? `#${r.requestedBy}` : '—'),
        at: formatDate(r.requestedAt, lang),
      }),
      decided: r.decidedAt
        ? this.translate.instant(r.status === 'REJECTED' ? 'RECOUVREMENT.CASE.WRITE_OFF.REJECTED_BY_AT' : 'RECOUVREMENT.CASE.WRITE_OFF.APPROVED_BY_AT', {
            by: r.decidedByName ?? (r.decidedBy != null ? `#${r.decidedBy}` : '—'), at: formatDate(r.decidedAt, lang) })
        : r.cancelledAt ? this.translate.instant('RECOUVREMENT.CASE.CANCELLED_AT', { at: formatDate(r.cancelledAt, lang) }) : '',
      note: r.decisionNote ?? '',
      ref: r.creditRecordRef ?? '',
    };
  }

  /**
   * Une demande de saut d'étape : palier (libellé porté par la demande, sinon celui des règles),
   * jours ouvrés sans réponse, justification, référence ; décision et note dans l'historique.
   */
  private overrideCard(r: DunningOverrideRequestDto, actionable = true) {
    const lang = this.translate.currentLang();
    this.userStore.permissions();
    const actions = overrideDecisionActions(r, this.userStore.user()?.userId ?? null, c => this.userStore.hasPermission(c));
    return {
      raw: r,
      id: r.id,
      invoiceId: r.invoiceId,
      invoice: r.invoiceNumber ?? `#${r.invoiceId}`,
      status: r.status,
      chip: this.chipClass(REQUEST_BADGE[r.status] ?? 'neutral'),
      step: overrideStepLabel(r, stepLabelsForPays(this.rules(), r.paysId), lang),
      silence: this.translate.instant('RECOUVREMENT.OVERRIDE.SILENCE', {
        n: r.unresponsiveWorkingDays ?? 0, at: formatDate(r.lastActionAt, lang) }),
      rationale: r.rationale ?? '',
      ref: r.communicationRef ?? '',
      href: communicationHref(r.communicationRef),
      requested: this.translate.instant('RECOUVREMENT.CASE.REQUESTED_BY_AT', {
        by: r.requestedByName ?? (r.requestedBy != null ? `#${r.requestedBy}` : '—'),
        at: formatDate(r.requestedAt, lang),
      }),
      decided: r.decidedAt
        ? this.translate.instant(r.status === 'REJECTED' ? 'RECOUVREMENT.OVERRIDE.REJECTED_BY_AT' : 'RECOUVREMENT.OVERRIDE.APPROVED_BY_AT', {
            by: r.decidedByName ?? (r.decidedBy != null ? `#${r.decidedBy}` : '—'), at: formatDate(r.decidedAt, lang) })
        : r.cancelledAt ? this.translate.instant('RECOUVREMENT.CASE.CANCELLED_AT', { at: formatDate(r.cancelledAt, lang) }) : '',
      note: r.decisionNote ?? '',
      canDecide: actionable && actions.canDecide,
      ownRequest: actionable && actions.ownRequest,
    };
  }

  chipClass(variant: BadgeVariant | string): string {
    return CHIP_CLASS[variant] ?? CHIP_CLASS['neutral'];
  }

  openInvoice(invoiceId: number): void {
    this.router.navigate(['..', invoiceId], { relativeTo: this.route });
  }

  // ── Décisions ─────────────────────────────────────────────────────────────

  private readonly decisionTpl = viewChild.required<TemplateRef<unknown>>('decisionTpl');
  readonly decision      = signal<Decision | null>(null);
  readonly decisionNote  = signal('');
  readonly decisionError = signal<string | null>(null);
  readonly decisionBusy  = signal(false);
  readonly textMax = TEXT_MAX;

  approveContentious(r: ContentiousRequestDto, side: ContentiousSide): void {
    this.openDecision({ kind: 'contentious', action: 'approve', side, request: r });
  }
  rejectContentious(r: ContentiousRequestDto): void {
    this.openDecision({ kind: 'contentious', action: 'reject', request: r });
  }
  approveWriteOff(r: WriteOffRequestDto): void {
    this.openDecision({ kind: 'writeOff', action: 'approve', request: r });
  }
  rejectWriteOff(r: WriteOffRequestDto): void {
    this.openDecision({ kind: 'writeOff', action: 'reject', request: r });
  }
  approveOverride(r: DunningOverrideRequestDto): void {
    this.openDecision({ kind: 'override', action: 'approve', request: r });
  }
  rejectOverride(r: DunningOverrideRequestDto): void {
    this.openDecision({ kind: 'override', action: 'reject', request: r });
  }

  /** Clé du titre de la modale de décision. */
  decisionTitleKey(d: Decision): string {
    if (d.kind === 'contentious' && d.action === 'approve') return `RECOUVREMENT.APPROVALS.CONFIRM.APPROVE_${d.side}`;
    if (d.kind === 'contentious') return 'RECOUVREMENT.APPROVALS.CONFIRM.REJECT_CONTENTIOUS';
    if (d.kind === 'override') {
      return d.action === 'approve' ? 'RECOUVREMENT.APPROVALS.CONFIRM.APPROVE_OVERRIDE' : 'RECOUVREMENT.APPROVALS.CONFIRM.REJECT_OVERRIDE';
    }
    return d.action === 'approve' ? 'RECOUVREMENT.APPROVALS.CONFIRM.APPROVE_WRITE_OFF' : 'RECOUVREMENT.APPROVALS.CONFIRM.REJECT_WRITE_OFF';
  }

  private openDecision(d: Decision): void {
    this.decision.set(d);
    this.decisionNote.set('');
    this.decisionError.set(null);
    this.decisionBusy.set(false);
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const reject = d.action === 'reject';
    this.modals.open({
      title: t(this.decisionTitleKey(d)),
      subtitle: d.request.invoiceNumber ?? `#${d.request.invoiceId}`,
      icon: reject ? 'block' : 'task_alt',
      size: 'md',
      body: this.decisionTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t(reject ? 'RECOUVREMENT.APPROVALS.REJECT' : 'RECOUVREMENT.APPROVALS.APPROVE'),
          variant: 'primary', icon: reject ? 'block' : 'task_alt',
          action: r => this.submitDecision(() => r.close()) },
      ],
    });
  }

  private submitDecision(close: () => void): void {
    const d = this.decision();
    if (!d || this.decisionBusy()) return;
    const note = this.decisionNote().trim();
    if (d.action === 'reject') {
      const err = rejectNoteError(note);
      if (err) { this.decisionError.set(this.translate.instant(err, { max: TEXT_MAX })); return; }
    } else if (note.length > TEXT_MAX) {
      this.decisionError.set(this.translate.instant('RECOUVREMENT.CASE.ERRORS.TEXT_MAX', { max: TEXT_MAX }));
      return;
    }
    const call: Observable<unknown> = d.kind === 'contentious'
      ? (d.action === 'approve'
          ? this.svc.approveContentious(d.request.id, d.side, note || null)
          : this.svc.rejectContentious(d.request.id, note))
      : d.kind === 'override'
        ? (d.action === 'approve'
            ? this.svc.approveOverride(d.request.id, note || null)
            : this.svc.rejectOverride(d.request.id, note))
        : (d.action === 'approve'
            ? this.svc.approveWriteOff(d.request.id, note || null)
            : this.svc.rejectWriteOff(d.request.id, note));
    this.decisionBusy.set(true);
    call.subscribe({
      next: () => {
        this.decisionBusy.set(false);
        close();
        this.toast.success(this.translate.instant(d.action === 'approve'
          ? 'RECOUVREMENT.APPROVALS.SUCCESS.APPROVED' : 'RECOUVREMENT.APPROVALS.SUCCESS.REJECTED'));
        this.load();
      },
      error: (e: unknown) => {
        this.decisionBusy.set(false);
        this.decisionError.set(serverMessage(e, this.translate.instant('RECOUVREMENT.APPROVALS.ACTION_ERROR')));
      },
    });
  }
}

function formatAmount(amount: number | null | undefined, currency: string | null, lang: string | null): string {
  if (amount == null) return '—';
  const locale = (lang ?? 'fr').startsWith('en') ? 'en-GB' : 'fr-FR';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currency || 'EUR', maximumFractionDigits: 3 }).format(amount);
  } catch {
    return `${amount} ${currency ?? ''}`.trim();
  }
}
