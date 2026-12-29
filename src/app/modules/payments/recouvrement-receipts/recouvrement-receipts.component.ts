import { Component, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, ModalService,
  PageComponent, PageHeaderComponent, SearchToolbarComponent,
} from '@khalilrebhiitec/daf360';
import type { TableColumn, TableConfig, TableRow } from '@khalilrebhiitec/daf360';

import { ReceiptService } from './receipt.service';
import { PendingReceiptDto, RECEIPT_LIMITS } from './receipt.model';
import {
  canValidateReceipt, channelDetailParts, channelLabelKey, isOwnReceipt, receiptRejectNoteError,
} from './receipt.logic';
import { inboxPaysParam, keepInScope } from '../recouvrement-approvals/recouvrement-approvals.logic';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { UserStore } from '../../../core/user.store';
import { ToastService } from '../../../core/toast.service';
import { formatDate } from '../payments-display';
import { searchTableRows, tableTools } from '../../../shared/table-tools';
import { saveBlob } from '../../../shared/blob-download';

/** Ouvrir la fiche de recouvrement d'une facture (route `:id`, payments.routes.ts). */
const DETAIL_PERMISSIONS = [
  'FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE',
  'FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD', 'FACT_APPROVE_WRITE_OFF',
];

interface Decision { action: 'validate' | 'reject'; receipt: PendingReceiptDto; }

/** Champs facultatifs que le serveur pourra ajouter plus tard (nom du client, de l'auteur). */
type PendingRow = PendingReceiptDto & { clientNom?: string | null; recordedByName?: string | null };

/**
 * File de validation des encaissements manuels — `/finance/recouvrement/receipts` (F.06 WP1F.3).
 *
 * `GET /recouvrement/receipts/pending` : les encaissements saisis à la main au-dessus du seuil de
 * l'entité, en attente du Finance Manager (FACT_VALIDATE_MANUAL_RECEIPT). Validation (note
 * facultative) ou refus (note obligatoire), chacun confirmé dans une modale. « Valider » est grisé
 * sur ses propres saisies (quatre yeux, RG-RECEIPT-SELF-VALIDATION — le serveur refuse aussi).
 * Périmètre pays : le drapeau de la barre, comme la boîte d'approbation (un seul id transmis,
 * plusieurs drapeaux filtrés ici).
 */
@Component({
  selector: 'app-recouvrement-receipts',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, FormFieldComponent,
    DataTableComponent, DafCellDirective, SearchToolbarComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-receipts.component.html',
})
export class RecouvrementReceiptsComponent implements OnInit {
  private readonly svc       = inject(ReceiptService);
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
  readonly receipts  = signal<PendingRow[]>([]);
  readonly search    = signal('');

  private readonly me = computed(() => this.userStore.user()?.userId ?? null);

  readonly canOpenDetail = computed(() => {
    this.userStore.permissions();
    return DETAIL_PERMISSIONS.some(p => this.userStore.hasPermission(p));
  });

