import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import { SelectComponent, SelectOption, FormFieldComponent } from '@khalilrebhiitec/daf360';
import { ReconciliationService } from '../reconciliation.service';
import { BankTransaction } from '../payment.model';
import { ClientService } from '../../clients/client.service';
import { FactListService } from '../../../core/fact-list.service';
import { ListValueDto } from '../../cost/cost.model';
import { UserStore } from '../../../core/user.store';
import { BankAccountService } from '../bank-accounts/bank-account.service';
import type { BankAccountDto } from '../bank-accounts/bank-account.model';
import {
  NO_ACCOUNT, accountOptionLabel, accountSelectionValue, accountsLoadOutcome, bankAccountsAccess, parseAccountSelection,
  strategyView,
} from '../bank-accounts/bank-account.logic';
import { BankStrategyBadgeComponent } from '../bank-accounts/bank-strategy-badge.component';
import { serverMessage } from '../recouvrement-format';
import {
  MANUAL_TX_LIMITS, checkManualTransaction, emptyManualTxForm, manualEntryAccountChoices, manualEntryRules, presetAccount,
} from './manual-transaction.logic';
import type { ManualTxField, ManualTxForm } from './manual-transaction.logic';
import { refusalMessage } from './match.logic';

/**
 * Saisie manuelle d'une opération bancaire de l'entité de l'action.
 *
 * F.06 phase 3, WP3.2 / WP3.5 (lot P3-F1b) — comptes en saisie manuelle (MANUAL_ONLY, ex. Égypte) :
 * - compte bancaire facultatif (comptes ACTIFS de l'entité, MANUAL_ONLY d'abord ; lecture
 *   FACT_VIEW_PAYMENT ou FACT_MANAGE_BANK_ACCOUNTS, sinon le sélecteur disparaît), présélectionné
 *   seulement quand l'import l'a déjà choisi ; sa devise s'impose ;
 * - référence de la pièce justificative OBLIGATOIRE sur un compte MANUAL_ONLY (le fichier se dépose
 *   sur l'encaissement créé à la confirmation) ; donneur d'ordre ; référence MT103 pour un compte SWIFT ;
 * - l'auteur de la saisie est l'utilisateur ; la confirmation revient à un Finance Officer, autre que
 *   l'auteur (quatre yeux annoncés côté serveur — son refus s'affiche). Aucune proposition automatique
 *   sur un compte MANUAL_ONLY.
 */
