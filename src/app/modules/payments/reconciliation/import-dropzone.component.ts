import { Component, computed, effect, inject, output, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import { SelectComponent } from '@khalilrebhiitec/daf360';
import type { SelectOption } from '@khalilrebhiitec/daf360';
import { ReconciliationService } from '../reconciliation.service';
import { ImportSummary } from '../payment.model';
import { BankAccountService } from '../bank-accounts/bank-account.service';
import type { BankAccountDto } from '../bank-accounts/bank-account.model';
import {
  NO_ACCOUNT, accountOptionLabel, accountSelectionValue, accountsLoadOutcome, bankAccountsAccess, canImportWith,
  importAccountChoices, importAccountView, keepSelectedAccount, parseAccountSelection,
} from '../bank-accounts/bank-account.logic';
import { BankStrategyBadgeComponent } from '../bank-accounts/bank-strategy-badge.component';
import { serverMessage } from '../recouvrement-format';
import { reconciliationAccess } from './match.logic';
import { UserStore } from '../../../core/user.store';
import { FinancePaths } from '../../../core/finance-paths';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_EXTENSIONS  = ['.ofx', '.xml'];

/**
 * Import d'un relevé bancaire (OFX / CAMT.053) de l'entité de l'action.
 *
 * Compte bancaire (F.06 phase 3, WP3.5) — facultatif, jamais présélectionné : les comptes ACTIFS de
 * l'entité de l'import (lecture FACT_VIEW_PAYMENT ou FACT_MANAGE_BANK_ACCOUNTS ; sans ce droit le
 * sélecteur n'apparaît pas et l'import reste celui d'avant). Le compte choisi montre sa stratégie, la
 * devise attendue du relevé (le serveur refuse une autre devise) et, en MANUAL_ONLY, que l'import de
 * fichier est refusé — renvoi vers la saisie manuelle. Les refus du serveur (`detail`) s'affichent.
 */
@Component({
  selector: 'app-import-dropzone',
  imports: [TranslatePipe, SelectComponent, BankStrategyBadgeComponent],
  template: `
<div class="dropzone-section">

  <!-- Compte bancaire du relevé (facultatif). -->
  @if (accountsState() !== 'hidden') {
    <div class="account-picker">
      @if (accountsState() === 'error') {
        <span class="account-hint account-error" role="alert">{{ accountsError() }}</span>
      } @else if (accountsState() === 'ready' && !choices().length) {
        <span class="account-hint">{{ 'PAYMENTS.BANK_ACCOUNTS.PICKER.NO_ACCOUNT' | translate }}</span>
      } @else {
        <daf-select
          [options]="accountOptions()"
          [selected]="[selectionValue()]"
          (selectedChange)="onAccountChange($event)"
          [config]="{ label: ('PAYMENTS.BANK_ACCOUNTS.PICKER.LABEL' | translate), fullWidth: true,
                      disabled: uploading() || accountsState() === 'loading',
                      hint: (accountsState() === 'loading' ? ('PAYMENTS.BANK_ACCOUNTS.PICKER.LOADING' | translate)
                             : accountView() ? '' : ('PAYMENTS.BANK_ACCOUNTS.PICKER.HINT' | translate)) }" />
      }

      @if (accountView(); as v) {
        <div class="account-info">
          <app-bank-strategy-badge [strategy]="v.strategy?.code" [showHint]="true" />
          @if (v.manualOnly) {
            <div class="manual-only" role="status">
              <p>
                <strong>{{ 'PAYMENTS.BANK_ACCOUNTS.PICKER.MANUAL_ONLY_TITLE' | translate }}</strong>
                {{ 'PAYMENTS.BANK_ACCOUNTS.PICKER.MANUAL_ONLY_TEXT' | translate }}
              </p>
              @if (canEnterManually()) {
                <button type="button" class="btn-link" (click)="manualEntryRequested.emit(selectedAccountId())">
                  {{ 'PAYMENTS.BANK_ACCOUNTS.PICKER.MANUAL_ENTRY' | translate }}
                </button>
              }
            </div>
          } @else if (v.currency) {
            <span class="account-hint">{{ 'PAYMENTS.BANK_ACCOUNTS.PICKER.CURRENCY_HINT' | translate: { currency: v.currency } }}</span>
          }
        </div>
      }

      @if (canManageAccounts()) {
        <button type="button" class="btn-link btn-manage" (click)="openAccountsAdmin()">
          {{ 'PAYMENTS.BANK_ACCOUNTS.PICKER.MANAGE' | translate }}
        </button>
      }
    </div>
  }

  <div class="dropzone" [class.dragging]="isDragging()" [class.has-file]="selectedFile()"
    (dragover)="onDragOver($event)"
    (dragleave)="onDragLeave($event)"
    (drop)="onDrop($event)"
    (click)="fileInput.click()">

    <input #fileInput type="file" accept=".ofx,.xml" style="display:none"
      (change)="onFileChange($event)" />

    @if (!selectedFile()) {
      <div class="dropzone-idle">
        <span class="dz-icon">📂</span>
        <span class="dz-primary">{{ 'PAYMENTS.IMPORT.DROP_PRIMARY' | translate }}</span>
        <span class="dz-secondary">{{ 'PAYMENTS.IMPORT.DROP_SECONDARY' | translate }}</span>
      </div>
    } @else {
      <div class="dropzone-file">
        <div class="file-info">
          <span class="file-name">{{ selectedFile()!.name }}</span>
          <span class="file-size">{{ formatSize(selectedFile()!.size) }}</span>
        </div>
        @if (detectedFormat()) {
          <span class="format-badge" [class.badge-ofx]="detectedFormat() === 'OFX'"
            [class.badge-camt]="detectedFormat() === 'CAMT053'">
            {{ detectedFormat() }}
          </span>
        }
        <button class="clear-file" [title]="'PAYMENTS.IMPORT.CLEAR' | translate" (click)="clearFile($event)">✕</button>
      </div>
    }
  </div>

  @if (validationError()) {
    <div class="dz-error">{{ validationError() }}</div>
  }

  @if (uploading()) {
    <div class="upload-progress">{{ 'PAYMENTS.IMPORT.UPLOADING' | translate }}</div>
  }

  @if (uploadError()) {
    <div class="dz-error">{{ uploadError() }}</div>
  }

  <div class="dz-actions">
    <button class="btn-import"
      [disabled]="!selectedFile() || !detectedFormat() || uploading() || !canImport()"
      [title]="canImport() ? '' : ('PAYMENTS.BANK_ACCOUNTS.PICKER.MANUAL_ONLY_TEXT' | translate)"
      (click)="upload()">
      {{ (uploading() ? 'PAYMENTS.IMPORT.UPLOADING_SHORT' : 'PAYMENTS.IMPORT.UPLOAD_BTN') | translate }}
    </button>
  </div>

</div>
  `,
  styles: [`
    .dropzone-section { display: flex; flex-direction: column; gap: 0.75rem; }
    .dropzone {
      border: 2px dashed #cbd5e1; border-radius: 10px; padding: 2rem;
      cursor: pointer; transition: border-color 0.15s, background 0.15s;
      min-height: 120px; display: flex; align-items: center; justify-content: center;

      &:hover, &.dragging { border-color: #3b82f6; background: #eff6ff; }
      &.has-file { border-style: solid; border-color: #3b82f6; background: #f0f9ff; }
    }
    .dropzone-idle { display: flex; flex-direction: column; align-items: center; gap: 0.5rem; }
    .dz-icon { font-size: 2rem; }
    .dz-primary { font-size: 0.9375rem; font-weight: 500; color: #1e40af; }
    .dz-secondary { font-size: 0.8125rem; color: #64748b; }
    .dropzone-file {
      display: flex; align-items: center; gap: 1rem; width: 100%; flex-wrap: wrap;
    }
    .file-info { display: flex; flex-direction: column; gap: 0.125rem; flex: 1; }
    .file-name { font-weight: 500; color: #0f172a; font-size: 0.9rem; word-break: break-all; }
    .file-size { font-size: 0.75rem; color: #64748b; }
    .format-badge {
      padding: 0.25rem 0.75rem; border-radius: 20px; font-size: 0.8rem; font-weight: 700;
      letter-spacing: 0.05em;
    }
    .badge-ofx  { background: #dbeafe; color: #1e40af; }
    .badge-camt { background: #d1fae5; color: #065f46; }
    .clear-file {
      width: 28px; height: 28px; border: 1px solid #e2e8f0; background: #fff;
      border-radius: 50%; cursor: pointer; display: flex; align-items: center;
      justify-content: center; font-size: 0.75rem; color: #64748b;
      &:hover { background: #fee2e2; color: #991b1b; border-color: #fca5a5; }
    }
    .dz-error {
      background: #fee2e2; border: 1px solid #fca5a5; border-radius: 6px;
      color: #991b1b; padding: 0.5rem 0.75rem; font-size: 0.875rem;
    }
    .upload-progress { font-size: 0.875rem; color: #1e40af; font-style: italic; }
    .account-picker { display: flex; flex-direction: column; gap: 0.5rem; }
    .account-info { display: flex; flex-direction: column; gap: 0.5rem; }
    .account-hint { font-size: 0.8125rem; color: #64748b; }
    .account-error { color: #991b1b; }
    .manual-only {
      display: flex; flex-direction: column; align-items: flex-start; gap: 0.375rem;
      background: #fffbeb; border: 1px solid #fcd34d; border-radius: 6px;
      color: #92400e; padding: 0.5rem 0.75rem; font-size: 0.8125rem;
      p { margin: 0; }
    }
    .btn-link {
      background: none; border: none; padding: 0; cursor: pointer;
      color: #1e40af; font-size: 0.8125rem; font-weight: 600; text-decoration: underline;
      &:hover { color: #1e3a8a; }
    }
    .btn-manage { align-self: flex-start; }
    .dz-actions { display: flex; justify-content: flex-end; }
    .btn-import {
      padding: 0.5rem 1.5rem; background: #1e40af; color: #fff; border: none;
      border-radius: 6px; font-size: 0.875rem; font-weight: 600; cursor: pointer;
      transition: background 0.15s;
      &:hover:not(:disabled) { background: #1e3a8a; }
      &:disabled { opacity: 0.5; cursor: default; }
    }
  `],
})
export class ImportDropzoneComponent {
  private readonly svc          = inject(ReconciliationService);
  private readonly translate    = inject(TranslateService);
  private readonly bankAccounts = inject(BankAccountService);
  private readonly userStore    = inject(UserStore);
  private readonly router       = inject(Router);
  private readonly paths        = inject(FinancePaths);

  imported = output<ImportSummary>();
  /** Compte MANUAL_ONLY choisi : l'écran parent ouvre la saisie manuelle, ce compte présélectionné. */
  manualEntryRequested = output<number | null>();

  isDragging      = signal(false);
  selectedFile    = signal<File | null>(null);
  detectedFormat  = signal<'OFX' | 'CAMT053' | null>(null);
  validationError = signal<string | null>(null);
  uploading       = signal(false);
  uploadError     = signal<string | null>(null);

  // ── Compte bancaire du relevé (F.06 phase 3, WP3.5) ─────────────────────────

  private readonly access = computed(() => {
    this.userStore.permissions();
    return bankAccountsAccess(code => this.userStore.hasPermission(code));
  });
  readonly canManageAccounts = computed(() => this.access().canManage);
  /** Saisie manuelle : FACT_MANAGE_PAYMENT, comme le serveur (F.06 phase 3, P3-F1b). */
  readonly canEnterManually = computed(() => {
    this.userStore.permissions();
    return reconciliationAccess(code => this.userStore.hasPermission(code)).canAct;
  });

  /** `hidden` : pas le droit de lire les comptes (ou 403) — l'import reste celui d'avant. */
  readonly accountsState = signal<'hidden' | 'loading' | 'ready' | 'error'>('hidden');
  readonly accountsError = signal<string | null>(null);
  /** Comptes proposés : actifs, de l'entité de l'import, par libellé. */
  readonly choices = signal<BankAccountDto[]>([]);
  readonly selectedAccountId = signal<number | null>(null);

  readonly selectedAccount = computed(() => this.choices().find(a => a.id === this.selectedAccountId()) ?? null);
  readonly accountView     = computed(() => importAccountView(this.selectedAccount()));
  /** MANUAL_ONLY : pas d'import de fichier sur ce compte (le serveur le refusera aussi). */
  readonly canImport       = computed(() => canImportWith(this.selectedAccount()));
  readonly selectionValue  = computed(() => accountSelectionValue(this.selectedAccountId()));

  readonly accountOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: NO_ACCOUNT, label: this.translate.instant('PAYMENTS.BANK_ACCOUNTS.PICKER.NONE') },
      ...this.choices().map(a => ({ value: String(a.id), label: accountOptionLabel(a) })),
    ];
  });

  private accountsSeq = 0;
  private accountsEntity: number | null | undefined = undefined;

  /** L'entité de l'import (drapeaux de la barre) ou le droit de lecture changent : comptes rechargés. */
  private readonly followEntity = effect(() => {
    const canRead = this.access().canRead;
    const entityId = this.svc.paysId();
    untracked(() => this.loadAccounts(canRead, entityId));
  });

  private loadAccounts(canRead: boolean, entityId: number | null): void {
    const seq = ++this.accountsSeq;
    // Autre entité : la sélection précédente ne vaut plus (compte d'une autre entité = 422).
    if (entityId !== this.accountsEntity) this.selectedAccountId.set(null);
    this.accountsEntity = entityId;
    this.accountsError.set(null);
    if (!canRead) {
      this.choices.set([]);
      this.selectedAccountId.set(null);
      this.accountsState.set('hidden');
      return;
    }
    this.accountsState.set('loading');
    this.bankAccounts.list(entityId, true).subscribe({
      next: list => {
        if (seq !== this.accountsSeq) return;
        const choices = importAccountChoices(list, entityId);
        this.choices.set(choices);
        this.selectedAccountId.update(id => keepSelectedAccount(id, choices));
        this.accountsState.set('ready');
      },
      error: err => {
        if (seq !== this.accountsSeq) return;
        this.choices.set([]);
        this.selectedAccountId.set(null);
        if (accountsLoadOutcome(err) === 'hidden') {
          this.accountsState.set('hidden');
          return;
        }
        this.accountsState.set('error');
        this.accountsError.set(serverMessage(err, this.translate.instant('PAYMENTS.BANK_ACCOUNTS.PICKER.LOAD_ERROR')));
      },
    });
  }

  onAccountChange(values: string[]): void {
    this.selectedAccountId.set(parseAccountSelection(values[values.length - 1]));
    this.uploadError.set(null);
  }

  /** Administration › Comptes bancaires (FACT_MANAGE_BANK_ACCOUNTS). */
  openAccountsAdmin(): void {
    this.router.navigate([`${this.paths.root()}/admin`], { queryParams: { tab: 'bank-accounts' } });
  }

  onDragOver(e: DragEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.isDragging.set(true);
  }

  onDragLeave(e: DragEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.isDragging.set(false);
  }

  onDrop(e: DragEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.isDragging.set(false);
    const file = e.dataTransfer?.files?.[0] ?? null;
    this.setFile(file);
  }

  onFileChange(e: Event): void {
    const file = (e.target as HTMLInputElement).files?.[0] ?? null;
    this.setFile(file);
  }

  clearFile(e: Event): void {
    e.stopPropagation();
    this.selectedFile.set(null);
    this.detectedFormat.set(null);
    this.validationError.set(null);
    this.uploadError.set(null);
  }

  private setFile(file: File | null): void {
    this.validationError.set(null);
    this.uploadError.set(null);

    if (!file) {
      this.selectedFile.set(null);
      this.detectedFormat.set(null);
      return;
    }

    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      this.validationError.set(this.translate.instant('PAYMENTS.IMPORT.ERR_FORMAT'));
      this.selectedFile.set(null);
      this.detectedFormat.set(null);
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      this.validationError.set(this.translate.instant('PAYMENTS.IMPORT.ERR_SIZE'));
      this.selectedFile.set(null);
      this.detectedFormat.set(null);
      return;
    }

    const fmt = ext === '.ofx' ? 'OFX' : 'CAMT053';
    this.selectedFile.set(file);
    this.detectedFormat.set(fmt);
  }

  upload(): void {
    const file = this.selectedFile(), fmt = this.detectedFormat();
    if (!file || !fmt || !this.canImport()) return;
    this.uploading.set(true);
    this.uploadError.set(null);
    this.svc.importFile(file, fmt, this.selectedAccount()?.id ?? null).subscribe({
      next: summary => {
        this.uploading.set(false);
        this.selectedFile.set(null);
        this.detectedFormat.set(null);
        this.imported.emit(summary);
      },
      error: err => {
        this.uploading.set(false);
        // ProblemDetail.detail (compte d'une autre entité, inactif, devise du fichier ≠ devise du
        // compte, compte MANUAL_ONLY, fichier illisible…), sinon le texte générique.
        this.uploadError.set(serverMessage(err, this.translate.instant('PAYMENTS.IMPORT.ERR_UPLOAD')));
      },
    });
  }

  formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} ${this.translate.instant('PAYMENTS.IMPORT.SIZE_B')}`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${this.translate.instant('PAYMENTS.IMPORT.SIZE_KB')}`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} ${this.translate.instant('PAYMENTS.IMPORT.SIZE_MB')}`;
  }
}