  /** Changement de drapeau : recharger la file. */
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
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const scope = this.headerPaysList() ?? null;
    this.svc.pending(inboxPaysParam(scope)).subscribe({
      next: list => {
        this.receipts.set(keepInScope(list ?? [], scope));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
      error: err => {
        this.error.set(err?.error?.message ?? this.translate.instant('RECOUVREMENT.RECEIPTS.INBOX.LOAD_ERROR'));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  // ── Tableau ───────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as PendingRow;
    return [
      { key: 'invoice',  label: t('RECOUVREMENT.RECEIPTS.INBOX.COL_INVOICE'),  type: 'custom', sortable: true,
        sortAccessor: row => row['invoice'] as string },
      { key: 'amount',   label: t('RECOUVREMENT.RECEIPTS.INBOX.COL_AMOUNT'),   type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).amountLocal },
      { key: 'date',     label: t('RECOUVREMENT.RECEIPTS.INBOX.COL_DATE'),     type: 'text', sortable: true,
        sortAccessor: row => src(row).paymentDate },
      { key: 'channel',  label: t('RECOUVREMENT.RECEIPTS.INBOX.COL_CHANNEL'),  type: 'custom', sortable: true,
        sortAccessor: row => row['channel'] as string },
      { key: 'recorded', label: t('RECOUVREMENT.RECEIPTS.INBOX.COL_RECORDED'), type: 'custom', sortable: true,
        sortAccessor: row => src(row).recordedAt },
      { key: 'document', label: t('RECOUVREMENT.RECEIPTS.INBOX.COL_DOCUMENT'), type: 'custom' },
      { key: '_decide',  label: '', type: 'custom', align: 'right' },
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();
    const me = this.me();
    return this.receipts().map(r => {
      const channelKey = channelLabelKey(r.channel);
      const own = isOwnReceipt(r, me);
      return {
        id: r.paymentId,
        _source: r,
        invoice: r.invoiceNumber ?? `#${r.invoiceId}`,
        client: r.clientNom ?? '',
        amount: formatAmount(r.amountLocal, r.currency, lang),
        date: formatDate(r.paymentDate, lang),
        channel: channelKey ? this.translate.instant(channelKey) : (r.paymentMethod ?? '—'),
        channelDetail: channelDetailParts(r).join(' · '),
        bankRef: r.bankReference?.trim() || '',
        notes: r.notes?.trim() || '',
        recordedBy: own
          ? this.translate.instant('RECOUVREMENT.RECEIPTS.INBOX.YOU')
          : (r.recordedByName ?? (r.recordedBy != null ? `#${r.recordedBy}` : '—')),
        recordedAt: formatDate(r.recordedAt, lang),
        hasDocument: r.hasSourceDocument,
        sourceRef: r.sourceDocumentRef?.trim() || '',
        canValidate: canValidateReceipt(r, me),
        own,
      };
    });
  });

  readonly filteredRows = computed(() => searchTableRows(this.rows(), this.columns()
    .filter(c => !c.key.startsWith('_') && c.key !== 'document')
    .map((c): TableColumn => ({
      ...c,
      sortAccessor: c.key === 'invoice'  ? (row: TableRow) => `${row['invoice']} ${row['client']}`
                  : c.key === 'recorded' ? (row: TableRow) => row['recordedBy'] as string
                  : c.key === 'channel'  ? (row: TableRow) => `${row['channel']} ${row['channelDetail']} ${row['bankRef']}`
                  : undefined,
    })), this.search()));

  readonly tableConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: false,
      emptyMessage: this.translate.instant('RECOUVREMENT.RECEIPTS.INBOX.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  openInvoice(invoiceId: number): void {
    this.router.navigate(['..', invoiceId], { relativeTo: this.route });
  }

  download(paymentId: number): void {
    this.svc.downloadDocument(paymentId).subscribe({
      next: ({ blob, filename }) => saveBlob(blob, filename),
      error: () => this.toast.error(this.translate.instant('RECOUVREMENT.RECEIPTS.DOCUMENT_ERROR')),
    });
  }

  // ── Décisions ─────────────────────────────────────────────────────────────

  private readonly decisionTpl = viewChild.required<TemplateRef<unknown>>('decisionTpl');
  readonly decision      = signal<Decision | null>(null);
  readonly decisionNote  = signal('');
  readonly decisionError = signal<string | null>(null);
  readonly decisionBusy  = signal(false);
  readonly noteMax = RECEIPT_LIMITS.note;

  validate(r: PendingReceiptDto): void {
    if (!canValidateReceipt(r, this.me())) return;
    this.openDecision({ action: 'validate', receipt: r });
  }

  reject(r: PendingReceiptDto): void {
    this.openDecision({ action: 'reject', receipt: r });
  }

  private openDecision(d: Decision): void {
    this.decision.set(d);
    this.decisionNote.set('');
    this.decisionError.set(null);
    this.decisionBusy.set(false);
    const t = (k: string) => this.translate.instant(k);
    const reject = d.action === 'reject';
    this.modals.open({
      title: t(reject ? 'RECOUVREMENT.RECEIPTS.INBOX.CONFIRM.REJECT_TITLE' : 'RECOUVREMENT.RECEIPTS.INBOX.CONFIRM.VALIDATE_TITLE'),
      subtitle: `${d.receipt.invoiceNumber ?? `#${d.receipt.invoiceId}`} · ${formatAmount(d.receipt.amountLocal, d.receipt.currency, this.translate.currentLang())}`,
      icon: reject ? 'block' : 'task_alt',
      size: 'md',
      body: this.decisionTpl(),
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t(reject ? 'RECOUVREMENT.RECEIPTS.INBOX.REJECT' : 'RECOUVREMENT.RECEIPTS.INBOX.VALIDATE'),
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
      const err = receiptRejectNoteError(note, this.noteMax);
      if (err) { this.decisionError.set(this.translate.instant(err, { max: this.noteMax })); return; }
    } else if (note.length > this.noteMax) {
      this.decisionError.set(this.translate.instant('RECOUVREMENT.RECEIPTS.ERRORS.NOTE_MAX', { max: this.noteMax }));
      return;
    }
    const call = d.action === 'validate'
      ? this.svc.validate(d.receipt.paymentId, note || null)
      : this.svc.reject(d.receipt.paymentId, note);
    this.decisionBusy.set(true);
    call.subscribe({
      next: () => {
        this.decisionBusy.set(false);
        close();
        this.toast.success(this.translate.instant(d.action === 'validate'
          ? 'RECOUVREMENT.RECEIPTS.INBOX.SUCCESS.VALIDATED' : 'RECOUVREMENT.RECEIPTS.INBOX.SUCCESS.REJECTED'));
        this.load();
      },
      error: (e: { error?: { message?: string } }) => {
        this.decisionBusy.set(false);
        this.decisionError.set(e?.error?.message ?? this.translate.instant('RECOUVREMENT.RECEIPTS.INBOX.ACTION_ERROR'));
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
