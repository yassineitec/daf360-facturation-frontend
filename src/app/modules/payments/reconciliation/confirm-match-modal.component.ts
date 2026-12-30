import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ReconciliationService } from '../reconciliation.service';
import { BankTransaction } from '../payment.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { UserStore } from '../../../core/user.store';
import { formatDate } from '../payments-display';
import { formatNativeAmount } from '../recouvrement-format';
import { MatchConfidenceComponent } from './match-confidence.component';
import { MatchReasonsComponent } from './match-reasons.component';
import { ReceiptDocumentUploadComponent } from './receipt-document-upload.component';
import {
  candidateViews, checkCandidateSelection, initialCandidateSelection, isAmbiguous, offerDocumentAfterConfirm,
  payerView, refusalView, selfConfirmWarning, transferRefsView,
} from './match.logic';
import type { RefusalView } from './match.logic';

/**
 * Confirmation HUMAINE d'une proposition de rapprochement (F.06 phase 3, WP3.5 — lot P3-F1b).
 *
 * - La fenêtre EST la boîte de confirmation : rien ne part sans le clic sur « Confirmer » ici.
 * - Les candidates (3 au plus, la proposée en tête) se choisissent par bouton radio, avec leur score et
 *   leurs raisons ; proposition AMBIGUË = aucune présélection, le Finance Officer choisit. Une facture
 *   absente des candidates se cherche par « Rechercher une autre facture… » (rapprochement manuel).
 * - Refus du serveur affichés (`detail`, titre localisé) : autre entité, autre devise, débit, ligne déjà
 *   traitée (la liste se recharge), quatre yeux sur une saisie manuelle.
 * - Saisie manuelle confirmée : l'encaissement créé reçoit sa pièce justificative dans la foulée.
 */
