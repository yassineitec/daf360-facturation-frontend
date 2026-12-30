import { Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, FileUploadComponent } from '@khalilrebhiitec/daf360';
import type { UploadedFile } from '@khalilrebhiitec/daf360';
import { ReceiptService } from '../recouvrement-receipts/receipt.service';
import { RECEIPT_LIMITS } from '../recouvrement-receipts/receipt.model';
import { serverMessage } from '../recouvrement-format';

/**
 * Dépôt de la pièce justificative sur l'encaissement créé par une confirmation de rapprochement
 * (`POST /recouvrement/receipts/{paymentId}/document`, FACT_MANAGE_PAYMENT ou FACT_VALIDATE_MANUAL_RECEIPT) —
 * le même flux que la fenêtre « Enregistrer un paiement ». Le fichier remplace la référence libre sur
 * l'encaissement ; la référence saisie reste sur la ligne bancaire et dans l'historique.
 * F.06 phase 3, WP3.5 (lot P3-F1b).
 */
@Component({
  selector: 'app-receipt-document-upload',
  imports: [TranslatePipe, ButtonComponent, FileUploadComponent],
  template: `
    <div class="doc-upload">
      <p class="doc-title">{{ 'RECOUVREMENT.RECEIPTS.MODAL.DOCUMENT_TITLE' | translate }}</p>
      @if (sourceDocumentRef()) {
        <p class="doc-ref">{{ 'PAYMENTS.RECON.TX.SOURCE_DOC_REMINDER' | translate: { ref: sourceDocumentRef() } }}</p>
      }
      @if (uploadedName(); as name) {
        <p class="doc-done" role="status">
          <span class="material-symbols-outlined" aria-hidden="true">attach_file</span>
          {{ 'RECOUVREMENT.RECEIPTS.MODAL.DOCUMENT_DONE' | translate: { name: name } }}
        </p>
      } @else {
        <daf-file-upload [config]="fileConfig()" [(files)]="files" />
        <p class="doc-hint">{{ 'RECOUVREMENT.RECEIPTS.MODAL.DOCUMENT_HINT' | translate }}</p>
        <p class="doc-hint">{{ 'PAYMENTS.RECON.TX.ATTACH_HINT' | translate }}</p>
        @if (error(); as err) {
          <div class="doc-error" role="alert">{{ err }}</div>
        }
        <div class="doc-actions">
          <daf-button
            [label]="'RECOUVREMENT.RECEIPTS.MODAL.UPLOAD' | translate"
            variant="secondary"
            [options]="{ iconStart: 'upload_file', loading: uploading(), disabled: uploading() || !validFile() }"
            (onClick)="upload()" />
        </div>
      }
    </div>
  `,
  styles: [`
    .doc-upload { display: flex; flex-direction: column; gap: 0.5rem; }
    .doc-title {
      margin: 0; font-size: 0.7rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;
    }
    .doc-ref { margin: 0; font-size: 0.8125rem; color: #334155; }
    .doc-hint { margin: 0; font-size: 0.75rem; color: #64748b; }
    .doc-done {
      margin: 0; display: flex; align-items: center; gap: 0.375rem; padding: 0.5rem 0.75rem;
      background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; color: #166534; font-size: 0.8125rem;
    }
    .doc-done .material-symbols-outlined { font-size: 16px; }
    .doc-error {
      background: #fee2e2; border: 1px solid #fca5a5; border-radius: 6px;
      color: #991b1b; padding: 0.5rem 0.75rem; font-size: 0.8125rem;
    }
    .doc-actions { display: flex; justify-content: flex-end; }
  `],
})
export class ReceiptDocumentUploadComponent {
  private readonly receipts  = inject(ReceiptService);
  private readonly translate = inject(TranslateService);

  /** Encaissement créé par la confirmation (`BankTransaction.paymentId`). */
  readonly paymentId = input.required<number>();
  /** Référence libre saisie avec l'opération (rappel), facultative. */
  readonly sourceDocumentRef = input<string | null | undefined>(null);
  /** Pièce déposée (nom du fichier). */
  readonly uploaded = output<string>();

  readonly files        = signal<UploadedFile[]>([]);
  readonly uploading    = signal(false);
  readonly uploadedName = signal<string | null>(null);
  readonly error        = signal<string | null>(null);

  readonly fileConfig = computed(() => ({
    maxSizeMb: RECEIPT_LIMITS.fileMb,
    accept: '.pdf,.png,.jpg,.jpeg,.tif,.tiff,.doc,.docx,.xls,.xlsx',
    locale: (this.translate.currentLang() ?? 'fr').startsWith('en') ? 'en-GB' : 'fr-FR',
  }));

  readonly validFile = computed(() => this.files().find(f => !f.error)?.file ?? null);

  upload(): void {
    const file = this.validFile();
    if (!file || this.uploading()) return;
    this.uploading.set(true);
    this.error.set(null);
    this.receipts.uploadDocument(this.paymentId(), file).subscribe({
      next: () => {
        this.uploading.set(false);
        this.uploadedName.set(file.name);
        this.files.set([]);
        this.uploaded.emit(file.name);
      },
      error: err => {
        this.uploading.set(false);
        this.error.set(serverMessage(err, this.translate.instant('RECOUVREMENT.RECEIPTS.MODAL.UPLOAD_ERROR')));
      },
    });
  }
}