@Component({
  selector: 'app-manual-transaction-modal',
  imports: [SelectComponent, FormFieldComponent, TranslatePipe, BankStrategyBadgeComponent],
  template: `
<div class="modal-backdrop" (click)="dismissed.emit()">
  <div class="modal-box" role="dialog" aria-modal="true" (click)="$event.stopPropagation()">
    <h3 class="modal-title">{{ 'PAYMENTS.MANUAL_TX.TITLE' | translate }}</h3>

    @if (rules().manualOnly) {
      <div class="info-banner manual-only">{{ 'PAYMENTS.MANUAL_TX.MANUAL_ONLY_INFO' | translate }}</div>
    } @else {
      <div class="info-banner" [innerHTML]="'PAYMENTS.MANUAL_TX.INFO' | translate: { status: ('PAYMENTS.STATUT.UNMATCHED' | translate) }"></div>
    }

    <div class="fields-grid">
      <!-- Compte bancaire de l'opération (F.06 phase 3). -->
      @if (accountsState() !== 'hidden') {
        <div class="field-section full">
          @if (accountsState() === 'error') {
            <span class="field-hint field-hint-error" role="alert">{{ accountsError() }}</span>
          } @else if (accountsState() === 'ready' && !accounts().length) {
            <span class="field-hint">{{ 'PAYMENTS.MANUAL_TX.NO_ACCOUNT' | translate }}</span>
          } @else {
            <daf-select
              [options]="accountOptions()"
              [selected]="[selectionValue()]"
              (selectedChange)="onAccountChange($event)"
              [config]="{ label: ('PAYMENTS.MANUAL_TX.ACCOUNT' | translate), fullWidth: true,
                          disabled: saving() || accountsState() === 'loading',
                          hint: (accountsState() === 'loading' ? ('PAYMENTS.BANK_ACCOUNTS.PICKER.LOADING' | translate)
                                                               : ('PAYMENTS.MANUAL_TX.ACCOUNT_HINT' | translate)) }" />
          }
          @if (selectedAccount(); as a) {
            <app-bank-strategy-badge [strategy]="a.strategy" [showHint]="true" />
          }
        </div>
      }

      <div class="field-section">
        <daf-form-field
          [options]="{ type: 'date', label: ('PAYMENTS.MANUAL_TX.DATE' | translate), required: true, fullWidth: true,
                       error: fieldError('transactionDate') }"
          [value]="form().transactionDate"
          (valueChange)="set('transactionDate', $event)" />
      </div>

      <div class="field-section amount-row">
        <div class="field-section" style="flex:1">
          <daf-form-field
            [options]="{ type: 'number', label: ('PAYMENTS.MANUAL_TX.AMOUNT' | translate), required: true, placeholder: '0.000',
                         fullWidth: true, error: fieldError('amount') }"
            [value]="form().amount"
            (valueChange)="set('amount', $event)" />
        </div>
        <div class="field-section" style="width:120px">
          @if (rules().currencyLocked) {
            <daf-form-field
              [options]="{ label: ('PAYMENTS.MANUAL_TX.CURRENCY' | translate), fullWidth: true, disabled: true }"
              [value]="rules().currency ?? ''" />
          } @else {
            <daf-select
              [options]="currencyOptions()"
              [selected]="form().currency ? [form().currency] : []"
              [config]="{ label: ('PAYMENTS.MANUAL_TX.CURRENCY' | translate), fullWidth: true, error: fieldError('currency') }"
              (selectedChange)="set('currency', $event[0] || '')" />
          }
        </div>
      </div>
      @if (rules().currencyLocked && rules().currency) {
        <span class="field-hint">{{ 'PAYMENTS.MANUAL_TX.CURRENCY_LOCKED' | translate: { currency: rules().currency } }}</span>
      }

      <!-- Pièce justificative : obligatoire sur un compte MANUAL_ONLY. -->
      <div class="field-section full">
        <daf-form-field
          [options]="{ label: ('PAYMENTS.MANUAL_TX.SOURCE_DOC' | translate), required: rules().sourceDocumentRequired,
                       placeholder: ('PAYMENTS.MANUAL_TX.SOURCE_DOC_PH' | translate), maxLength: limits.sourceDocumentRef,
                       fullWidth: true, hint: ('PAYMENTS.MANUAL_TX.SOURCE_DOC_HINT' | translate),
                       error: fieldError('sourceDocumentRef') }"
          [value]="form().sourceDocumentRef"
          (valueChange)="set('sourceDocumentRef', $event)" />
      </div>

      <div class="field-section full">
        <daf-form-field
          [options]="{ label: ('PAYMENTS.MANUAL_TX.PAYER' | translate), placeholder: ('PAYMENTS.MANUAL_TX.PAYER_PH' | translate),
                       maxLength: limits.counterpartyName, fullWidth: true, error: fieldError('counterpartyName') }"
          [value]="form().counterpartyName"
          (valueChange)="set('counterpartyName', $event)" />
      </div>

      @if (rules().showMt103) {
        <div class="field-section full">
          <daf-form-field
            [options]="{ label: ('PAYMENTS.MANUAL_TX.MT103' | translate), maxLength: limits.mt103Reference, fullWidth: true,
                         hint: ('PAYMENTS.MANUAL_TX.MT103_HINT' | translate), error: fieldError('mt103Reference') }"
            [value]="form().mt103Reference"
            (valueChange)="set('mt103Reference', $event)" />
        </div>
      }

      <div class="field-section full">
        <daf-form-field
          [options]="{ label: ('PAYMENTS.MANUAL_TX.REFERENCE' | translate), placeholder: ('PAYMENTS.MANUAL_TX.REF_PH' | translate),
                       maxLength: limits.reference, fullWidth: true, error: fieldError('reference') }"
          [value]="form().reference"
          (valueChange)="set('reference', $event)" />
      </div>

      <div class="field-section full">
        <daf-form-field
          [options]="{ type: 'textarea', label: ('PAYMENTS.MANUAL_TX.DESCRIPTION' | translate), placeholder: ('PAYMENTS.MANUAL_TX.DESC_PH' | translate),
                       rows: 2, maxLength: limits.description, fullWidth: true, error: fieldError('description') }"
          [value]="form().description"
          (valueChange)="set('description', $event)" />
      </div>
    </div>

    <!-- Auteur de la saisie ; la confirmation revient à un autre Finance Officer. -->
    <p class="entered-by">
      <span class="material-symbols-outlined" aria-hidden="true">person</span>
      <span>
        @if (myName()) {
          {{ 'PAYMENTS.MANUAL_TX.ENTERED_BY' | translate: { name: myName() } }}
        }
        {{ 'PAYMENTS.MANUAL_TX.FOUR_EYES' | translate }}
      </span>
    </p>

    @if (formError(); as err) {
      <div class="modal-error" role="alert">{{ err }}</div>
    }
    @if (serverError()) {
      <div class="modal-error" role="alert">{{ serverError() }}</div>
    }

    <div class="modal-actions">
      <button class="btn-cancel" [disabled]="saving()" (click)="dismissed.emit()">{{ 'PAYMENTS.COMMON.CANCEL' | translate }}</button>
      <button class="btn-confirm" [disabled]="saving()" (click)="submit()">
        {{ (saving() ? 'PAYMENTS.COMMON.SAVING' : 'PAYMENTS.MANUAL_TX.CREATE_BTN') | translate }}
      </button>
    </div>
  </div>
</div>
  `,
  styles: [`
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(15,23,42,0.45);
      display: flex; align-items: center; justify-content: center; z-index: 1000;
    }
    .modal-box {
      background: #fff; border-radius: 12px; padding: 2rem; width: 560px; max-width: 95vw;
      max-height: 92vh; overflow-y: auto;
      box-shadow: 0 20px 60px rgba(0,0,0,0.18); display: flex; flex-direction: column; gap: 1.125rem;
    }
    .modal-title { font-size: 1.125rem; font-weight: 700; color: #0f172a; margin: 0; }
    .info-banner {
      background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 6px;
      padding: 0.75rem; font-size: 0.8rem; color: #0369a1; line-height: 1.5;
    }
    .info-banner.manual-only { background: #fffbeb; border-color: #fcd34d; color: #92400e; }
    .fields-grid { display: flex; flex-direction: column; gap: 0.875rem; }
    .field-section { display: flex; flex-direction: column; gap: 0.375rem; }
    .full { width: 100%; }
    .amount-row { flex-direction: row; align-items: flex-end; gap: 0.5rem; }
    .field-hint { font-size: 0.75rem; color: #64748b; }
    .field-hint-error { color: #991b1b; }
    .entered-by {
      display: flex; align-items: flex-start; gap: 0.375rem; margin: 0;
      font-size: 0.8rem; color: #475569; line-height: 1.45;
      .material-symbols-outlined { font-size: 16px; color: #64748b; }
    }
    .modal-error {
      background: #fee2e2; border: 1px solid #fca5a5; border-radius: 6px;
      color: #991b1b; padding: 0.625rem 0.875rem; font-size: 0.875rem;
    }
    .modal-actions { display: flex; justify-content: flex-end; gap: 0.75rem; }
    .btn-cancel {
      padding: 0.5rem 1.25rem; border: 1px solid #cbd5e1; border-radius: 6px;
      background: #fff; color: #374151; font-size: 0.875rem; cursor: pointer;
      &:hover:not(:disabled) { background: #f1f5f9; }
      &:disabled { opacity: 0.5; cursor: default; }
    }
    .btn-confirm {
      padding: 0.5rem 1.25rem; border: none; border-radius: 6px;
      background: #0f172a; color: #fff; font-size: 0.875rem; font-weight: 600; cursor: pointer;
      &:hover:not(:disabled) { background: #1e293b; }
      &:disabled { opacity: 0.5; cursor: default; }
    }
  `],
})
export class ManualTransactionModalComponent implements OnInit {
  private readonly svc          = inject(ReconciliationService);
  private readonly translate    = inject(TranslateService);
  private readonly clientSvc    = inject(ClientService);
  private readonly listSvc      = inject(FactListService);
  private readonly bankAccounts = inject(BankAccountService);
  private readonly userStore    = inject(UserStore);

