import {
  Component, DestroyRef, TemplateRef, ViewChild, computed, inject, input, signal,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { ButtonComponent, ModalRef, ModalService } from '@khalilrebhiitec/daf360';

import { InvoiceService } from '../invoice.service';
import type { UpdateDraftRequest } from '../invoice.model';

/**
 * « Prévisualiser la facture » — le PDF de la facture (même rendu que « Exporter en PDF »,
 * voir FactPdfService.generateAvDraftPreviewPdf) dans une fenêtre redimensionnable et
 * agrandissable, avec Télécharger. Même gabarit que la fenêtre « CV du candidat » de /rh.
 *
 * Le PDF est récupéré en blob via HttpClient (l'intercepteur ajoute le jeton) et re-typé
 * application/pdf pour que le navigateur l'affiche au lieu de proposer un téléchargement.
 * Il est généré à chaque ouverture : l'aperçu reflète toujours les lignes actuelles.
 *
 * Monté une fois dans la page, ouvert avec `open()`. L'assistant de modification d'un
 * brouillon l'ouvre avec `open(draft)` : le PDF reflète alors ses valeurs non enregistrées
 * (POST /pdf-preview, rien n'est enregistré côté serveur).
 */
@Component({
  selector: 'app-invoice-pdf-preview-modal',
  standalone: true,
  imports: [TranslatePipe, ButtonComponent],
  template: `
    <ng-template #tpl>
      <div class="ipm">
        <div class="ipm-bar">
          <div class="ipm-file">
            <span class="material-symbols-outlined ipm-file-icon">picture_as_pdf</span>
            <div class="ipm-file-text">
              <span class="ipm-name">{{ fileName() }}</span>
              <span class="ipm-date">{{ (invoiceNumber() ? 'INVOICING.DETAIL.PREVIEW.OFFICIAL' : 'INVOICING.DETAIL.PREVIEW.DRAFT') | translate }}</span>
            </div>
          </div>
          <div class="ipm-actions">
            <daf-button
              [options]="{ variant: 'secondary', size: 'sm', iconStart: 'download',
                           label: ('INVOICING.DETAIL.PREVIEW.DOWNLOAD' | translate),
                           disabled: !objectUrl() }"
              (onClick)="downloadPdf()" />
          </div>
        </div>

        <div class="ipm-view">
          @if (loading()) {
            <p class="ipm-empty">{{ 'INVOICING.DETAIL.PREVIEW.LOADING' | translate }}</p>
          } @else if (error()) {
            <p class="ipm-empty ipm-empty--error">{{ error() }}</p>
          } @else if (safeUrl(); as src) {
            <iframe class="ipm-frame" [src]="src" [title]="fileName()"></iframe>
          }
        </div>
      </div>
    </ng-template>
  `,
  styles: [`
    .ipm        { display:flex; flex-direction:column; gap:12px; height:100%; min-height:60vh; }
    .ipm-bar    { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
    .ipm-file   { display:flex; align-items:center; gap:10px; min-width:0; }
    .ipm-file-icon { font-size:22px; color:var(--color-on-tertiary-container); background:var(--color-tertiary-container);
                     border-radius:10px; padding:8px; font-variation-settings:'FILL' 1; }
    .ipm-file-text { display:flex; flex-direction:column; min-width:0; }
    .ipm-name   { font-size:13px; font-weight:600; color:var(--color-on-surface); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .ipm-date   { font-size:11px; color:var(--color-outline); }
    .ipm-actions { display:flex; gap:8px; flex-wrap:wrap; }
    .ipm-view   { flex:1 1 auto; display:flex; min-height:0; border:1px solid var(--color-outline-variant);
                  border-radius:12px; overflow:hidden; background:var(--color-surface-container-low); }
    .ipm-frame  { flex:1 1 auto; width:100%; min-height:60vh; border:0; background:var(--color-surface); }
    .ipm-empty  { margin:auto; padding:24px; text-align:center; font-size:13px; color:var(--color-on-surface-variant); }
    .ipm-empty--error { color:var(--color-danger); }
  `],
})
export class InvoicePdfPreviewModalComponent {
  @ViewChild('tpl', { static: true }) private tpl!: TemplateRef<unknown>;

  private readonly modal     = inject(ModalService);
  private readonly translate = inject(TranslateService);
  private readonly svc       = inject(InvoiceService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly invoiceId     = input.required<number>();
  readonly invoiceNumber = input<string | null>(null);

  private modalRef: ModalRef | null = null;
  private sub?: Subscription;
  /** Valeurs de l'assistant à prévisualiser ; null = la facture telle qu'enregistrée. */
  private draft: UpdateDraftRequest | null = null;
  private readonly lang = signal<'fr' | 'en'>('fr');

  protected readonly loading   = signal(false);
  protected readonly error     = signal<string | null>(null);
  protected readonly objectUrl = signal<string | null>(null);

  /** Même nom de fichier que « Exporter en PDF » (suivant la langue de l'export). */
  protected readonly fileName = computed(() => {
    const num = this.invoiceNumber();
    return this.lang() === 'en'
      ? `Invoice ${num ?? 'preview-' + this.invoiceId()}.pdf`
      : `facture-${num ?? 'apercu-' + this.invoiceId()}.pdf`;
  });

  protected readonly safeUrl = computed<SafeResourceUrl | null>(() => {
    const url = this.objectUrl();
    // Pleine largeur, sans le panneau latéral des miniatures (navpanes=0) ; barre du
    // lecteur gardée (zoom, impression).
    return url ? this.sanitizer.bypassSecurityTrustResourceUrl(url + '#navpanes=0&view=FitH') : null;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.modalRef?.close(); this.release(); });
  }

  open(draft: UpdateDraftRequest | null = null): void {
    if (this.modalRef) return;
    this.draft = draft;
    this.lang.set((this.translate.currentLang() ?? 'fr').toLowerCase() === 'en' ? 'en' : 'fr');
    this.modalRef = this.modal.open({
      title: this.translate.instant('INVOICING.DETAIL.PREVIEW.TITLE'),
      icon: 'description',
      body: this.tpl,
      width: 'min(1100px, 90vw)',
      height: '88vh',
      closeOnBackdrop: true,
      minWidth: '360px',
      minHeight: '320px',
      resizable: true,
      maximizable: true,
    });
    // ✕, fond et close() passent tous par _destroy() : le blob est libéré là.
    const destroy = this.modalRef._destroy.bind(this.modalRef);
    this.modalRef._destroy = () => {
      destroy();
      this.modalRef = null;
      this.release();
    };
    this.load();
  }

  protected downloadPdf(): void {
    const url = this.objectUrl();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = this.fileName();
    a.click();
  }

  private load(): void {
    this.release();
    this.error.set(null);
    this.loading.set(true);
    const pdf$ = this.draft
      ? this.svc.previewDraftPdf(this.invoiceId(), this.draft, this.lang())
      : this.svc.exportPdfPreview(this.invoiceId(), this.lang());
    this.sub = pdf$.subscribe({
      next: blob => {
        this.objectUrl.set(URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })));
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.readBlobError(err).then(msg => this.error.set(msg));
      },
    });
  }

  /** En `responseType: 'blob'`, le corps d'une erreur arrive aussi en Blob : relu en texte
   *  pour afficher le vrai message du backend (`ProblemDetail.detail` / `message`). */
  private async readBlobError(err: unknown): Promise<string> {
    const fallback = this.translate.instant('INVOICING.DETAIL.PREVIEW.ERROR');
    const body = (err as { error?: unknown } | null)?.error;
    if (!(body instanceof Blob)) return fallback;
    try {
      const json = JSON.parse(await body.text()) as { detail?: string; message?: string };
      return json.detail || json.message || fallback;
    } catch {
      return fallback;
    }
  }

  private release(): void {
    this.sub?.unsubscribe();
    const url = this.objectUrl();
    if (url) URL.revokeObjectURL(url);
    this.objectUrl.set(null);
  }
}
