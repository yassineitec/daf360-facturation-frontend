import { Component, TemplateRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import {
  ButtonComponent, FormFieldComponent, ModalService, SectionCardComponent, ToggleComponent,
} from '@khalilrebhiitec/daf360';

import { ProvisionService } from './provision.service';
import type { ProvisionRateChangeRequestDto, ProvisionRatesDto } from './provision.model';
import {
  PROVISION_BUCKETS, changedRateCodes, checkRateDraft, provisionBucketLabel, rateChangeError, rateRequestActions,
  ratesRecord,
} from './provision.logic';
import { REQUEST_BADGE, RATIONALE_MIN, TEXT_MAX, rejectNoteError } from '../recouvrement-approvals/recouvrement-case.logic';
import { asSection } from '../recouvrement-approvals/recouvrement-case.service';
import type { SectionResult } from '../recouvrement-approvals/recouvrement-case.model';
import { formatDate } from '../payments-display';
import { formatPercent, serverMessage } from '../recouvrement-format';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';

const CHIP_CLASS: Record<string, string> = {
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  danger:  'bg-danger/10 text-danger',
  neutral: 'bg-surface-container text-on-surface-variant',
};

type Decision = { action: 'approve' | 'reject'; request: ProvisionRateChangeRequestDto };

/**
 * Taux de provision d'une entité (F.06 phase 2, WP2F.2) — partagé par l'écran « Provisions »
 * (onglet Taux) et l'onglet « Recouvrement » de l'administration (WP2F.5).
 *
 * - Taux en vigueur des 7 tranches (bornes fixes) et drapeau « en attente de validation par
 *   l'expert-comptable ».
 * - « Demander un changement » (FACT_REVIEW_PROVISION ou FACT_MANAGE_RECOUVREMENT_SETTINGS) : la
 *   demande n'applique RIEN ; le Country Director (FACT_APPROVE_CONTENTIOUS_CD) l'approuve ou la
 *   refuse — jamais le demandeur (quatre yeux, contrôlés par le serveur dont le message s'affiche) —
 *   et le demandeur peut l'annuler tant qu'elle est en attente.
 * - Historique des demandes (`GET …/rate-requests`), masqué avec une note si le serveur le refuse.
 */
@Component({
  selector: 'app-provision-rates',
  imports: [TranslatePipe, NgTemplateOutlet, ButtonComponent, FormFieldComponent, SectionCardComponent, ToggleComponent],
  host: { class: 'block' },
  templateUrl: './provision-rates.component.html',
})
export class ProvisionRatesComponent {
  private readonly svc       = inject(ProvisionService);
  private readonly translate = inject(TranslateService);
  private readonly modals    = inject(ModalService);
  private readonly toast     = inject(ToastService);
  private readonly userStore = inject(UserStore);

  /** L'entité (`pays_ref.id`) ; `null` = rien à afficher. */
  readonly paysId = input.required<number | null>();

  readonly loading = signal(false);
  readonly error   = signal<string | null>(null);
  readonly rates   = signal<ProvisionRatesDto | null>(null);
  readonly history = signal<SectionResult<ProvisionRateChangeRequestDto[]>>({ data: [], forbidden: false, failed: false });

  readonly rationaleMin = RATIONALE_MIN;
  readonly textMax      = TEXT_MAX;
  readonly codes        = PROVISION_BUCKETS;

  private readonly me = computed(() => this.userStore.user()?.userId ?? null);

  readonly actions = computed(() => {
    this.userStore.permissions();
    return rateRequestActions(this.rates()?.pendingRequest, this.me(), c => this.userStore.hasPermission(c));
  });

  /** Recharge à chaque changement d'entité. */
  private readonly followEntity = effect(() => {
    const id = this.paysId();
    untracked(() => this.load(id));
  });

  load(paysId: number | null = this.paysId()): void {
    this.editorOpen.set(false);
    if (paysId == null) {
      this.rates.set(null);
      this.history.set({ data: [], forbidden: false, failed: false });
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    forkJoin({
      rates:   this.svc.rates(paysId),
      history: asSection(this.svc.rateRequests(paysId), [] as ProvisionRateChangeRequestDto[]),
    }).subscribe({
      next: ({ rates, history }) => {
        if (paysId !== this.paysId()) return;
        this.rates.set(rates);
        this.history.set(history);
        this.loading.set(false);
      },
      error: err => {
        if (paysId !== this.paysId()) return;
        this.rates.set(null);
        this.error.set(serverMessage(err, this.translate.instant('RECOUVREMENT.PROVISION_RATES.ERRORS.LOAD')));
        this.loading.set(false);
      },
    });
  }

  // ── Affichage ─────────────────────────────────────────────────────────────

  bucketLabel(code: string): string {
    const l = provisionBucketLabel(code);
    return this.translate.instant(l.key, l.params);
  }

  readonly rateRows = computed(() => {
    const lang = this.translate.currentLang();
    return (this.rates()?.rates ?? []).map(r => ({
      code: r.code, label: this.bucketLabel(r.code), rate: formatPercent(r.rate, lang),
    }));
  });

  readonly updatedLabel = computed(() => {
    const r = this.rates();
    const lang = this.translate.currentLang();
    if (!r) return '';
    if (r.defaults) return this.translate.instant('RECOUVREMENT.PROVISION_RATES.DEFAULTS');
    return r.updatedAt ? this.translate.instant('RECOUVREMENT.PROVISION_RATES.UPDATED_AT', { at: formatDate(r.updatedAt, lang) }) : '';
  });

  readonly pendingView = computed(() => {
    const p = this.rates()?.pendingRequest;
    this.translate.currentLang();
    return p ? this.requestView(p) : null;
  });

  readonly historyViews = computed(() => {
    this.translate.currentLang();
    return this.history().data.map(r => this.requestView(r));
  });

  /** Une demande prête à afficher : les tranches qui changent (avant → après), le drapeau, qui et quand. */
  private requestView(r: ProvisionRateChangeRequestDto) {
    const lang = this.translate.currentLang();
    const changed = new Set(changedRateCodes(r.previousRates, r.proposedRates));
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const flag = (v: boolean | null | undefined) => v == null ? '—'
      : t(v ? 'RECOUVREMENT.PROVISION_RATES.FLAG_PENDING_SHORT' : 'RECOUVREMENT.PROVISION_RATES.FLAG_VALIDATED_SHORT');
    return {
      raw: r,
      id: r.id,
      status: r.status,
      chip: CHIP_CLASS[REQUEST_BADGE[r.status] ?? 'neutral'] ?? CHIP_CLASS['neutral'],
      rows: PROVISION_BUCKETS.map(code => ({
        code,
        label: this.bucketLabel(code),
        before: formatPercent(r.previousRates?.[code], lang),
        after: formatPercent(r.proposedRates?.[code], lang),
        changed: changed.has(code),
      })),
      flagChanged: r.previousPendingValidation != null && r.previousPendingValidation !== r.proposedPendingValidation,
      flagBefore: flag(r.previousPendingValidation),
      flagAfter: flag(r.proposedPendingValidation),
      rationale: r.rationale ?? '',
      requested: t('RECOUVREMENT.CASE.REQUESTED_BY_AT', {
        by: r.requestedByName ?? (r.requestedBy != null ? `#${r.requestedBy}` : '—'), at: formatDate(r.requestedAt, lang),
      }),
      decided: r.decidedAt
        ? t(r.status === 'REJECTED' ? 'RECOUVREMENT.PROVISION_RATES.REJECTED_BY_AT' : 'RECOUVREMENT.PROVISION_RATES.APPROVED_BY_AT', {
            by: r.decidedByName ?? (r.decidedBy != null ? `#${r.decidedBy}` : '—'), at: formatDate(r.decidedAt, lang) })
        : r.cancelledAt ? t('RECOUVREMENT.CASE.CANCELLED_AT', { at: formatDate(r.cancelledAt, lang) }) : '',
      note: r.decisionNote ?? '',
    };
  }

  // ── Demande de changement ─────────────────────────────────────────────────

  readonly editorOpen  = signal(false);
  readonly draft       = signal<Record<string, string | number | null>>({});
  readonly draftFlag   = signal(true);
  readonly rationale   = signal('');
  readonly editorError = signal<string | null>(null);
  readonly errorCode   = signal<string | null>(null);
  readonly saving      = signal(false);
  readonly rationaleLength = computed(() => this.rationale().trim().length);

  openEditor(): void {
    const r = this.rates();
    if (!r || !this.actions().canRequest) return;
    const current = ratesRecord(r.rates);
    this.draft.set(Object.fromEntries(PROVISION_BUCKETS.map(c => [c, current[c] ?? null])));
    this.draftFlag.set(r.pendingAccountantValidation);
    this.rationale.set('');
    this.editorError.set(null);
    this.errorCode.set(null);
    this.editorOpen.set(true);
  }

  setDraft(code: string, value: unknown): void {
    this.draft.update(d => ({ ...d, [code]: value as string | number | null }));
    this.editorError.set(null);
    this.errorCode.set(null);
  }

  submit(): void {
    const r = this.rates();
    const paysId = this.paysId();
    if (!r || paysId == null || this.saving()) return;
    const err = rateChangeError(
      { rates: ratesRecord(r.rates), pendingAccountantValidation: r.pendingAccountantValidation },
      this.draft(), this.draftFlag(), this.rationale());
    if (err) {
      this.errorCode.set(err.code);
      this.editorError.set(this.translate.instant(err.key, {
        code: err.code ? this.bucketLabel(err.code) : '', min: RATIONALE_MIN, max: TEXT_MAX,
      }));
      return;
    }
    const rates = checkRateDraft(this.draft()).rates;
    if (!rates) return;
    this.saving.set(true);
    this.svc.requestChange(paysId, {
      rates, pendingAccountantValidation: this.draftFlag(), rationale: this.rationale().trim(),
    }).subscribe({
      next: () => {
        this.saving.set(false);
        this.editorOpen.set(false);
        this.toast.success(this.translate.instant('RECOUVREMENT.PROVISION_RATES.REQUEST_SENT'));
        this.load();
      },
      error: e => {
        this.saving.set(false);
        this.editorError.set(serverMessage(e, this.translate.instant('RECOUVREMENT.PROVISION_RATES.ERRORS.SAVE')));
      },
    });
  }

  // ── Décision du Country Director / annulation par le demandeur ───────────

  private readonly decisionTpl = viewChild.required<TemplateRef<unknown>>('decisionTpl');
  readonly decision      = signal<Decision | null>(null);
  readonly decisionNote  = signal('');
  readonly decisionError = signal<string | null>(null);
  readonly decisionBusy  = signal(false);

  decide(request: ProvisionRateChangeRequestDto, action: 'approve' | 'reject'): void {
    this.decision.set({ action, request });
    this.decisionNote.set('');
    this.decisionError.set(null);
    this.decisionBusy.set(false);
    const t = (k: string) => this.translate.instant(k);
    const reject = action === 'reject';
    this.modals.open({
      title: t(reject ? 'RECOUVREMENT.PROVISION_RATES.REJECT_TITLE' : 'RECOUVREMENT.PROVISION_RATES.APPROVE_TITLE'),
      icon: reject ? 'block' : 'task_alt',
      size: 'md',
      body: this.decisionTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: m => m.close() },
        { label: t(reject ? 'RECOUVREMENT.APPROVALS.REJECT' : 'RECOUVREMENT.APPROVALS.APPROVE'),
          variant: 'primary', icon: reject ? 'block' : 'task_alt',
          action: m => this.submitDecision(() => m.close()) },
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
    const call = d.action === 'approve'
      ? this.svc.approveRequest(d.request.id, note || null)
      : this.svc.rejectRequest(d.request.id, note);
    this.decisionBusy.set(true);
    call.subscribe({
      next: () => {
        this.decisionBusy.set(false);
        close();
        this.toast.success(this.translate.instant(d.action === 'approve'
          ? 'RECOUVREMENT.PROVISION_RATES.APPROVED' : 'RECOUVREMENT.PROVISION_RATES.REJECTED'));
        this.load();
      },
      // Quatre yeux, demande déjà décidée… : le message du serveur s'affiche tel quel.
      error: e => {
        this.decisionBusy.set(false);
        this.decisionError.set(serverMessage(e, this.translate.instant('RECOUVREMENT.APPROVALS.ACTION_ERROR')));
      },
    });
  }

  cancelRequest(request: ProvisionRateChangeRequestDto): void {
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: t('RECOUVREMENT.CASE.CANCEL_REQUEST.TITLE'),
      icon: 'undo',
      body: t('RECOUVREMENT.CASE.CANCEL_REQUEST.TEXT'),
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: t('RECOUVREMENT.CASE.CANCEL_REQUEST.KEEP'), variant: 'secondary', action: m => m.close() },
        { label: t('RECOUVREMENT.CASE.CANCEL_REQUEST.CONFIRM'), variant: 'primary', icon: 'undo',
          action: m => {
            m.close();
            this.svc.cancelRequest(request.id).subscribe({
              next: () => { this.toast.success(t('RECOUVREMENT.CASE.SUCCESS.CANCELLED')); this.load(); },
              error: e => this.toast.error(serverMessage(e, t('RECOUVREMENT.APPROVALS.ACTION_ERROR'))),
            });
          } },
      ],
    });
  }
}
