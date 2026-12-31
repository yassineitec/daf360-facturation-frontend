import { Component, TemplateRef, ViewChild, computed, inject, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, FileUploadComponent, FormFieldComponent, ModalRef, ModalService,
  MultiDatePickerComponent, SelectComponent, SelectOption,
} from '@khalilrebhiitec/daf360';
import type { UploadedFile } from '@khalilrebhiitec/daf360';
import { InvoiceService } from './invoice.service';
import { Observable } from 'rxjs';
import { InvoiceListItem, InvoiceDetail, RecordPaymentResponse } from './invoice.model';
import { ReceiptService } from '../payments/recouvrement-receipts/receipt.service';
import {
  RECEIPT_CHANNELS, RECEIPT_LIMITS, ReceiptChannel, ReceiptFields,
} from '../payments/recouvrement-receipts/receipt.model';
import {
  asChannel, channelAfterMethodChange, channelDetails, findCreatedPayment, methodAfterChannelChange,
  savedPaymentFromRecordResponse,
} from '../payments/recouvrement-receipts/receipt.logic';
import type { SavedPaymentRef } from '../payments/recouvrement-receipts/receipt.logic';
import { UserStore } from '../../core/user.store';
import { DisplayCurrencyPipe } from '../../shared/display-currency.pipe';
import { FactListService } from '../../core/fact-list.service';
import { ListValueDto, localizedLabel } from '../cost/cost.model';

/**
 * « Enregistrer un paiement » — un dialogue `ModalService`, même construction que
 * `app-reglement-modal` (cost/modals) : on monte le composant UNE fois, sans `@if`
 * (`<app-payment-modal #paymentModal />`), et on appelle `.open(invoice, onSaved)`.
 *
 * Pourquoi plus de `@if` + `(closed)` : le ✕ de l'en-tête et le fond du dialogue ferment
 * via la lib, qui n'expose aucun rappel de fermeture — l'appelant ne saurait jamais que
 * l'utilisateur a abandonné, son drapeau resterait à `true` et le bouton ne rouvrirait
 * plus rien. `onSaved` n'est appelé qu'après un enregistrement réussi.
 *
 * Enregistrer/Annuler vivent dans le corps plutôt que dans `ModalConfig.buttons` : ce
 * tableau est un instantané non réactif, et `saving()` doit piloter le spinner.
 *
 * ── Source des modes de paiement ─────────────────────────────────────────────────
 * La liste configurable `PAYMENT_METHOD` (Finance → Admin → Listes, V12) du pays de la
 * facture. Le CODE part tel quel dans `RecordPaymentRequest.paymentMethod` et est
 * stocké en texte libre dans `payments.payment_method` — les codes semés (VIREMENT,
 * CHEQUE, CARTE, ESPECES, AUTRE) reprennent ceux de l'ancienne constante `PAYMENT_MODES`,
 * donc les encaissements déjà enregistrés restent lisibles.
 *
 * ── Canal et pièce (F.06 WP1F.3) ─────────────────────────────────────────────────
 * Le canal (SWIFT international / virement domestique / chèque / autre) et le mode se suivent
 * comme côté serveur (`ReceiptChannel`) : VIREMENT ↔ virements, CHEQUE ↔ chèque, le reste ↔
 * autre. Seuls les détails du canal choisi partent (référence MT103, détails du virement,
 * chèque n° / banque / date), avec une référence libre de pièce facultative.
 *
 * `POST /invoices/{id}/payment` renvoie la FACTURE : après l'enregistrement, la liste des
 * encaissements est relue pour retrouver la ligne créée, son statut de validation (au-dessus
 * du seuil de l'entité : « en attente de validation par le Finance Manager ») et son id, qui
 * permet de déposer la pièce justificative. Le dialogue reste alors ouvert sur ce récapitulatif.
 */
