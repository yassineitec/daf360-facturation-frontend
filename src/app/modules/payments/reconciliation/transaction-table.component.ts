import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { ReconciliationService } from '../reconciliation.service';
import { BankTransaction, MATCH_STATUT_CONFIG } from '../payment.model';
import { ConfirmMatchModalComponent } from './confirm-match-modal.component';
import { ManualMatchModalComponent } from './manual-match-modal.component';
import { PartialMatchModalComponent } from './partial-match-modal.component';
import { AcompteModalComponent } from './acompte-modal.component';
import { MatchConfidenceComponent } from './match-confidence.component';
import { TransactionDetailComponent } from './transaction-detail.component';
import { ReceiptDocumentUploadComponent } from './receipt-document-upload.component';
import { BankStrategyBadgeComponent } from '../bank-accounts/bank-strategy-badge.component';
import { ModalService } from '@khalilrebhiitec/daf360';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { UserStore } from '../../../core/user.store';
import { AffaireService } from '../../affaires/affaire.service';
import { formatDate } from '../payments-display';
import { formatNativeAmount } from '../recouvrement-format';
import {
  candidateViews, enteredByLabel, isAmbiguous, isDebit, isManualLine, isOpenTx, noProposalReason, payerView,
  reasonCatalogue, reconciliationAccess, refusalView, rejectConfirmDialog, rowStrategyBadge, selfConfirmWarning,
  transferRefsView, txActions,
} from './match.logic';
import type { RefusalView } from './match.logic';

/**
 * Transactions d'un relevé (écran du rapprochement bancaire).
 *
 * F.06 phase 3, WP3.5 (lot P3-F1b) : référence MT103 (champ d'origine au survol) et UETR, donneur d'ordre
 * et motif tronqués avec info-bulle, score de confiance en bandes de couleur, drapeau « ambigu » avec le
 * nombre de candidates, raison d'une absence de proposition, détail dépliable (raisons FR / EN,
 * candidates, saisie manuelle : auteur / pièce / validateur, encaissement créé + pièce). Boutons selon
 * les droits (`FACT_MANAGE_PAYMENT`, le serveur revérifie), jamais de rapprochement d'un débit, refus du
 * serveur affichés (`detail`). La confirmation passe TOUJOURS par la fenêtre de confirmation.
 */
