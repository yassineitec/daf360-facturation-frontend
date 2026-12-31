import { Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { ButtonComponent, FileUploadComponent } from '@khalilrebhiitec/daf360';
import type { FileUploadConfig, ModalButton, UploadedFile } from '@khalilrebhiitec/daf360';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { ExportService } from '../../../core/export.service';
import { BudgetReferenceService } from '../budget-reference.service';
import { plErrorMessage } from '../pl-error';
import { BudgetImportDto } from '../pl-reporting.model';
import { TypedCells, applyImport } from './budget-import';

/**
 * Import du budget depuis Excel : télécharger le modèle, puis déposer le fichier rempli. Le fichier
 * est lu dès son dépôt ; rien n'est enregistré, `(applied)` remplit la grille de l'écran.
 */
@Component({
  selector: 'app-budget-import-modal',
  imports: [TranslatePipe, ButtonComponent, FileUploadComponent, DafModalComponent],
  template: `
    <app-daf-modal [title]="'REPORTING.BUDGET.IMPORT.TITLE' | translate: { year: year() }"
                   [subtitle]="paysLabel()" icon="upload_file" width="min(720px, 92vw)" height=""
                   [visible]="true" [buttons]="buttons()" (closed)="closed.emit()">
      <div class="flex flex-col gap-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0 flex-1">
            <p class="text-body-md font-bold text-on-surface">{{ 'REPORTING.BUDGET.IMPORT.STEP_TEMPLATE' | translate }}</p>
            <p class="text-body-sm text-on-surface-variant">{{ 'REPORTING.BUDGET.IMPORT.TEMPLATE_TEXT' | translate }}</p>
          </div>
          <daf-button
            [options]="{ variant: 'secondary', iconStart: 'download', loading: downloading(),
                         label: 'REPORTING.BUDGET.IMPORT.DOWNLOAD' | translate }"
            (onClick)="downloadTemplate()" />
        </div>

        <div class="flex flex-col gap-2">
          <p class="text-body-md font-bold text-on-surface">{{ 'REPORTING.BUDGET.IMPORT.STEP_FILE' | translate }}</p>
          <daf-file-upload [config]="uploadConfig()" [files]="files()" (filesChange)="onFiles($event)" />
        </div>

        @if (reading()) {
          <p class="text-body-sm text-on-surface-variant" role="status">{{ 'REPORTING.BUDGET.IMPORT.READING' | translate }}</p>
        }

        @if (result(); as r) {
          @if (r.errors.length) {
            <div class="flex flex-col gap-2 rounded-xl bg-danger/10 px-4 py-3 text-body-sm text-danger" role="alert">
              <strong>{{ 'REPORTING.BUDGET.IMPORT.ERRORS' | translate: { count: r.errors.length } }}</strong>
              <ul class="flex max-h-60 flex-col gap-1 overflow-y-auto">
                @for (e of r.errors; track $index) {
                  <li>@if (e.cell) { <strong>{{ e.cell }}</strong> – }{{ e.message }}</li>
                }
              </ul>
            </div>
          } @else if (summary(); as s) {
            <div class="flex flex-col gap-1 rounded-xl bg-surface-container px-4 py-3 text-body-sm text-on-surface" role="status">
              @if (hasChanges()) {
                <strong>{{ 'REPORTING.BUDGET.IMPORT.SUMMARY' | translate: { currency: r.currency } }}</strong>
                <span>{{ 'REPORTING.BUDGET.IMPORT.COUNTS' | translate: s }}</span>
              } @else {
                <strong>{{ 'REPORTING.BUDGET.IMPORT.NO_CHANGE' | translate }}</strong>
              }
              @if (r.ignored) {
                <span class="text-on-surface-variant">{{ 'REPORTING.BUDGET.IMPORT.IGNORED' | translate: { count: r.ignored } }}</span>
              }
              @if (!r.countryChecked) {
                <span class="text-warning">{{ 'REPORTING.BUDGET.IMPORT.COUNTRY_UNKNOWN' | translate: { country: paysLabel() } }}</span>
              }
            </div>
          }
        }
      </div>
    </app-daf-modal>
  `,
})
export class BudgetImportModalComponent {
  readonly paysId    = input.required<number>();
  readonly paysLabel = input.required<string>();
  readonly isoCode   = input.required<string>();
  readonly year      = input.required<number>();
  /** Devise proposée dans le modèle ; l'utilisateur peut la changer dans le fichier. */
  readonly currency  = input.required<string>();
  /** La grille à l'écran et ce qui est enregistré, pour annoncer ce que le fichier change. */
  readonly current   = input.required<TypedCells>();
  readonly saved     = input.required<TypedCells>();

  readonly closed  = output<void>();
  readonly applied = output<BudgetImportDto>();

  private readonly budgetSvc = inject(BudgetReferenceService);
  private readonly exportSvc = inject(ExportService);
  private readonly translate = inject(TranslateService);

  readonly files       = signal<UploadedFile[]>([]);
  readonly downloading = signal(false);
  readonly reading     = signal(false);
  readonly result      = signal<BudgetImportDto | null>(null);
  private readonly readError = signal<string | null>(null);
  private request?: Subscription;

  readonly summary = computed(() => {
    const r = this.result();
    return r && !r.errors.length ? applyImport(this.current(), this.saved(), r).summary : null;
  });
  readonly hasChanges = computed(() => {
    const s = this.summary();
    return !!s && s.added + s.changed + s.emptied > 0;
  });

  readonly uploadConfig = computed<FileUploadConfig>(() => ({
    accept: '.xlsx', maxSizeMb: 10, error: this.readError() ?? undefined,
  }));

  readonly buttons = computed<ModalButton[]>(() => {
    this.translate.currentLang();
    return [
      { label: this.translate.instant('REPORTING.DETAIL.CANCEL'), variant: 'secondary', action: r => r.close() },
      {
        label: this.translate.instant('REPORTING.BUDGET.IMPORT.APPLY'), variant: 'primary', disabled: !this.hasChanges(),
        action: r => {
          const file = this.result();
          if (!file || !this.hasChanges()) return;
          this.applied.emit(file);
          r.close();
        },
      },
    ];
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
  }

  downloadTemplate(): void {
    const name = this.translate.instant('REPORTING.BUDGET.IMPORT.FILE_NAME', { country: this.isoCode(), year: this.year() });
    this.exportSvc.download(this.budgetSvc.downloadTemplate(this.paysId(), this.year(), this.currency(), this.lang()),
      name + '.xlsx', this.downloading);
  }

  onFiles(files: UploadedFile[]): void {
    this.files.set(files);
    // Un fichier retiré ou remplacé pendant la lecture : la réponse en cours ne compte plus.
    this.request?.unsubscribe();
    this.result.set(null);
    this.readError.set(null);
    const file = files[0];
    this.reading.set(!!file && !file.error);
    if (!file || file.error) return;
    this.request = this.budgetSvc.readImport(file.file, this.paysId(), this.year(), this.lang()).subscribe({
      next: r => { this.reading.set(false); this.result.set(r); },
      error: (err: unknown) => {
        this.reading.set(false);
        this.readError.set(plErrorMessage(err, this.translate, 'REPORTING.BUDGET.IMPORT.READ_ERROR'));
      },
    });
  }

  private lang(): string {
    return this.translate.currentLang() || 'fr';
  }
}