@Component({
  selector: 'app-confirm-match-modal',
  imports: [TranslatePipe, DisplayCurrencyPipe, MatchConfidenceComponent, MatchReasonsComponent, ReceiptDocumentUploadComponent],
  template: `
<div class="modal-backdrop" (click)="close()">
  <div class="modal-box" role="dialog" aria-modal="true" [attr.aria-labelledby]="titleId" (click)="$event.stopPropagation()">

    @if (done(); as d) {
      <h3 class="modal-title" [id]="titleId">{{ 'PAYMENTS.CONFIRM.DONE' | translate }}</h3>
      <div class="done-banner" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">task_alt</span>
        {{ 'PAYMENTS.CONFIRM.DONE_RECEIPT' | translate: { id: d.paymentId } }}
      </div>
      <app-receipt-document-upload [paymentId]="d.paymentId" [sourceDocumentRef]="tx().sourceDocumentRef" />
      <div class="modal-actions">
        <span class="spacer"></span>
        <button type="button" class="btn-confirm" (click)="finish()">{{ 'RECOUVREMENT.RECEIPTS.MODAL.CLOSE' | translate }}</button>
      </div>
    } @else {
      <h3 class="modal-title" [id]="titleId">{{ 'PAYMENTS.CONFIRM.TITLE' | translate }}</h3>

      <!-- Le virement -->
      <div class="tx-summary">
        <span class="tx-amount">{{ tx().montant | displayCurrency : tx().devise : tx().transactionDate }}</span>
        <span class="tx-date">{{ day(tx().transactionDate) }}</span>
        @if (refs().mt103; as m) {
          <span class="tx-ref"><span class="mt103-tag">MT103</span> <span class="mono" [title]="m.full">{{ m.text }}</span></span>
        } @else if (refs().bankReference; as b) {
          <span class="tx-ref mono" [title]="b.full">{{ b.text }}</span>
        }
        @if (payer().payer; as p) {
          <span class="tx-payer" [title]="p.full">{{ p.text }}</span>
        }
        @if (payer().text; as t) {
          <span class="tx-remit" [title]="t.full">{{ t.text }}</span>
        }
      </div>

      @if (ambiguous()) {
        <div class="ambiguous-banner" role="status">
          <span class="material-symbols-outlined" aria-hidden="true">call_split</span>
          <span>{{ 'PAYMENTS.RECON.MATCH.AMBIGUOUS_BANNER' | translate }}</span>
        </div>
      }

      <!-- Les candidates (3 au plus) -->
      <fieldset class="cand-fieldset" [disabled]="saving()">
        <legend class="cand-legend">{{ 'PAYMENTS.RECON.MATCH.CANDIDATES' | translate }}</legend>
        @for (c of candidates(); track c.invoiceId) {
          <label class="cand-option" [class.selected]="selectedId() === c.invoiceId" [class.blocked]="!c.selectable">
            <input type="radio" [name]="radioName" [value]="c.invoiceId"
                   [checked]="selectedId() === c.invoiceId" [disabled]="!c.selectable"
                   (change)="select(c.invoiceId)" />
            <span class="cand-main">
              <span class="cand-head">
                <span class="cand-num">{{ c.invoiceNumber ?? ('PAYMENTS.COMMON.DRAFT' | translate) }}</span>
                @if (c.proposed) {
                  <span class="cand-tag">{{ 'PAYMENTS.RECON.MATCH.PROPOSED_TAG' | translate }}</span>
                }
              </span>
              <span class="cand-client">{{ c.clientName ?? ('PAYMENTS.CONFIRM.UNKNOWN_CLIENT' | translate) }}</span>
              @if (!c.selectable && c.blockKey) {
                <span class="cand-block">{{ c.blockKey | translate }}</span>
              }
            </span>
            <span class="cand-meta">
              <app-match-confidence [score]="c.score" [label]="'PAYMENTS.RECON.MATCH.SCORE' | translate" />
              @if (c.amountDue != null) {
                <span>{{ 'PAYMENTS.RECON.MATCH.AMOUNT_DUE' | translate }} {{ native(c.amountDue, c.currency) }}</span>
              }
              @if (c.dueDate) {
                <span>{{ 'PAYMENTS.COMMON.DUE_PREFIX' | translate }} {{ day(c.dueDate) }}</span>
              }
            </span>
          </label>
        } @empty {
          <p class="select-hint">{{ 'PAYMENTS.RECON.MATCH.NO_CANDIDATE' | translate }}</p>
        }
      </fieldset>
      <p class="cand-hint">{{ 'PAYMENTS.RECON.MATCH.CANDIDATES_HINT' | translate }}</p>

      @if (selected(); as s) {
        <div class="reasons-box">
          <span class="reasons-title">{{ 'PAYMENTS.RECON.MATCH.REASONS_FOR' | translate: { invoice: s.invoiceNumber ?? '—' } }}</span>
          <app-match-reasons [reasons]="s.reasons" [emptyText]="'PAYMENTS.RECON.MATCH.NO_REASONS' | translate" />
        </div>
        <p class="confirm-text">
          {{ 'PAYMENTS.CONFIRM.TEXT_PLAIN' | translate: {
               amount: (tx().montant | displayCurrency : tx().devise : tx().transactionDate),
               date: day(tx().transactionDate),
               invoice: (s.invoiceNumber ?? ('PAYMENTS.CONFIRM.UNKNOWN_INVOICE' | translate)),
               client: (s.clientName ?? ('PAYMENTS.CONFIRM.UNKNOWN_CLIENT' | translate)) } }}
        </p>
      } @else if (check().reasonKey; as key) {
        <p class="select-hint">{{ key | translate }}</p>
      }

      @if (selfConfirm()) {
        <div class="four-eyes" role="status">
          <span class="material-symbols-outlined" aria-hidden="true">group</span>
          <span>{{ 'PAYMENTS.RECON.TX.FOUR_EYES_HINT' | translate }}</span>
        </div>
      }

      @if (refusal(); as r) {
        <div class="modal-error" role="alert">
          @if (r.titleKey) {
            <strong>{{ r.titleKey | translate }}</strong>
          }
          <span>{{ r.detail }}</span>
          @if (r.refresh) {
            <span class="refresh-note">{{ 'PAYMENTS.RECON.REFUSAL.REFRESHED' | translate }}</span>
          }
        </div>
      }

      <p class="never-auto">{{ 'PAYMENTS.RECON.MATCH.NEVER_AUTO' | translate }}</p>

      <div class="modal-actions">
        <button type="button" class="btn-link" [disabled]="saving()" (click)="searchOther.emit()">
          {{ 'PAYMENTS.RECON.MATCH.SEARCH_OTHER' | translate }}
        </button>
        <span class="spacer"></span>
        <button type="button" class="btn-cancel" [disabled]="saving()" (click)="dismissed.emit()">{{ 'PAYMENTS.COMMON.CANCEL' | translate }}</button>
        <button type="button" class="btn-confirm" [disabled]="saving() || !check().ok" (click)="confirm()">
          {{ (saving() ? 'PAYMENTS.COMMON.SAVING' : 'PAYMENTS.CONFIRM.CONFIRM_BTN') | translate }}
        </button>
      </div>
    }
  </div>
</div>
  `,
  styles: [`
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(15,23,42,0.45);
      display: flex; align-items: center; justify-content: center; z-index: 1000;
    }
    .modal-box {
      background: #fff; border-radius: 12px; padding: 1.75rem 2rem; width: 600px; max-width: 95vw;
      max-height: 92vh; overflow-y: auto; box-shadow: 0 20px 60px rgba(0,0,0,0.18);
      display: flex; flex-direction: column; gap: 0.875rem;
    }
    .modal-title { font-size: 1.125rem; font-weight: 700; color: #0f172a; margin: 0; }
    .tx-summary {
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 0.75rem;
      padding: 0.625rem 0.75rem; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;
    }
    .tx-amount { font-weight: 700; color: #0f172a; }
    .tx-date, .tx-remit { font-size: 0.8125rem; color: #64748b; }
    .tx-ref { font-size: 0.8125rem; color: #334155; }
    .tx-payer { font-size: 0.8125rem; font-weight: 600; color: #0f172a; }
    .tx-remit { flex-basis: 100%; }
    .mono { font-family: monospace; }
    .mt103-tag {
      display: inline-block; padding: 0 0.3rem; border-radius: 4px; background: #ccfbf1; color: #115e59;
      font-size: 0.65rem; font-weight: 700; letter-spacing: 0.04em; vertical-align: 1px;
    }
    .ambiguous-banner, .four-eyes {
      display: flex; align-items: flex-start; gap: 0.5rem; padding: 0.625rem 0.75rem;
      background: #fffbeb; border: 1px solid #fcd34d; border-radius: 6px; color: #92400e; font-size: 0.8125rem;
      .material-symbols-outlined { font-size: 18px; }
    }
    .cand-fieldset { border: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.375rem; }
    .cand-legend {
      padding: 0; margin-bottom: 0.25rem; font-size: 0.7rem; font-weight: 700; color: #64748b;
      text-transform: uppercase; letter-spacing: 0.05em;
    }
    .cand-option {
      display: flex; align-items: flex-start; gap: 0.625rem; padding: 0.625rem 0.75rem; cursor: pointer;
      border: 1px solid #e2e8f0; border-radius: 8px; transition: background 0.1s, border-color 0.1s;
      &:hover { background: #f8fafc; }
      &.selected { border-color: #3b82f6; background: #eff6ff; }
      &.blocked { cursor: not-allowed; opacity: 0.7; }
      input { margin-top: 0.2rem; }
    }
    .cand-main { display: flex; flex-direction: column; gap: 0.125rem; flex: 1; min-width: 0; }
    .cand-head { display: flex; align-items: center; gap: 0.375rem; }
    .cand-num { font-weight: 600; font-size: 0.875rem; color: #0f172a; }
    .cand-client { font-size: 0.8rem; color: #64748b; }
    .cand-block { font-size: 0.75rem; color: #991b1b; }
    .cand-tag {
      display: inline-block; padding: 0 0.375rem; border-radius: 999px; background: #dbeafe; color: #1e40af;
      font-size: 0.65rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
    }
    .cand-meta {
      display: flex; flex-direction: column; align-items: flex-end; gap: 0.2rem; font-size: 0.75rem; color: #475569;
      white-space: nowrap;
    }
    .cand-hint, .never-auto { margin: 0; font-size: 0.75rem; color: #64748b; }
    .never-auto { font-style: italic; }
    .reasons-box {
      display: flex; flex-direction: column; gap: 0.375rem; padding: 0.625rem 0.75rem;
      border: 1px solid #e2e8f0; border-radius: 6px;
    }
    .reasons-title { font-size: 0.75rem; font-weight: 600; color: #475569; }
    .confirm-text { font-size: 0.9375rem; color: #334155; line-height: 1.5; margin: 0; }
    .select-hint { margin: 0; font-size: 0.8125rem; color: #92400e; }
    .modal-error {
      display: flex; flex-direction: column; gap: 0.25rem;
      background: #fee2e2; border: 1px solid #fca5a5; border-radius: 6px;
      color: #991b1b; padding: 0.625rem 0.875rem; font-size: 0.875rem;
    }
    .refresh-note { font-size: 0.75rem; color: #7f1d1d; font-style: italic; }
    .done-banner {
      display: flex; align-items: center; gap: 0.5rem; padding: 0.625rem 0.75rem;
      background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; color: #166534; font-size: 0.875rem;
      .material-symbols-outlined { font-size: 18px; }
    }
    .modal-actions { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
    .spacer { flex: 1; }
    .btn-link {
      background: none; border: none; padding: 0; cursor: pointer;
      color: #1e40af; font-size: 0.8125rem; font-weight: 600; text-decoration: underline;
      &:disabled { opacity: 0.5; cursor: default; }
    }
    .btn-cancel {
      padding: 0.5rem 1.25rem; border: 1px solid #cbd5e1; border-radius: 6px;
      background: #fff; color: #374151; font-size: 0.875rem; cursor: pointer;
      &:hover:not(:disabled) { background: #f1f5f9; }
      &:disabled { opacity: 0.5; cursor: default; }
    }
    .btn-confirm {
      padding: 0.5rem 1.25rem; border: none; border-radius: 6px;
      background: #16a34a; color: #fff; font-size: 0.875rem; font-weight: 600; cursor: pointer;
      &:hover:not(:disabled) { background: #15803d; }
      &:disabled { opacity: 0.5; cursor: default; }
    }
  `],
})
export class ConfirmMatchModalComponent {
  private readonly svc       = inject(ReconciliationService);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);

  readonly tx = input.required<BankTransaction>();
  /** Dépôt de la pièce permis (FACT_MANAGE_PAYMENT ou FACT_VALIDATE_MANUAL_RECEIPT). */
  readonly canAttach = input(false);

  readonly dismissed     = output<void>();
  /** Rapprochement confirmé (après le dépôt éventuel de la pièce) : la transaction renvoyée. */
  readonly confirmed     = output<BankTransaction | null>();
  /** La facture n'est pas parmi les candidates : rapprochement manuel (recherche). */
  readonly searchOther   = output<void>();
  /** Le serveur dit que la ligne a changé (déjà traitée…) : la liste se recharge. */
  readonly refreshNeeded = output<void>();

  private static seq = 0;
  readonly titleId   = `confirm-match-title-${++ConfirmMatchModalComponent.seq}`;
  readonly radioName = `confirm-match-candidate-${ConfirmMatchModalComponent.seq}`;

  readonly candidates = computed(() => candidateViews(this.tx()));
  readonly ambiguous  = computed(() => isAmbiguous(this.tx()));
  readonly refs       = computed(() => transferRefsView(this.tx(), 40));
  readonly payer      = computed(() => payerView(this.tx(), 50, 90));
  /** Facture cochée : aucune à l'ouverture d'une proposition ambiguë, la proposée sinon. */
  readonly selectedId = linkedSignal(() => initialCandidateSelection(this.tx(), this.candidates()));
  readonly selected   = computed(() => this.candidates().find(c => c.invoiceId === this.selectedId() && c.selectable) ?? null);
  readonly check      = computed(() => checkCandidateSelection(this.tx(), this.candidates(), this.selectedId()));

  private readonly me = computed(() => this.userStore.user()?.userId ?? null);
  readonly selfConfirm = computed(() => selfConfirmWarning(this.tx(), this.me()));

  readonly saving  = signal(false);
  readonly refusal = signal<RefusalView | null>(null);
  /** Saisie manuelle confirmée : l'encaissement créé attend sa pièce. */
  readonly done    = signal<{ paymentId: number; tx: BankTransaction | null } | null>(null);

  select(invoiceId: number): void {
    if (this.saving()) return;
    this.selectedId.set(invoiceId);
    this.refusal.set(null);
  }

  /** Le seul chemin vers `confirmMatch` : le clic sur « Confirmer » de cette fenêtre. */
  confirm(): void {
    const invoiceId = this.selectedId();
    if (this.saving() || invoiceId == null || !this.check().ok) return;
    this.saving.set(true);
    this.refusal.set(null);
    this.svc.confirmMatch(this.tx().id, invoiceId).subscribe({
      next: res => {
        this.saving.set(false);
        const paymentId = res?.paymentId ?? null;
        if (paymentId != null && offerDocumentAfterConfirm(this.tx(), paymentId, this.canAttach())) {
          this.done.set({ paymentId, tx: res ?? null });
          return;
        }
        this.confirmed.emit(res ?? null);
      },
      error: err => {
        this.saving.set(false);
        const refusal = refusalView(err, this.translate.instant('PAYMENTS.CONFIRM.ERROR'));
        this.refusal.set(refusal);
        if (refusal.refresh) this.refreshNeeded.emit();
      },
    });
  }

  /** Fond de la fenêtre : rien pendant l'envoi ; après la confirmation, la liste se recharge. */
  close(): void {
    if (this.saving()) return;
    if (this.done()) {
      this.finish();
      return;
    }
    this.dismissed.emit();
  }

  finish(): void {
    this.confirmed.emit(this.done()?.tx ?? null);
  }

  native(amount: number | null, currency: string | null): string {
    return formatNativeAmount(amount, currency, this.translate.currentLang());
  }

  day(iso: string | null | undefined): string {
    return formatDate(iso ?? null, (this.translate.currentLang() ?? '').startsWith('en') ? 'en' : 'fr');
  }
}