@Component({
  selector: 'app-payment-modal',
  standalone: true,
  imports: [
    TranslatePipe, DisplayCurrencyPipe,
    FormFieldComponent, MultiDatePickerComponent, SelectComponent, ButtonComponent, FileUploadComponent,
  ],
  template: `
    <ng-template #tpl>
      @if (step() === 'done') {
        <!-- Récapitulatif après enregistrement : statut de validation et pièce justificative. -->
        <div class="flex flex-col gap-4">
          <div class="flex items-center gap-2 rounded-xl bg-success/10 px-3 py-2 text-body-sm text-success" role="status">
            <span class="material-symbols-outlined text-base">task_alt</span>
            {{ (editingPaymentId() ? 'RECOUVREMENT.RECEIPTS.MODAL.UPDATED' : 'RECOUVREMENT.RECEIPTS.MODAL.SAVED') | translate }}
          </div>

          @if (savedPayment()?.validationStatus === 'PENDING_VALIDATION') {
            <div class="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-body-sm text-warning" role="alert">
              <span class="material-symbols-outlined text-base">hourglass_top</span>
              <span>{{ 'RECOUVREMENT.RECEIPTS.MODAL.PENDING_MESSAGE' | translate }}</span>
            </div>
          }

          @if (canUpload()) {
            <div class="flex flex-col gap-2">
              <p class="text-label-caps font-extrabold uppercase tracking-widest text-on-surface-variant">
                {{ 'RECOUVREMENT.RECEIPTS.MODAL.DOCUMENT_TITLE' | translate }}
              </p>
              @if (uploadedName()) {
                <div class="flex items-center gap-2 rounded-lg bg-surface-container px-3 py-2 text-body-sm text-on-surface">
                  <span class="material-symbols-outlined text-base text-teal">attach_file</span>
                  {{ 'RECOUVREMENT.RECEIPTS.MODAL.DOCUMENT_DONE' | translate:{ name: uploadedName() } }}
                </div>
              } @else {
                <daf-file-upload [config]="fileConfig()" [(files)]="files" />
                <p class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.RECEIPTS.MODAL.DOCUMENT_HINT' | translate }}</p>
              }
            </div>
          }

          @if (serverError()) {
            <div class="rounded-lg bg-danger/10 px-3 py-2 text-body-sm text-danger">{{ serverError() }}</div>
          }

          <div class="flex justify-end gap-2.5 pt-1">
            @if (canUpload() && !uploadedName()) {
              <daf-button
                [label]="'RECOUVREMENT.RECEIPTS.MODAL.UPLOAD' | translate"
                variant="secondary"
                [options]="{ iconStart: 'upload_file', loading: uploading(), disabled: uploading() || !validFile() }"
                (onClick)="upload()" />
            }
            <daf-button
              [label]="'RECOUVREMENT.RECEIPTS.MODAL.CLOSE' | translate"
              variant="primary"
              [options]="{ disabled: uploading() }"
              (onClick)="modalRef?.close()" />
          </div>
        </div>
      } @else {
      <div class="flex flex-col gap-4">

        <!-- La facture concernée : rappel en lecture seule, même bloc que la ligne de
             coût dans app-reglement-modal. -->
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-surface-container p-3">
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="text-body-md font-bold text-on-surface">
              {{ invoice()?.invoiceNumber ?? ('INVOICING.PAYMENT_MODAL.DRAFT' | translate) }}
            </span>
            <span class="daf-text-truncate text-body-sm text-on-surface-variant">{{ invoice()?.clientNom }}</span>
          </div>
          <div class="flex flex-col items-end gap-0.5">
            <span class="text-label-caps font-extrabold uppercase tracking-widest text-on-surface-variant">
              {{ 'INVOICING.PAYMENT_MODAL.NET_A_PAYER' | translate }}
            </span>
            <span class="text-body-md font-bold text-on-surface">
              {{ invoice()?.montantNetAPayer | displayCurrency : invoice()?.devise : 'stock' }}
            </span>
          </div>
        </div>

        <daf-multi-date-picker
          [config]="{
            label: ('INVOICING.PAYMENT_MODAL.DATE_LABEL' | translate), required: true,
            error: (touched() && !dateIso()) ? ('INVOICING.PAYMENT_MODAL.DATE_REQUIRED' | translate) : undefined
          }"
          [value]="dateValue()"
          (valueChange)="setDate($any($event))" />

        <daf-form-field
          [options]="{
            label: ('INVOICING.PAYMENT_MODAL.AMOUNT_LABEL' | translate:{ devise: invoice()?.devise }),
            type: 'number', required: true, placeholder: '0.00',
            error: (touched() && !(montant()! > 0)) ? ('INVOICING.PAYMENT_MODAL.AMOUNT_REQUIRED' | translate) : undefined
          }"
          [value]="montant()"
          (valueChange)="montant.set($event === null || $event === '' ? null : +$event)" />

        <!-- Seuil de validation de l'entité (lisible seulement avec l'accès aux paramètres). -->
        @if (threshold() != null && !editingPaymentId()) {
          <p class="-mt-2 flex items-start gap-1.5 text-[12px] text-on-surface-variant">
            <span class="material-symbols-outlined text-[16px]">info</span>
            {{ 'RECOUVREMENT.RECEIPTS.MODAL.THRESHOLD_HINT' | translate:{ amount: thresholdText() } }}
          </p>
        }

        <daf-select
          [options]="modeOptions()"
          [selected]="mode() ? [mode()] : []"
          [config]="{
            label: ('INVOICING.PAYMENT_MODAL.MODE_LABEL' | translate),
            placeholder: ('INVOICING.PAYMENT_MODAL.MODE_SELECT' | translate),
            required: true,
            error: (touched() && !mode()) ? ('INVOICING.PAYMENT_MODAL.MODE_REQUIRED' | translate) : undefined
          }"
          (selectedChange)="onMethod($event[0] || '')" />

        <!-- Canal (F.06 WP1F.3) : suit le mode, et le mode le suit. -->
        <daf-select
          [options]="channelOptions()"
          [selected]="channel() ? [channel()!] : []"
          [config]="{ label: ('RECOUVREMENT.RECEIPTS.MODAL.CHANNEL_LABEL' | translate), required: true }"
          (selectedChange)="onChannel($event[0] || '')" />

        @switch (channel()) {
          @case ('SWIFT_INTL') {
            <daf-form-field
              [options]="{ label: ('RECOUVREMENT.RECEIPTS.MODAL.MT103_LABEL' | translate),
                           placeholder: ('RECOUVREMENT.RECEIPTS.MODAL.MT103_PLACEHOLDER' | translate),
                           maxLength: limits.mt103Reference }"
              [value]="mt103()"
              (valueChange)="mt103.set($any($event) ?? '')" />
          }
          @case ('DOMESTIC_WIRE') {
            <daf-form-field
              [options]="{ label: ('RECOUVREMENT.RECEIPTS.MODAL.WIRE_LABEL' | translate),
                           placeholder: ('RECOUVREMENT.RECEIPTS.MODAL.WIRE_PLACEHOLDER' | translate),
                           type: 'textarea', rows: 2, maxLength: limits.wireDetails }"
              [value]="wireDetails()"
              (valueChange)="wireDetails.set($any($event) ?? '')" />
          }
          @case ('CHEQUE') {
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <daf-form-field
                [options]="{ label: ('RECOUVREMENT.RECEIPTS.MODAL.CHEQUE_NUMBER' | translate), maxLength: limits.chequeNumber }"
                [value]="chequeNumber()"
                (valueChange)="chequeNumber.set($any($event) ?? '')" />
              <daf-form-field
                [options]="{ label: ('RECOUVREMENT.RECEIPTS.MODAL.CHEQUE_BANK' | translate), maxLength: limits.chequeBank }"
                [value]="chequeBank()"
                (valueChange)="chequeBank.set($any($event) ?? '')" />
            </div>
            <daf-multi-date-picker
              [config]="{ label: ('RECOUVREMENT.RECEIPTS.MODAL.CHEQUE_DATE' | translate) }"
              [value]="chequeDateValue()"
              (valueChange)="setChequeDate($any($event))" />
          }
        }

        <daf-form-field
          [options]="{
            label: ('INVOICING.PAYMENT_MODAL.REF_LABEL' | translate),
            placeholder: ('INVOICING.PAYMENT_MODAL.REF_PLACEHOLDER' | translate),
            maxLength: 100
          }"
          [value]="reference()"
          (valueChange)="reference.set($any($event) ?? '')" />

        <daf-form-field
          [options]="{
            label: ('RECOUVREMENT.RECEIPTS.MODAL.SOURCE_REF_LABEL' | translate),
            placeholder: ('RECOUVREMENT.RECEIPTS.MODAL.SOURCE_REF_PLACEHOLDER' | translate),
            hint: ('RECOUVREMENT.RECEIPTS.MODAL.SOURCE_REF_HINT' | translate),
            maxLength: limits.sourceDocumentRef
          }"
          [value]="sourceRef()"
          (valueChange)="sourceRef.set($any($event) ?? '')" />

        @if (serverError()) {
          <div class="rounded-lg bg-danger/10 px-3 py-2 text-body-sm text-danger">
            {{ serverError() }}
          </div>
        }

        <div class="flex justify-end gap-2.5 pt-1">
          <daf-button
            [label]="'INVOICING.PAYMENT_MODAL.CANCEL' | translate"
            variant="secondary"
            [options]="{ disabled: saving() }"
            (onClick)="modalRef?.close()" />
          <daf-button
            [label]="'INVOICING.PAYMENT_MODAL.SAVE' | translate"
            variant="primary"
            [options]="{ iconStart: 'payments', loading: saving(), disabled: saving() }"
            (onClick)="submit()" />
        </div>

      </div>
      }
    </ng-template>
  `,
})
export class PaymentModalComponent {
  @ViewChild('tpl', { static: true }) private tpl!: TemplateRef<unknown>;