  /** Compte choisi à l'import (MANUAL_ONLY → « Ouvrir la saisie manuelle »), gardé s'il est proposé. */
  readonly presetAccountId = input<number | null>(null);

  dismissed = output<void>();
  confirmed = output<BankTransaction>();

  readonly limits = MANUAL_TX_LIMITS;

  /** Devises de la liste admin `CURRENCY` du pays de l'utilisateur (Finance → Admin → Listes). */
  readonly currencies = signal<ListValueDto[]>([]);
  readonly currencyOptions = computed<SelectOption[]>(() =>
    this.currencies().map(c => ({ value: c.code, label: c.code })));

  readonly form = signal<ManualTxForm>(emptyManualTxForm());

  // ── Compte bancaire ───────────────────────────────────────────────────────
  private readonly access = computed(() => {
    this.userStore.permissions();
    return bankAccountsAccess(code => this.userStore.hasPermission(code));
  });
  readonly accountsState = signal<'hidden' | 'loading' | 'ready' | 'error'>('hidden');
  readonly accountsError = signal<string | null>(null);
  readonly accounts      = signal<BankAccountDto[]>([]);

  readonly selectedAccount = computed(() => this.accounts().find(a => a.id === this.form().bankAccountId) ?? null);
  readonly rules           = computed(() => manualEntryRules(this.selectedAccount()));
  readonly selectionValue  = computed(() => accountSelectionValue(this.selectedAccount()?.id ?? null));

