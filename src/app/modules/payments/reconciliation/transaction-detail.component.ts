import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { BankTransaction } from '../payment.model';
import { BankStrategyBadgeComponent } from '../bank-accounts/bank-strategy-badge.component';
import { formatDate } from '../payments-display';
import { formatNativeAmount } from '../recouvrement-format';
import { MatchConfidenceComponent } from './match-confidence.component';
import { MatchReasonsComponent } from './match-reasons.component';
import {
  candidateViews, isAmbiguous, isManualLine, rowStrategyBadge, transferRefsView,
} from './match.logic';

/**
 * Détail d'une ligne bancaire (sous la ligne du tableau) — F.06 phase 3, WP3.5 (lot P3-F1b) :
 * - le virement : référence MT103 et son champ d'origine, UETR, référence bancaire, donneur d'ordre,
 *   motif, libellé (textes complets) ;
 * - la proposition : stratégie appliquée, confiance, raisons FR / EN, drapeau « ambigu » et les
 *   candidates (3 au plus) — lecture seule, le choix se fait dans la fenêtre de confirmation ;
 * - une saisie manuelle : auteur, pièce justificative, validateur (piste d'audit), rappel quatre yeux ;
 * - l'encaissement créé par la confirmation, avec « Joindre la pièce ».
 */