  private readonly svc       = inject(InvoiceService);
  private readonly receipts  = inject(ReceiptService);
  private readonly modal     = inject(ModalService);
  private readonly translate = inject(TranslateService);
  private readonly listSvc   = inject(FactListService);
  private readonly userStore = inject(UserStore);

  protected modalRef?: ModalRef;
  private onSaved?: () => void;
  protected readonly limits = RECEIPT_LIMITS;

  readonly invoice     = signal<InvoiceListItem | InvoiceDetail | null>(null);
  /** Paiement modifié (2026-12-11) — null en saisie. */
  readonly editingPaymentId = signal<number | null>(null);
  readonly dateIso     = signal('');
  readonly montant     = signal<number | null>(null);
  readonly mode        = signal('');
  readonly reference   = signal('');
  readonly saving      = signal(false);
  readonly serverError = signal<string | null>(null);
  readonly touched     = signal(false);
  readonly methods     = signal<ListValueDto[]>([]);

  // ── Canal et détails (F.06 WP1F.3) ─────────────────────────────────────────
  readonly channel      = signal<ReceiptChannel | null>(null);
  readonly mt103        = signal('');
  readonly wireDetails  = signal('');
  readonly chequeNumber = signal('');
  readonly chequeBank   = signal('');
  readonly chequeDateIso = signal('');
  readonly sourceRef    = signal('');
  /** Le canal a été choisi à la main : le mode par défaut de l'admin ne l'écrase plus. */
  private channelTouched = false;
  /** Seuil de validation de l'entité (EUR équivalent) ; null = inconnu ou non lisible (403). */
  readonly threshold    = signal<number | null>(null);