  readonly accountOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { value: NO_ACCOUNT, label: t('PAYMENTS.MANUAL_TX.ACCOUNT_NONE') },
      ...this.accounts().map(a => {
        const s = strategyView(a.strategy);
        return { value: String(a.id), label: s ? `${accountOptionLabel(a)} — ${this.translate.instant(s.key, { code: s.code })}` : accountOptionLabel(a) };
      }),
    ];
  });

  /** Nom de l'auteur de la saisie (l'utilisateur), affiché comme dans la piste d'audit. */
  readonly myName = computed(() => (this.userStore.user()?.fullName ?? '').trim());

  // ── Contrôle ──────────────────────────────────────────────────────────────
  readonly check     = computed(() => checkManualTransaction(this.form(), this.selectedAccount()));
  /** Les erreurs ne s'affichent qu'après une tentative d'enregistrement. */
  readonly submitted = signal(false);
  readonly saving      = signal(false);
  readonly serverError = signal<string | null>(null);
  readonly formError = computed(() => {
    const c = this.check();
    if (!this.submitted() || !c.errorKey || c.field) return null;
    return this.translate.instant(c.errorKey, c.errorParams);
  });

  ngOnInit(): void {
    this.clientSvc.getMyPays().subscribe(paysId => {
      if (!paysId) return;
      this.listSvc.getListValues('CURRENCY', paysId).subscribe(values => {
        this.currencies.set(values);
        if (!this.form().currency && values.length) {
          this.form.update(f => ({ ...f, currency: (values.find(v => v.isDefault) ?? values[0]).code }));
        }
      });
    });
    this.loadAccounts();
  }

  /** Comptes actifs de l'entité de la saisie ; 403 = sélecteur masqué (saisie sans compte, comme avant). */
  private loadAccounts(): void {
    if (!this.access().canRead) return;
    const entityId = this.svc.paysId();
    this.accountsState.set('loading');
    this.bankAccounts.list(entityId, true).subscribe({
      next: list => {
        const choices = manualEntryAccountChoices(list, entityId);
        this.accounts.set(choices);
        this.form.update(f => ({ ...f, bankAccountId: presetAccount(this.presetAccountId(), choices) }));
        this.accountsState.set('ready');
      },
      error: err => {
        this.accounts.set([]);
        this.form.update(f => ({ ...f, bankAccountId: null }));
        if (accountsLoadOutcome(err) === 'hidden') {
          this.accountsState.set('hidden');
          return;
        }
        this.accountsState.set('error');
        this.accountsError.set(serverMessage(err, this.translate.instant('PAYMENTS.MANUAL_TX.ACCOUNTS_ERROR')));
      },
    });
  }

  onAccountChange(values: string[]): void {
    this.form.update(f => ({ ...f, bankAccountId: parseAccountSelection(values[values.length - 1]) }));
    this.serverError.set(null);
  }

  set(field: ManualTxField, value: unknown): void {
    this.form.update(f => ({ ...f, [field]: field === 'amount' ? (value ?? null) : (value ?? '') + '' }));
    this.serverError.set(null);
  }

  /** Erreur d'un champ (après une tentative) : le texte s'affiche sous le champ. */
  fieldError(field: ManualTxField): string | undefined {
    const c = this.check();
    return this.submitted() && c.errorKey && c.field === field ? this.translate.instant(c.errorKey, c.errorParams) : undefined;
  }

  submit(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    const request = this.check().request;
    if (!request) return;
    this.saving.set(true);
    this.serverError.set(null);
    this.svc.createManualTransaction(request).subscribe({
      next:  tx  => { this.saving.set(false); this.confirmed.emit(tx); },
      error: err => {
        this.saving.set(false);
        // ProblemDetail.detail : pièce obligatoire (MANUAL_ONLY), devise ≠ compte, compte d'une autre entité…
        this.serverError.set(refusalMessage(err, this.translate.instant('PAYMENTS.MANUAL_TX.ERROR'), k => this.translate.instant(k)));
      },
    });
  }
}