@Component({
  selector: 'app-transaction-detail',
  imports: [TranslatePipe, BankStrategyBadgeComponent, MatchConfidenceComponent, MatchReasonsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
<div class="tx-detail">

  <section class="d-block">
    <h4 class="d-title">{{ 'PAYMENTS.RECON.TX.TRANSFER' | translate }}</h4>
    <dl class="d-list">
      @if (refs().mt103; as m) {
        <dt>{{ 'PAYMENTS.RECON.TX.MT103' | translate }}</dt>
        <dd>
          <span class="mono">{{ m.full }}</span>
          @if (refs().source; as s) {
            <span class="muted"> · {{ s.key | translate: { code: s.code } }}</span>
          }
        </dd>
      }
      @if (refs().uetr) {
        <dt>{{ 'PAYMENTS.RECON.TX.UETR' | translate }}</dt>
        <dd class="mono">{{ refs().uetr }}</dd>
      }
      @if (tx().reference) {
        <dt>{{ 'PAYMENTS.RECON.TX.BANK_REF' | translate }}</dt>
        <dd class="mono">{{ tx().reference }}</dd>
      }
      @if (tx().counterpartyName) {
        <dt>{{ 'PAYMENTS.RECON.TX.PAYER' | translate }}</dt>
        <dd>{{ tx().counterpartyName }}</dd>
      }
      @if (tx().remittanceInfo) {
        <dt>{{ 'PAYMENTS.RECON.TX.REMITTANCE' | translate }}</dt>
        <dd>{{ tx().remittanceInfo }}</dd>
      }
      @if (tx().description) {
        <dt>{{ 'PAYMENTS.RECON.TX.DESCRIPTION' | translate }}</dt>
        <dd>{{ tx().description }}</dd>
      }
    </dl>
  </section>

  <section class="d-block">
    <h4 class="d-title">{{ 'PAYMENTS.RECON.TX.PROPOSAL' | translate }}</h4>
    <div class="d-row">
      @if (tx().matchStrategy) {
        <span class="d-label">{{ 'PAYMENTS.RECON.MATCH.STRATEGY_APPLIED' | translate }}</span>
        <app-bank-strategy-badge [strategy]="tx().matchStrategy" />
      }
      @if (tx().confidence != null) {
        <app-match-confidence [score]="tx().confidence" [label]="'PAYMENTS.RECON.MATCH.CONFIDENCE' | translate" [showBand]="true" />
      }
    </div>
    @if (strategyDiffers()) {
      <p class="d-note">{{ 'PAYMENTS.RECON.MATCH.STRATEGY_DIFFERS' | translate }}</p>
    }
    @if (ambiguous()) {
      <p class="d-warn" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">call_split</span>
        {{ 'PAYMENTS.RECON.MATCH.AMBIGUOUS_TITLE' | translate }}
      </p>
    }
    <app-match-reasons [reasons]="tx().matchReasons" [emptyText]="'PAYMENTS.RECON.MATCH.NO_REASONS' | translate" />

    @if (candidates().length) {
      <p class="d-sub">{{ 'PAYMENTS.RECON.MATCH.CANDIDATES' | translate }}</p>
      <table class="cand-table">
        <tbody>
          @for (c of candidates(); track c.invoiceId) {
            <tr [class.cand-proposed]="c.proposed">
              <td>
                <span class="cand-num">{{ c.invoiceNumber ?? ('PAYMENTS.COMMON.DRAFT' | translate) }}</span>
                @if (c.proposed) {
                  <span class="cand-tag">{{ 'PAYMENTS.RECON.MATCH.PROPOSED_TAG' | translate }}</span>
                }
                @if (c.clientName) {
                  <span class="cand-client">{{ c.clientName }}</span>
                }
              </td>
              <td><app-match-confidence [score]="c.score" /></td>
              <td class="num">
                @if (c.amountDue != null) {
                  <span class="muted">{{ 'PAYMENTS.RECON.MATCH.AMOUNT_DUE' | translate }}</span>
                  {{ native(c.amountDue, c.currency) }}
                }
              </td>
              <td class="muted">
                @if (c.dueDate) { {{ 'PAYMENTS.COMMON.DUE_PREFIX' | translate }} {{ day(c.dueDate) }} }
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
  </section>

  @if (manual() || tx().sourceDocumentRef) {
    <section class="d-block">
      <h4 class="d-title">{{ 'PAYMENTS.RECON.TX.MANUAL' | translate }}</h4>
      <dl class="d-list">
        @if (enteredByName()) {
          <dt>{{ 'PAYMENTS.RECON.TX.ENTERED_BY' | translate }}</dt>
          <dd>{{ enteredByName() }}</dd>
        }
        @if (tx().sourceDocumentRef) {
          <dt>{{ 'PAYMENTS.RECON.TX.SOURCE_DOC' | translate }}</dt>
          <dd>{{ tx().sourceDocumentRef }}</dd>
        }
        @if (validatedByName() && tx().confirmedAt) {
          <dt>{{ 'PAYMENTS.RECON.TX.VALIDATED_BY' | translate }}</dt>
          <dd>{{ 'PAYMENTS.RECON.TX.VALIDATED_VALUE' | translate: { name: validatedByName(), date: day(tx().confirmedAt) } }}</dd>
        }
      </dl>
      @if (selfConfirm()) {
        <p class="d-warn" role="status">
          <span class="material-symbols-outlined" aria-hidden="true">group</span>
          {{ 'PAYMENTS.RECON.TX.FOUR_EYES_HINT' | translate }}
        </p>
      }
    </section>
  }

  @if (tx().paymentId != null) {
    <section class="d-block">
      <h4 class="d-title">{{ 'PAYMENTS.RECON.TX.RECEIPT' | translate }}</h4>
      <p class="d-text">{{ 'PAYMENTS.RECON.TX.RECEIPT_CREATED' | translate: { id: tx().paymentId } }}</p>
      @if (canAttach()) {
        <button type="button" class="btn-attach" (click)="attach.emit()">
          <span class="material-symbols-outlined" aria-hidden="true">attach_file</span>
          {{ 'PAYMENTS.RECON.TX.ATTACH' | translate }}
        </button>
      }
    </section>
  }

</div>
  `,
  styles: [`
    .tx-detail {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1rem 1.5rem;
      padding: 0.875rem 1rem; background: #f8fafc; border-top: 1px dashed #e2e8f0;
    }
    .d-block { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
    .d-title {
      margin: 0; font-size: 0.7rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;
    }
    .d-sub { margin: 0.25rem 0 0; font-size: 0.75rem; font-weight: 600; color: #475569; }
    .d-list { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 0.75rem; margin: 0; font-size: 0.8125rem; }
    .d-list dt { color: #64748b; }
    .d-list dd { margin: 0; color: #0f172a; overflow-wrap: anywhere; }
    .d-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
    .d-label { font-size: 0.75rem; color: #64748b; }
    .d-note { margin: 0; font-size: 0.75rem; color: #64748b; font-style: italic; }
    .d-text { margin: 0; font-size: 0.8125rem; color: #334155; }
    .d-warn {
      margin: 0; display: flex; align-items: flex-start; gap: 0.375rem; padding: 0.375rem 0.625rem;
      background: #fffbeb; border: 1px solid #fcd34d; border-radius: 6px; color: #92400e; font-size: 0.8rem;
    }
    .d-warn .material-symbols-outlined { font-size: 16px; }
    .mono { font-family: monospace; font-size: 0.8rem; }
    .muted { color: #64748b; font-size: 0.75rem; }
    .cand-table { width: 100%; border-collapse: collapse; font-size: 0.8rem; }
    .cand-table td { padding: 0.3rem 0.4rem; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .cand-table tr:last-child td { border-bottom: none; }
    .cand-proposed td { background: #fff; }
    .cand-num { font-weight: 600; color: #0f172a; margin-right: 0.375rem; }
    .cand-client { display: block; font-size: 0.75rem; color: #64748b; }
    .cand-tag {
      display: inline-block; padding: 0 0.375rem; border-radius: 999px; background: #eff6ff; color: #1e40af;
      font-size: 0.65rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
    }
    .num { text-align: right; white-space: nowrap; }
    .btn-attach {
      align-self: flex-start; display: inline-flex; align-items: center; gap: 0.25rem;
      padding: 0.25rem 0.625rem; border: 1px solid #93c5fd; border-radius: 6px; background: #eff6ff;
      color: #1e40af; font-size: 0.775rem; font-weight: 500; cursor: pointer;
      &:hover { background: #dbeafe; }
      .material-symbols-outlined { font-size: 15px; }
    }
  `],
})
export class TransactionDetailComponent {
  private readonly translate = inject(TranslateService);

  readonly tx = input.required<BankTransaction>();
  /** Stratégie appliquée au relevé (en-tête) : la pastille de la ligne n'est commentée que si elle diffère. */
  readonly importStrategy = input<string | null | undefined>(null);
  /** Auteur de la saisie (« vous », nom, #id), validateur ; résolus par le tableau. */
  readonly enteredByName   = input<string | null>(null);
  readonly validatedByName = input<string | null>(null);
  /** L'utilisateur s'apprête à confirmer sa propre saisie (rappel quatre yeux, sans blocage). */
  readonly selfConfirm = input(false);
  /** Dépôt de la pièce permis (FACT_MANAGE_PAYMENT ou FACT_VALIDATE_MANUAL_RECEIPT). */
  readonly canAttach = input(false);
  readonly attach = output<void>();

  readonly refs = computed(() => transferRefsView(this.tx(), 120));
  readonly candidates = computed(() => candidateViews(this.tx()));
  readonly ambiguous = computed(() => isAmbiguous(this.tx()));
  readonly manual = computed(() => isManualLine(this.tx()));
  readonly strategyDiffers = computed(() =>
    !!this.importStrategy() && rowStrategyBadge(this.tx().matchStrategy, this.importStrategy()) != null);

  native(amount: number | null, currency: string | null): string {
    return formatNativeAmount(amount, currency, this.translate.currentLang());
  }

  day(iso: string | null | undefined): string {
    return formatDate(iso ?? null, (this.translate.currentLang() ?? '').startsWith('en') ? 'en' : 'fr');
  }
}