  // ── Après enregistrement ──────────────────────────────────────────────────
  readonly step         = signal<'form' | 'done'>('form');
  readonly savedPayment = signal<SavedPaymentRef | null>(null);
  readonly files        = signal<UploadedFile[]>([]);
  readonly uploading    = signal(false);
  readonly uploadedName = signal<string | null>(null);
  /** Encaissements de la facture à l'ouverture : la ligne créée est celle qui n'y était pas. */
  private beforeIds = new Set<number>();

  /** The admin `PAYMENT_METHOD` values, label in the UI language — see the class comment. */
  readonly modeOptions = computed<SelectOption[]>(() => {
    const lang = this.translate.currentLang();
    return this.methods().map(m => ({
      value: m.code,
      label: localizedLabel(m.labelFr, m.labelEn, lang) ?? m.code,
    }));
  });

  readonly channelOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return RECEIPT_CHANNELS.map(c => ({ value: c, label: this.translate.instant(`RECOUVREMENT.RECEIPTS.CHANNEL.${c}`) }));
  });

  readonly thresholdText = computed(() => {
    const v = this.threshold();
    if (v == null) return '';
    const locale = (this.translate.currentLang() ?? 'fr').startsWith('en') ? 'en-GB' : 'fr-FR';
    return new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(v);
  });

  /** Dépôt de la pièce : FACT_MANAGE_PAYMENT ou FACT_VALIDATE_MANUAL_RECEIPT (contrôleur). */
  readonly canUpload = computed(() => {
    this.userStore.permissions();
    return !!this.savedPayment()
      && (this.userStore.hasPermission('FACT_MANAGE_PAYMENT') || this.userStore.hasPermission('FACT_VALIDATE_MANUAL_RECEIPT'));
  });

  readonly fileConfig = computed(() => ({
    maxSizeMb: RECEIPT_LIMITS.fileMb,
    accept: '.pdf,.png,.jpg,.jpeg,.tif,.tiff,.doc,.docx,.xls,.xlsx',
    locale: (this.translate.currentLang() ?? 'fr').startsWith('en') ? 'en-GB' : 'fr-FR',
  }));

  readonly validFile = computed(() => this.files().find(f => !f.error)?.file ?? null);

  /** `daf-multi-date-picker` works in `Date`; the API wants yyyy-MM-dd — same pattern as app-reglement-modal. */
  readonly dateValue = computed<Date | null>(() => toDate(this.dateIso()));
  readonly chequeDateValue = computed<Date | null>(() => toDate(this.chequeDateIso()));

  setDate(v: Date | Date[] | null): void {
    this.dateIso.set(toIso(v));
  }

  setChequeDate(v: Date | Date[] | null): void {
    this.chequeDateIso.set(toIso(v));
  }

  /** Nouveau mode : le canal suit s'il ne correspond plus (SWIFT reste SWIFT sur VIREMENT). */
  onMethod(code: string): void {
    this.mode.set(code);
    if (code) this.channel.set(channelAfterMethodChange(this.channel(), code));
  }

  /** Nouveau canal : le mode suit, vers un code de la liste de l'entité. */
  onChannel(value: string): void {
    const c = asChannel(value);
    if (!c) return;
    this.channelTouched = true;
    this.channel.set(c);
    this.mode.set(methodAfterChannelChange(c, this.mode(), this.methods().map(m => m.code)));
  }

  /** Modification d'un paiement existant : mêmes champs, préremplis ; la facture est
   *  recalculée côté serveur. */
  openEdit(invoice: InvoiceListItem | InvoiceDetail,
           payment: { id: number; paymentDate: string | null; amountLocal: number | null;
                      paymentMethod: string | null; bankReference: string | null } & ReceiptFields,
           onSaved: () => void): void {
    this.open(invoice, onSaved, payment.id);
    this.dateIso.set(payment.paymentDate ?? '');
    this.montant.set(payment.amountLocal);
    this.mode.set(payment.paymentMethod ?? '');
    this.reference.set(payment.bankReference ?? '');
    this.channel.set(asChannel(payment.channel ?? null) ?? channelAfterMethodChange(null, payment.paymentMethod));
    this.channelTouched = true;
    this.mt103.set(payment.mt103Reference ?? '');
    this.wireDetails.set(payment.wireDetails ?? '');
    this.chequeNumber.set(payment.chequeNumber ?? '');
    this.chequeBank.set(payment.chequeBank ?? '');
    this.chequeDateIso.set((payment.chequeDate ?? '').slice(0, 10));
    this.sourceRef.set(payment.sourceDocumentRef ?? '');
  }

  open(invoice: InvoiceListItem | InvoiceDetail, onSaved: () => void, editingPaymentId: number | null = null): void {
    this.editingPaymentId.set(editingPaymentId);
    this.invoice.set(invoice);
    this.onSaved = onSaved;
    this.setDate(new Date());
    this.montant.set(null);
    this.mode.set('');
    this.reference.set('');
    this.touched.set(false);
    this.saving.set(false);
    this.serverError.set(null);
    this.resetReceipt();

    this.methods.set([]);
    this.listSvc.getListValues('PAYMENT_METHOD', invoice.paysId).subscribe(values => {
      this.methods.set(values);
      // Le mode par défaut de l'admin, tant que l'utilisateur n'en a pas choisi un.
      const def = values.find(v => v.isDefault);
      if (def && !this.mode()) {
        this.mode.set(def.code);
        if (!this.channelTouched) this.channel.set(channelAfterMethodChange(this.channel(), def.code));
      }
    });

    if (!editingPaymentId) {
      this.receipts.threshold(invoice.paysId).subscribe(v => this.threshold.set(v));
      this.svc.getPayments(invoice.id).subscribe(list => {
        if (this.invoice()?.id === invoice.id) this.beforeIds = new Set(list.map(p => p.id));
      });
    }

    this.modalRef = this.modal.open({
      title: this.translate.instant(editingPaymentId ? 'INVOICING.PAYMENT_MODAL.TITLE_EDIT' : 'INVOICING.PAYMENT_MODAL.TITLE'),
      icon:  'payments',
      body:  this.tpl,
      size:  'md',
      closeOnBackdrop: false,
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
    });
  }

  private resetReceipt(): void {
    this.channel.set(null);
    this.channelTouched = false;
    this.mt103.set('');
    this.wireDetails.set('');
    this.chequeNumber.set('');
    this.chequeBank.set('');
    this.chequeDateIso.set('');
    this.sourceRef.set('');
    this.threshold.set(null);
    this.step.set('form');
    this.savedPayment.set(null);
    this.files.set([]);
    this.uploading.set(false);
    this.uploadedName.set(null);
    this.beforeIds = new Set<number>();
  }

  private get canSave(): boolean {
    return !!this.dateIso() && (this.montant() ?? 0) > 0 && !!this.mode();
  }

  submit(): void {
    this.touched.set(true);
    const invoice = this.invoice();
    if (!invoice || !this.canSave) return;
    this.saving.set(true);
    this.serverError.set(null);

    const channel = this.channel() ?? channelAfterMethodChange(null, this.mode());
    const dto = {
      paymentDate:   this.dateIso(),
      amountLocal:   this.montant()!,
      paymentMethod: this.mode(),
      bankReference: this.reference().trim() || null,
      ...channelDetails(channel, {
        mt103Reference: this.mt103(), wireDetails: this.wireDetails(),
        chequeNumber: this.chequeNumber(), chequeBank: this.chequeBank(),
        chequeDate: this.chequeDateIso(), sourceDocumentRef: this.sourceRef(),
      }),
    };
    const editingId = this.editingPaymentId();
    const call$: Observable<RecordPaymentResponse | null | void> = editingId
      ? this.svc.updatePayment(editingId, dto)
      : this.svc.recordPayment(invoice.id, dto);
    call$.subscribe({
      next: resp => {
        this.onSaved?.();
        // Création : la réponse porte l'id et le statut de l'encaissement (backend round 2).
        const direct = editingId ? null : savedPaymentFromRecordResponse(resp || null);
        if (direct) {
          this.saving.set(false);
          this.savedPayment.set(direct);
          this.step.set('done');
          return;
        }
        // Repli (modification, ou backend sans ces champs) : relire la liste pour le statut et l'id.
        this.svc.getPayments(invoice.id).subscribe(list => {
          this.saving.set(false);
          const found = editingId
            ? list.find(p => p.id === editingId) ?? null
            : findCreatedPayment(list, this.beforeIds, dto.amountLocal, dto.paymentDate);
          if (!found) { this.modalRef?.close(); return; }
          this.savedPayment.set({ id: found.id, validationStatus: found.validationStatus ?? null });
          this.step.set('done');
        });
      },
      error: err => {
        this.saving.set(false);
        this.serverError.set(err?.error?.message ?? err?.error?.detail
          ?? this.translate.instant('INVOICING.PAYMENT_MODAL.ERROR'));
      },
    });
  }

  /** Pièce justificative de l'encaissement enregistré (remplace une référence libre). */
  upload(): void {
    const payment = this.savedPayment();
    const file = this.validFile();
    if (!payment || !file || this.uploading()) return;
    this.uploading.set(true);
    this.serverError.set(null);
    this.receipts.uploadDocument(payment.id, file).subscribe({
      next: () => {
        this.uploading.set(false);
        this.uploadedName.set(file.name);
        this.files.set([]);
        this.onSaved?.();
      },
      error: err => {
        this.uploading.set(false);
        this.serverError.set(err?.error?.message ?? this.translate.instant('RECOUVREMENT.RECEIPTS.MODAL.UPLOAD_ERROR'));
      },
    });
  }
}

function toDate(iso: string): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function toIso(v: Date | Date[] | null): string {
  const d = Array.isArray(v) ? v[0] : v;
  return d
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    : '';
}