@Component({
  selector: 'app-transaction-table',
  imports: [
    TranslatePipe, DisplayCurrencyPipe, ConfirmMatchModalComponent, ManualMatchModalComponent, PartialMatchModalComponent,
    AcompteModalComponent, MatchConfidenceComponent, TransactionDetailComponent, ReceiptDocumentUploadComponent,
    BankStrategyBadgeComponent,
  ],
  template: `
@if (!access().canAct) {
  <div class="read-only-note" role="note">
    <span class="material-symbols-outlined" aria-hidden="true">visibility</span>
    {{ 'PAYMENTS.RECON.TX.READ_ONLY' | translate }}
  </div>
}

<div class="tx-table-wrap">
  <table class="tx-table">
    <thead>
      <tr>
        <th class="toggle-col"><span class="sr-only">{{ 'PAYMENTS.RECON.TX.EXPAND' | translate }}</span></th>
        <th>{{ 'PAYMENTS.TX_TABLE.COL.DATE' | translate }}</th>
        <th>{{ 'PAYMENTS.TX_TABLE.COL.REF' | translate }}</th>
        <th>{{ 'PAYMENTS.TX_TABLE.COL.PAYER' | translate }}</th>
        <th class="num-col">{{ 'PAYMENTS.TX_TABLE.COL.AMOUNT' | translate }}</th>
        <th>{{ 'PAYMENTS.TX_TABLE.COL.STATUS' | translate }}</th>
        <th>{{ 'PAYMENTS.TX_TABLE.COL.PROPOSED_INVOICE' | translate }}</th>
        @if (showActions()) {
          <th class="action-col">{{ 'PAYMENTS.TX_TABLE.COL.ACTIONS' | translate }}</th>
        }
      </tr>
    </thead>
    <tbody>
      @for (r of rows(); track r.tx.id) {
        <tr class="tx-row" [class.tx-confirmed]="r.tx.statut === 'CONFIRMED'"
          [class.tx-rejected]="r.tx.statut === 'REJECTED'"
          [class.tx-partial]="r.tx.statut === 'PARTIALLY_MATCHED'"
          [class.tx-acompte]="r.tx.statut === 'ACOMPTE'"
          [class.tx-open]="isExpanded(r.tx.id)">
          <td class="toggle-col">
            <button type="button" class="btn-toggle" (click)="toggle(r.tx.id)"
              [attr.aria-expanded]="isExpanded(r.tx.id)"
              [title]="(isExpanded(r.tx.id) ? 'PAYMENTS.RECON.TX.COLLAPSE' : 'PAYMENTS.RECON.TX.EXPAND') | translate">
              <span class="material-symbols-outlined" aria-hidden="true">{{ isExpanded(r.tx.id) ? 'expand_more' : 'chevron_right' }}</span>
            </button>
          </td>
          <td class="date-cell">{{ day(r.tx.transactionDate) }}</td>
          <td class="ref-cell">
            @if (r.refs.mt103; as m) {
              <span class="ref-line">
                <span class="mt103-tag" [title]="r.mt103Title">MT103</span>
                <span class="ref-main" [title]="m.full">{{ m.text }}</span>
              </span>
            }
            @if (r.refs.bankReference; as b) {
              <span class="ref-sub" [title]="b.full">{{ b.text }}</span>
            }
            @if (r.refs.uetrShort) {
              <span class="ref-sub" [title]="'UETR ' + r.refs.uetr">UETR {{ r.refs.uetrShort }}</span>
            }
            @if (!r.refs.mt103 && !r.refs.bankReference && !r.refs.uetrShort) {
              <span class="muted">—</span>
            }
          </td>
          <td class="payer-cell">
            @if (r.payer.payer; as p) {
              <span class="payer" [title]="p.full">{{ p.text }}</span>
            }
            @if (r.payer.text; as t) {
              <span class="remit" [title]="t.full">{{ t.text }}</span>
            }
            @if (!r.payer.payer && !r.payer.text) {
              <span class="muted">—</span>
            }
            @if (r.manual) {
              <span class="manual-tag">{{ 'PAYMENTS.RECON.TX.MANUAL' | translate }}</span>
            }
          </td>
          <td class="num-col amount-cell" [class.debit]="r.debit">{{ r.tx.montant | displayCurrency : r.tx.devise : r.tx.transactionDate }}</td>
          <td class="statut-cell">
            <span class="statut-badge"
              [style.background]="statutConfig(r.tx.statut).bg"
              [style.color]="statutConfig(r.tx.statut).color"
              [style.border-color]="statutConfig(r.tx.statut).border">
              {{ statutLabel(r.tx.statut) }}
            </span>
            @if (r.tx.statut === 'PROPOSED' && r.tx.confidence != null) {
              <app-match-confidence [score]="r.tx.confidence" />
            }
            @if (r.rowStrategy) {
              <app-bank-strategy-badge [strategy]="r.rowStrategy" />
            }
          </td>
          <td class="invoice-cell">
            @if (r.tx.proposedInvoiceNumber) {
              <span class="prop-num">{{ r.tx.proposedInvoiceNumber }}</span>
              @if (r.tx.proposedClientNom) {
                <span class="prop-client">{{ r.tx.proposedClientNom }}</span>
              }
            } @else if (r.noProposal; as np) {
              <span [class]="'no-proposal-reason tone-' + np.tone" [title]="np.label">
                <span class="material-symbols-outlined" aria-hidden="true">{{ np.icon }}</span>{{ np.label }}
              </span>
            } @else {
              <span class="no-proposal">—</span>
            }
            @if (r.ambiguous && r.open) {
              <button type="button" class="ambiguous-chip" (click)="expand(r.tx.id)" [title]="'PAYMENTS.RECON.MATCH.AMBIGUOUS_TITLE' | translate">
                <span class="material-symbols-outlined" aria-hidden="true">call_split</span>
                {{ 'PAYMENTS.RECON.MATCH.AMBIGUOUS' | translate }} · {{ 'PAYMENTS.RECON.MATCH.CANDIDATES_COUNT' | translate: { count: r.candidatesCount } }}
              </button>
            }
          </td>
          @if (showActions()) {
            <td class="action-col" (click)="$event.stopPropagation()">
              <div class="action-btns">
                @if (r.actions.confirm) {
                  <button class="btn-accept" (click)="openConfirm(r.tx)">
                    {{ (r.ambiguous ? 'PAYMENTS.TX_TABLE.BTN.CHOOSE' : 'PAYMENTS.TX_TABLE.BTN.CONFIRM') | translate }}
                  </button>
                }
                @if (r.actions.match) {
                  <button class="btn-manual" (click)="openManual(r.tx)">{{ 'PAYMENTS.TX_TABLE.BTN.MATCH' | translate }}</button>
                }
                @if (r.actions.partial) {
                  <button class="btn-partial" (click)="openPartial(r.tx)">{{ 'PAYMENTS.TX_TABLE.BTN.PARTIAL' | translate }}</button>
                }
                @if (r.actions.acompte) {
                  <button class="btn-acompte" (click)="openAcompte(r.tx)">{{ 'PAYMENTS.TX_TABLE.BTN.ACOMPTE' | translate }}</button>
                }
                @if (r.actions.reject) {
                  <!-- Irréversible : confirmation d'abord (rejectConfirmDialog). -->
                  <button class="btn-reject" [disabled]="rejectingId() === r.tx.id" (click)="rejectTx(r.tx)">{{ 'PAYMENTS.TX_TABLE.BTN.REJECT' | translate }}</button>
                }
                @if (r.actions.attach) {
                  <button class="btn-attach" (click)="openAttach(r.tx)" [title]="'PAYMENTS.RECON.TX.ATTACH' | translate">
                    <span class="material-symbols-outlined" aria-hidden="true">attach_file</span>{{ 'PAYMENTS.TX_TABLE.BTN.DOCUMENT' | translate }}
                  </button>
                }
                @if (r.debit && r.open) {
                  <span class="debit-hint" [title]="'PAYMENTS.RECON.MATCH.SELECT.DEBIT' | translate">{{ 'PAYMENTS.RECON.MATCH.DEBIT_HINT' | translate }}</span>
                }
                @if (r.actions.fourEyes) {
                  <!-- Quatre yeux : l'auteur d'une saisie manuelle ne la valide pas (serveur : RG_BANK_MANUAL_FOUR_EYES). -->
                  <span class="four-eyes-hint" [title]="'PAYMENTS.RECON.TX.FOUR_EYES_HINT' | translate">
                    <span class="material-symbols-outlined" aria-hidden="true">group</span>{{ 'PAYMENTS.RECON.TX.FOUR_EYES_SHORT' | translate }}
                  </span>
                }
              </div>
            </td>
          }
        </tr>
        @if (isExpanded(r.tx.id)) {
          <tr class="tx-detail-row">
            <td [attr.colspan]="colCount()">
              <app-transaction-detail
                [tx]="r.tx"
                [importStrategy]="importStrategy()"
                [enteredByName]="r.enteredBy"
                [validatedByName]="r.validatedBy"
                [selfConfirm]="r.selfConfirm"
                [canAttach]="access().canAttachDocument"
                (attach)="openAttach(r.tx)" />
            </td>
          </tr>
        }
      } @empty {
        <tr>
          <td [attr.colspan]="colCount()" class="empty-cell">{{ 'PAYMENTS.TX_TABLE.EMPTY' | translate }}</td>
        </tr>
      }
    </tbody>
  </table>
</div>

@if (actionError(); as err) {
  <div class="action-error" role="alert">
    @if (err.titleKey) {
      <strong>{{ err.titleKey | translate }}</strong>
    }
    <span>{{ err.detail }}</span>
  </div>
}

@if (confirmTarget(); as t) {
  <app-confirm-match-modal
    [tx]="t"
    [canAttach]="access().canAttachDocument"
    (dismissed)="confirmTarget.set(null)"
    (confirmed)="onConfirmed()"
    (searchOther)="onSearchOther(t)"
    (refreshNeeded)="refreshNeeded.emit()" />
}

@if (manualTarget(); as t) {
  <app-manual-match-modal
    [tx]="t"
    [canAttach]="access().canAttachDocument"
    (dismissed)="manualTarget.set(null)"
    (confirmed)="onConfirmed()" />
}

@if (partialTarget(); as t) {
  <app-partial-match-modal
    [tx]="t"
    (dismissed)="partialTarget.set(null)"
    (confirmed)="onPartialConfirmed()" />
}

@if (acompteTarget(); as t) {
  <app-acompte-modal
    [tx]="t"
    (dismissed)="acompteTarget.set(null)"
    (confirmed)="onAcompteConfirmed()" />
}

<!-- Pièce justificative de l'encaissement créé par une confirmation. -->
@if (attachTarget(); as t) {
  <div class="modal-backdrop" (click)="attachTarget.set(null)">
    <div class="modal-box" role="dialog" aria-modal="true" (click)="$event.stopPropagation()">
      <h3 class="modal-title">{{ 'PAYMENTS.RECON.TX.ATTACH_TITLE' | translate: { id: t.paymentId } }}</h3>
      <app-receipt-document-upload [paymentId]="t.paymentId!" [sourceDocumentRef]="t.sourceDocumentRef" />
      <div class="modal-actions">
        <button type="button" class="btn-cancel" (click)="attachTarget.set(null)">{{ 'RECOUVREMENT.RECEIPTS.MODAL.CLOSE' | translate }}</button>
      </div>
    </div>
  </div>
}
  `,
  styles: [`
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .read-only-note {
      display: flex; align-items: center; gap: 0.375rem; margin-bottom: 0.625rem; padding: 0.5rem 0.75rem;
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; color: #475569; font-size: 0.8125rem;
      .material-symbols-outlined { font-size: 16px; }
    }
    .tx-table-wrap {
      background: #fff; border: 1px solid #e2e8f0; border-radius: 8px;
      overflow-x: auto; box-shadow: 0 1px 3px rgba(0,0,0,0.04);
    }
    .tx-table {
      width: 100%; border-collapse: collapse; font-size: 0.875rem;

      thead tr { background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
      th {
        padding: 0.75rem 0.75rem; text-align: left; font-size: 0.75rem;
        font-weight: 600; color: #64748b; text-transform: uppercase;
        letter-spacing: 0.04em; white-space: nowrap;
      }
      tbody tr.tx-row {
        border-bottom: 1px solid #f1f5f9;
        &.tx-confirmed { background: #f0fdf4; }
        &.tx-rejected  { background: #fafafa; opacity: 0.75; }
        &.tx-partial   { background: #f0f9ff; }
        &.tx-acompte   { background: #faf5ff; }
        &.tx-open      { border-bottom-color: transparent; }
      }
      tbody tr.tx-detail-row { border-bottom: 1px solid #e2e8f0; }
      tbody tr.tx-detail-row > td { padding: 0; }
      td { padding: 0.75rem 0.75rem; color: #374151; vertical-align: top; }
    }
    .toggle-col { width: 32px; padding-left: 0.5rem !important; padding-right: 0 !important; }
    .btn-toggle {
      width: 26px; height: 26px; border: none; background: none; border-radius: 4px; cursor: pointer; color: #64748b;
      display: inline-flex; align-items: center; justify-content: center;
      &:hover { background: #f1f5f9; color: #0f172a; }
      .material-symbols-outlined { font-size: 18px; }
    }
    .num-col  { text-align: right; }
    .action-col { text-align: center; width: 210px; }
    .amount-cell { font-weight: 600; white-space: nowrap; }
    .amount-cell.debit { color: #991b1b; }
    .date-cell   { white-space: nowrap; }
    .muted { color: #94a3b8; }
    .ref-line { display: flex; align-items: center; gap: 0.3rem; }
    .ref-main { font-family: monospace; font-size: 0.8rem; color: #0f172a; white-space: nowrap; }
    .ref-sub  { display: block; font-family: monospace; font-size: 0.72rem; color: #64748b; white-space: nowrap; }
    .mt103-tag {
      display: inline-block; padding: 0 0.3rem; border-radius: 4px; background: #ccfbf1; color: #115e59;
      font-size: 0.62rem; font-weight: 700; letter-spacing: 0.04em; cursor: help; flex: none;
    }
    .payer-cell { max-width: 240px; }
    .payer { display: block; font-weight: 600; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .remit { display: block; font-size: 0.8rem; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .manual-tag {
      display: inline-block; margin-top: 0.2rem; padding: 0 0.375rem; border-radius: 999px; background: #fef3c7;
      color: #92400e; font-size: 0.65rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
    }
    .statut-cell { white-space: nowrap; }
    .statut-cell > * + * { margin-left: 0.375rem; }
    .statut-badge {
      display: inline-block; padding: 0.15rem 0.625rem; border-radius: 12px;
      font-size: 0.75rem; font-weight: 600; border: 1px solid;
    }
    .invoice-cell { display: flex; flex-direction: column; align-items: flex-start; gap: 0.125rem; }
    .prop-num    { font-weight: 600; color: #0f172a; }
    .prop-client { font-size: 0.75rem; color: #64748b; }
    .no-proposal { color: #94a3b8; }
    .no-proposal-reason {
      display: inline-flex; align-items: flex-start; gap: 0.25rem; max-width: 220px; font-size: 0.75rem; color: #64748b;
      .material-symbols-outlined { font-size: 14px; line-height: 1.2; }
    }
    .no-proposal-reason.tone-blocking .material-symbols-outlined { color: #dc2626; }
    .no-proposal-reason.tone-caution  .material-symbols-outlined { color: #d97706; }
    .ambiguous-chip {
      display: inline-flex; align-items: center; gap: 0.2rem; margin-top: 0.2rem; padding: 0.05rem 0.45rem;
      border-radius: 999px; border: 1px solid #fcd34d; background: #fffbeb; color: #92400e;
      font-size: 0.7rem; font-weight: 600; cursor: pointer;
      .material-symbols-outlined { font-size: 13px; }
      &:hover { background: #fef3c7; }
    }
    .action-btns { display: flex; flex-wrap: wrap; gap: 0.375rem; justify-content: center; }
    .btn-accept, .btn-reject, .btn-manual, .btn-partial, .btn-acompte, .btn-attach {
      padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.775rem;
      font-weight: 500; cursor: pointer; border: 1px solid transparent; white-space: nowrap;
    }
    .btn-accept {
      background: #d1fae5; color: #065f46; border-color: #6ee7b7;
      &:hover { background: #a7f3d0; }
    }
    .btn-reject {
      background: #fee2e2; color: #991b1b; border-color: #fca5a5;
      &:hover { background: #fecaca; }
      &:disabled { opacity: 0.5; cursor: default; }
    }
    .btn-manual {
      background: #eff6ff; color: #1e40af; border-color: #93c5fd;
      &:hover { background: #dbeafe; }
    }
    .btn-partial {
      background: #e0f2fe; color: #0369a1; border-color: #7dd3fc;
      &:hover { background: #bae6fd; }
    }
    .btn-acompte {
      background: #faf5ff; color: #7c3aed; border-color: #c4b5fd;
      &:hover { background: #ede9fe; }
    }
    .btn-attach {
      display: inline-flex; align-items: center; gap: 0.2rem;
      background: #fff; color: #334155; border-color: #cbd5e1;
      &:hover { background: #f1f5f9; }
      .material-symbols-outlined { font-size: 14px; }
    }
    .debit-hint { font-size: 0.75rem; color: #991b1b; font-weight: 600; cursor: help; }
    .four-eyes-hint {
      display: inline-flex; align-items: center; gap: 0.2rem; font-size: 0.72rem; color: #92400e; font-weight: 600;
      cursor: help; white-space: nowrap;
      .material-symbols-outlined { font-size: 14px; }
    }
    .empty-cell {
      text-align: center; color: #94a3b8; padding: 3rem 1rem; font-style: italic;
    }
    .action-error {
      display: flex; flex-direction: column; gap: 0.2rem;
      background: #fee2e2; border: 1px solid #fca5a5; border-radius: 6px;
      color: #991b1b; padding: 0.625rem 0.875rem; font-size: 0.875rem; margin-top: 0.5rem;
    }
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(15,23,42,0.45);
      display: flex; align-items: center; justify-content: center; z-index: 1000;
    }
    .modal-box {
      background: #fff; border-radius: 12px; padding: 1.75rem 2rem; width: 520px; max-width: 95vw;
      box-shadow: 0 20px 60px rgba(0,0,0,0.18); display: flex; flex-direction: column; gap: 1rem;
    }
    .modal-title { font-size: 1.125rem; font-weight: 700; color: #0f172a; margin: 0; }
    .modal-actions { display: flex; justify-content: flex-end; gap: 0.75rem; }
    .btn-cancel {
      padding: 0.5rem 1.25rem; border: 1px solid #cbd5e1; border-radius: 6px;
      background: #fff; color: #374151; font-size: 0.875rem; cursor: pointer;
      &:hover { background: #f1f5f9; }
    }
  `],
})
export class TransactionTableComponent {
  private readonly svc       = inject(ReconciliationService);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);
  private readonly users     = inject(AffaireService);
  private readonly modals    = inject(ModalService);

  transactions = input.required<BankTransaction[]>();
  /** Stratégie appliquée au relevé (pastille de l'en-tête) : la pastille d'une ligne n'apparaît que si elle diffère. */
  importStrategy = input<string | null>(null);
  refreshNeeded = output<void>();

  /** Gestes permis : rapprocher (FACT_MANAGE_PAYMENT), joindre une pièce (… ou FACT_VALIDATE_MANUAL_RECEIPT). */
  readonly access = computed(() => {
    this.userStore.permissions();
    return reconciliationAccess(code => this.userStore.hasPermission(code));
  });
  readonly showActions = computed(() => this.access().canAct || this.access().canAttachDocument);
  readonly colCount = computed(() => (this.showActions() ? 8 : 7));

  private readonly me = computed(() => this.userStore.user()?.userId ?? null);
  private readonly catalogue = toSignal(this.svc.matchReasons().pipe(map(list => reasonCatalogue(list))),
                                        { initialValue: reasonCatalogue([]) });

  /** Noms des auteurs / validateurs des saisies manuelles (`/ref/users/{id}`), résolus une fois chacun. */
  private readonly names = signal<ReadonlyMap<number, string>>(new Map());
  private readonly askedNames = new Set<number>();

  readonly rows = computed(() => {
    const lang = this.translate.currentLang();
    const catalogue = this.catalogue();
    const access = this.access();
    const me = this.me();
    const names = this.names();
    const you = this.translate.instant('PAYMENTS.RECON.TX.YOU');
    const importStrategy = this.importStrategy();
    return this.transactions().map(tx => {
      const refs = transferRefsView(tx);
      const manual = isManualLine(tx);
      return {
        tx,
        refs,
        mt103Title: refs.source
          ? this.translate.instant('PAYMENTS.RECON.TX.MT103_TITLE',
              { source: this.translate.instant(refs.source.key, { code: refs.source.code }) })
          : this.translate.instant('PAYMENTS.RECON.TX.MT103'),
        payer: payerView(tx),
        actions: txActions(tx, access, me),
        open: isOpenTx(tx),
        debit: isDebit(tx),
        ambiguous: isAmbiguous(tx),
        candidatesCount: candidateViews(tx).length,
        noProposal: noProposalReason(tx, lang, catalogue),
        rowStrategy: rowStrategyBadge(tx.matchStrategy, importStrategy),
        manual,
        enteredBy: enteredByLabel(tx.enteredBy, me, names, you),
        validatedBy: manual && tx.confirmedBy != null ? enteredByLabel(tx.confirmedBy, me, names, you) : null,
        selfConfirm: selfConfirmWarning(tx, me),
      };
    });
  });

  private readonly resolveNames = effect(() => {
    const ids = new Set<number>();
    for (const tx of this.transactions()) {
      if (tx.enteredBy == null) continue;
      ids.add(Number(tx.enteredBy));
      if (tx.confirmedBy != null) ids.add(Number(tx.confirmedBy));
    }
    const me = this.me();
    untracked(() => {
      for (const id of ids) {
        if (!Number.isInteger(id) || id === me || this.askedNames.has(id)) continue;
        this.askedNames.add(id);
        this.users.getUser(id).subscribe({
          next: u => {
            const name = (u?.fullName ?? '').trim();
            if (name) this.names.update(m => new Map(m).set(id, name));
          },
          error: () => { /* « #id » reste affiché */ },
        });
      }
    });
  });

  // ── Détail dépliable ──────────────────────────────────────────────────────

  readonly expanded = signal<ReadonlySet<number>>(new Set());

  isExpanded(id: number): boolean {
    return this.expanded().has(id);
  }

  toggle(id: number): void {
    this.expanded.update(s => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  expand(id: number): void {
    if (!this.isExpanded(id)) this.toggle(id);
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  confirmTarget  = signal<BankTransaction | null>(null);
  manualTarget   = signal<BankTransaction | null>(null);
  partialTarget  = signal<BankTransaction | null>(null);
  acompteTarget  = signal<BankTransaction | null>(null);
  attachTarget   = signal<BankTransaction | null>(null);
  actionError    = signal<RefusalView | null>(null);

  openConfirm(tx: BankTransaction): void {
    this.actionError.set(null);
    this.confirmTarget.set(tx);
  }

  openManual(tx: BankTransaction): void {
    this.actionError.set(null);
    this.manualTarget.set(tx);
  }

  openPartial(tx: BankTransaction): void {
    this.actionError.set(null);
    this.partialTarget.set(tx);
  }

  openAcompte(tx: BankTransaction): void {
    this.actionError.set(null);
    this.acompteTarget.set(tx);
  }

  openAttach(tx: BankTransaction): void {
    if (tx.paymentId == null || !this.access().canAttachDocument) return;
    this.actionError.set(null);
    this.attachTarget.set(tx);
  }

  /** La facture n'est pas parmi les candidates : la recherche du rapprochement manuel prend le relais. */
  onSearchOther(tx: BankTransaction): void {
    this.confirmTarget.set(null);
    this.manualTarget.set(tx);
  }

  /** Ligne en cours de rejet (bouton désactivé le temps de l'appel). */
  readonly rejectingId = signal<number | null>(null);

  /**
   * « Rejeter » est irréversible (la ligne n'est plus jamais proposée ni rapprochée) : une confirmation d'abord,
   * l'appel seulement après le clic sur « Rejeter » dans la fenêtre (F.06 phase 3, P3-F1c).
   */
  rejectTx(tx: BankTransaction): void {
    if (this.rejectingId() != null) return;
    this.actionError.set(null);
    const lang = (this.translate.currentLang() ?? '').startsWith('en') ? 'en' : 'fr';
    this.modals.open(rejectConfirmDialog(tx, {
      lang,
      t: (key, params) => this.translate.instant(key, params),
      formatDate: (iso, l) => formatDate(iso, l),
      formatAmount: (amount, currency, l) => formatNativeAmount(amount, currency, l),
    }, () => this.doReject(tx)));
  }

  private doReject(tx: BankTransaction): void {
    this.rejectingId.set(tx.id);
    this.svc.rejectMatch(tx.id).subscribe({
      next:  () => {
        this.rejectingId.set(null);
        this.refreshNeeded.emit();
      },
      error: err => {
        this.rejectingId.set(null);
        const refusal = refusalView(err, this.translate.instant('PAYMENTS.TX_TABLE.ERROR_REJECT'));
        this.actionError.set(refusal);
        if (refusal.refresh) this.refreshNeeded.emit();
      },
    });
  }

  onConfirmed(): void {
    this.confirmTarget.set(null);
    this.manualTarget.set(null);
    this.refreshNeeded.emit();
  }

  onPartialConfirmed(): void {
    this.partialTarget.set(null);
    this.refreshNeeded.emit();
  }

  onAcompteConfirmed(): void {
    this.acompteTarget.set(null);
    this.refreshNeeded.emit();
  }

  statutConfig(statut: string) {
    return MATCH_STATUT_CONFIG[statut] ?? MATCH_STATUT_CONFIG['UNMATCHED'];
  }

  /** Libellé FR / EN du statut ; statut inconnu de l'écran → son code. */
  statutLabel(statut: string): string {
    const key = `PAYMENTS.STATUT.${statut}`;
    const label = this.translate.instant(key);
    return label && label !== key ? label : statut;
  }

  day(d: string | null): string {
    return formatDate(d, (this.translate.currentLang() ?? '').startsWith('en') ? 'en' : 'fr');
  }
}
