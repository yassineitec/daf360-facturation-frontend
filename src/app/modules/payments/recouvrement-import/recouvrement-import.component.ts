import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import {
  ButtonComponent, ChipGroupComponent, DafCellDirective, DataTableComponent, FileUploadComponent, FormFieldComponent,
  ModalService, PageComponent, PageHeaderComponent, PaginationComponent, SectionCardComponent, SelectComponent,
} from '@khalilrebhiitec/daf360';
import type { ChipOption, FileUploadConfig, SelectOption, TableColumn, TableConfig, TableRow, UploadedFile } from '@khalilrebhiitec/daf360';

import { RecouvrementImportService } from './recouvrement-import.service';
import type { ImportBatchDto, ImportCommitResult, ImportType } from './import.model';
import {
  IMPORT_ACCEPT, IMPORT_MAX_FILE_MB, canCommit, canDryRun, changeParams, chooseFile, commitDone, commitError,
  commitOutcomeKey, cutoverError, dryRunDone, dryRunError, importFileError, importParamsKey, importStatusView,
  initialImportState, issueKindView, issueReasonKey, sortedIssues, startCommit, startDryRun, summaryEntries,
} from './import.logic';
import { pickEntity, scopedEntities } from '../recouvrement-provisions/provision.logic';
import { isoOfDate } from '../recouvrement-plans/payment-plan.logic';
import { pageCount } from '../recouvrement-approvals/recouvrement-approvals.logic';
import { formatDate } from '../payments-display';
import { serverMessage } from '../recouvrement-format';
import { AffaireService } from '../../affaires/affaire.service';
import type { PaysRefDto } from '../../affaires/affaire.model';
import { ClientService } from '../../clients/client.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { injectFlagEntity } from '../../../core/flag-entity';
import { ExportService } from '../../../core/export.service';
import { ToastService } from '../../../core/toast.service';

const ISSUE_PAGE_SIZES = [25, 50, 100];

/**
 * Import de reprise du recouvrement — `/finance/recouvrement/import` (F.06 phase 2, WP2F.7),
 * réservé à FACT_MANAGE_RECOUVREMENT_SETTINGS (l'administration ; lien depuis Admin › Recouvrement).
 *
 * 1. Télécharger le modèle (feuilles « Créances ouvertes » / « Historique », légende).
 * 2. Choisir l'entité, le type, la date de bascule et le fichier (.xlsx ou .csv, 10 Mo).
 * 3. DRY RUN : compteurs, plan, rejets (ligne, motif) et doublons — rien n'est appliqué.
 * 4. « Valider l'import » n'apparaît qu'après un dry run DRY_RUN_OK du MÊME fichier (voir
 *    import.logic.ts) ; confirmation, puis validation ; les refus 409 / 422 du serveur s'affichent.
 * 5. Les lots de l'entité, avec leur statut ; un clic montre les anomalies d'un lot (consultation).
 */
@Component({
  selector: 'app-recouvrement-import',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, SelectComponent, FormFieldComponent,
    SectionCardComponent, FileUploadComponent, ChipGroupComponent, DataTableComponent, DafCellDirective,
    PaginationComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-import.component.html',
})
export class RecouvrementImportComponent implements OnInit {
  private readonly svc        = inject(RecouvrementImportService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly clientSvc  = inject(ClientService);
  private readonly header     = inject(HeaderPaysService);
  private readonly translate  = inject(TranslateService);
  private readonly modals     = inject(ModalService);
  private readonly toast      = inject(ToastService);
  private readonly exportSvc  = inject(ExportService);
  private readonly destroyRef = inject(DestroyRef);

  readonly firstLoad = signal(true);
  readonly error     = signal<string | null>(null);

  // ── Entité ────────────────────────────────────────────────────────────────
  private readonly arx        = signal<PaysRefDto[]>([]);
  private readonly ownPaysId  = signal(0);
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  readonly paysId = signal<number | null>(null);

  readonly entities = computed(() => scopedEntities(this.arx(), this.header.headerPaysIds()));
  readonly entityOptions = computed<SelectOption[]>(() => {
    const en = this.translate.currentLang() === 'en';
    return this.entities().map(p => ({ value: String(p.id), label: `${(en && p.englishLabel) || p.frenchLabel} (${p.isoCode})` }));
  });
  readonly entityName = computed(() => this.entityOptions().find(o => o.value === String(this.paysId()))?.label ?? '');

  // ── Paramètres et fichier ─────────────────────────────────────────────────
  private readonly today = isoOfDate(new Date());
  readonly type     = signal<ImportType>('RECEIVABLES');
  readonly cutover  = signal(this.today);
  readonly files    = signal<UploadedFile[]>([]);
  /** Le fichier choisi — objet `File` gardé tel quel : la validation renvoie exactement celui-ci. */
  private file: File | null = null;

  readonly state = signal(initialImportState(importParamsKey(null, 'RECEIVABLES', this.today)));
  readonly cutoverError = computed(() => cutoverError(this.cutover(), this.today));
  readonly fileError    = computed(() => {
    const f = this.state().file;
    return f ? importFileError(f) : null;
  });
  readonly canDryRun = computed(() => canDryRun(this.state()) && !this.fileError() && !this.cutoverError() && this.paysId() != null);
  readonly canCommit = computed(() => canCommit(this.state()));
  readonly busy      = computed(() => ['dry-running', 'committing'].includes(this.state().phase));

  /** Entité, type ou date de bascule changés : le dry run précédent tombe (machine d'état). */
  private readonly followParams = effect(() => {
    const key = importParamsKey(this.paysId(), this.type(), this.cutover());
    untracked(() => this.state.update(s => changeParams(s, key)));
  });

  readonly typeOptions = computed<ChipOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'RECEIVABLES', label: this.translate.instant('RECOUVREMENT.IMPORT.TYPE.RECEIVABLES') },
      { value: 'HISTORY',     label: this.translate.instant('RECOUVREMENT.IMPORT.TYPE.HISTORY') },
    ];
  });

  readonly fileConfig = computed<FileUploadConfig>(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('RECOUVREMENT.IMPORT.FILE'),
      accept: IMPORT_ACCEPT,
      multiple: false,
      maxSizeMb: IMPORT_MAX_FILE_MB,
      required: true,
      disabled: this.state().phase === 'committing',
      hint: this.translate.instant('RECOUVREMENT.IMPORT.FILE_HINT', { max: IMPORT_MAX_FILE_MB }),
      locale: this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR',
    };
  });

  ngOnInit(): void {
    forkJoin({ arx: this.affaireSvc.getArxEntities(), me: this.clientSvc.getMyPays() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ arx, me }) => {
        this.arx.set(arx ?? []);
        this.ownPaysId.set(me ?? 0);
        const pick = pickEntity(this.entities().map(e => e.id), this.flagEntity() || me);
        this.firstLoad.set(false);
        if (pick == null) {
          this.error.set(this.translate.instant('RECOUVREMENT.IMPORT.NO_ENTITY'));
          return;
        }
        this.paysId.set(pick);
        this.loadBatches();
      });
  }

  onEntityChange(values: string[]): void {
    const id = Number(values[values.length - 1]);
    if (!Number.isInteger(id) || id <= 0 || id === this.paysId() || this.state().phase === 'committing') return;
    this.paysId.set(id);
    this.result.set(null);
    this.loadBatches();
  }

  onType(values: string[]): void {
    if (this.state().phase === 'committing') return;
    this.type.set(values[values.length - 1] === 'HISTORY' ? 'HISTORY' : 'RECEIVABLES');
  }

  onCutover(value: unknown): void {
    if (this.state().phase === 'committing') return;
    this.cutover.set(typeof value === 'string' ? value : '');
  }

  /** Nouveau choix de fichier : un seul gardé, nouveau jeton, le dry run précédent tombe. */
  onFiles(list: UploadedFile[]): void {
    if (this.state().phase === 'committing') return;
    const picked = (list ?? []).filter(f => !f.error).at(-1) ?? null;
    this.files.set(picked ? [picked] : (list ?? []).slice(-1));
    this.file = picked?.file ?? null;
    this.state.update(s => chooseFile(s, picked ? { name: picked.name, size: picked.size } : null));
    this.dryRunMessage.set(null);
    this.commitMessage.set(null);
    if (this.resultMode() === 'dry-run') this.result.set(null);
  }

  // ── Modèle ────────────────────────────────────────────────────────────────

  readonly templateBusy = signal(false);

  downloadTemplate(): void {
    const lang = this.translate.currentLang() === 'en' ? 'en' : 'fr';
    this.exportSvc.download(this.svc.template(lang),
      this.translate.instant('RECOUVREMENT.IMPORT.TEMPLATE_FILE') + '.xlsx', this.templateBusy);
  }

  // ── Dry run ───────────────────────────────────────────────────────────────

  readonly result        = signal<ImportBatchDto | null>(null);
  /** `dry-run` : le contrôle du fichier courant ; `consult` : un lot ouvert depuis la liste. */
  readonly resultMode    = signal<'dry-run' | 'consult'>('dry-run');
  readonly dryRunMessage = signal<string | null>(null);
  readonly commitMessage = signal<{ tone: 'success' | 'info' | 'danger'; text: string } | null>(null);

  runDryRun(): void {
    const s = this.state();
    if (!this.canDryRun() || !this.file || !s.file) return;
    const token = s.file.token;
    const key = s.paramsKey;
    const file = this.file;
    this.state.update(startDryRun);
    this.dryRunMessage.set(null);
    this.commitMessage.set(null);
    this.svc.dryRun({ file, type: this.type(), paysId: this.paysId(), cutoverDate: this.cutover() }).subscribe({
      next: batch => {
        this.state.update(st => dryRunDone(st, batch, token, key));
        if (this.state().file?.token === token && this.state().paramsKey === key) {
          this.result.set(batch);
          this.resultMode.set('dry-run');
          this.issuePage.set(0);
        }
        this.loadBatches();
      },
      error: err => {
        this.state.update(st => dryRunError(st, token));
        this.dryRunMessage.set(serverMessage(err, this.translate.instant('RECOUVREMENT.IMPORT.DRY_RUN_ERROR')));
      },
    });
  }

  // ── Validation ────────────────────────────────────────────────────────────

  confirmCommit(): void {
    const r = this.result();
    if (!this.canCommit() || !r) return;
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    this.modals.open({
      title: t('RECOUVREMENT.IMPORT.CONFIRM_TITLE'),
      subtitle: r.fileName ?? undefined,
      icon: 'publish',
      body: t('RECOUVREMENT.IMPORT.CONFIRM_TEXT', {
        entity: this.entityName() || '—', rows: r.validRows, skipped: r.duplicateExistingCount, batch: r.id,
      }),
      size: 'sm',
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYMENTS.COMMON.CANCEL'), variant: 'secondary', action: m => m.close() },
        { label: t('RECOUVREMENT.IMPORT.COMMIT'), variant: 'primary', icon: 'publish', action: m => { m.close(); this.commit(); } },
      ],
    });
  }

  private commit(): void {
    const s = this.state();
    const file = this.file;
    if (!canCommit(s) || !s.dryRun || !file) return;
    const batchId = s.dryRun.batchId;
    this.state.update(startCommit);
    this.commitMessage.set(null);
    this.svc.commit(batchId, file).subscribe({
      next: res => this.onCommitResult(res),
      error: err => {
        const body = err instanceof HttpErrorResponse ? err.error as Partial<ImportCommitResult> | null : null;
        if (err instanceof HttpErrorResponse && err.status === 409 && body?.outcome) {
          this.onCommitResult(body as ImportCommitResult);
          return;
        }
        this.state.update(st => commitError(st, err instanceof HttpErrorResponse ? err.status : 0));
        this.commitMessage.set({ tone: 'danger', text: serverMessage(err, this.translate.instant('RECOUVREMENT.IMPORT.COMMIT_ERROR')) });
        this.loadBatches();
      },
    });
  }

  private onCommitResult(res: ImportCommitResult): void {
    this.state.update(st => commitDone(st, res?.outcome));
    if (res?.batch) {
      // Un échec renvoie le lot avec ses anomalies (données changées depuis le dry run).
      this.result.set(res.batch.issues?.length ? res.batch : { ...res.batch, issues: this.result()?.issues ?? [] });
      this.resultMode.set('dry-run');
    }
    const ok = res?.outcome === 'COMMITTED' || res?.outcome === 'ALREADY_COMMITTED';
    const text = this.translate.instant(commitOutcomeKey(res?.outcome), {
      applied: res?.batch?.appliedCount ?? 0, skipped: res?.batch?.skippedCount ?? 0,
    });
    const detail = !ok && res?.batch?.errorMessage ? ` ${res.batch.errorMessage}` : '';
    this.commitMessage.set({ tone: ok ? (res.outcome === 'COMMITTED' ? 'success' : 'info') : 'danger', text: text + detail });
    if (res?.outcome === 'COMMITTED') this.toast.success(text);
    this.loadBatches();
  }

  // ── Résultat affiché ──────────────────────────────────────────────────────

  readonly resultStatus = computed(() => importStatusView(this.result()?.status));
  readonly resultIsCurrent = computed(() => {
    const r = this.result();
    const d = this.state().dryRun;
    return !!r && this.resultMode() === 'dry-run' && !!d && d.batchId === r.id;
  });

  readonly counts = computed(() => {
    const r = this.result();
    if (!r) return [];
    return [
      { key: 'TOTAL',        value: r.totalRows },
      { key: 'VALID',        value: r.validRows },
      { key: 'REJECTS',      value: r.rejectCount, danger: r.rejectCount > 0 },
      { key: 'DUP_IN_FILE',  value: r.duplicateInFileCount },
      { key: 'DUP_EXISTING', value: r.duplicateExistingCount },
      { key: 'APPLIED',      value: r.appliedCount },
      { key: 'SKIPPED',      value: r.skippedCount },
    ];
  });

  readonly summary = computed(() => {
    const r = this.result();
    return r ? summaryEntries(r.summary, r.type) : [];
  });

  readonly resultFacts = computed(() => {
    const r = this.result();
    if (!r) return '';
    const lang = this.translate.currentLang();
    return this.translate.instant('RECOUVREMENT.IMPORT.BATCH_FACTS', {
      id: r.id, file: r.fileName ?? '—', at: formatDate(r.dryRunAt, lang), cutover: formatDate(r.cutoverDate, lang),
      type: this.translate.instant(`RECOUVREMENT.IMPORT.TYPE.${r.type === 'HISTORY' ? 'HISTORY' : 'RECEIVABLES'}`),
    });
  });

  // Anomalies (pagination locale : 1000 au plus)
  readonly issuePage = signal(0);
  readonly issueSize = signal(25);
  readonly issuePageSizes = ISSUE_PAGE_SIZES;
  private readonly allIssues = computed(() => sortedIssues(this.result()?.issues));
  readonly issueTotal = computed(() => this.allIssues().length);
  readonly issuePages = computed(() => pageCount(this.issueTotal(), this.issueSize()));

  readonly issueColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'kind',   label: t('RECOUVREMENT.IMPORT.COL.KIND'),   type: 'custom' },
      { key: 'row',    label: t('RECOUVREMENT.IMPORT.COL.ROW'),    type: 'text', align: 'right' },
      { key: 'column', label: t('RECOUVREMENT.IMPORT.COL.COLUMN'), type: 'text' },
      { key: 'reason', label: t('RECOUVREMENT.IMPORT.COL.REASON'), type: 'custom' },
    ];
  });

  readonly issueRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const start = this.issuePage() * this.issueSize();
    return this.allIssues().slice(start, start + this.issueSize()).map((i, n) => {
      const kind = issueKindView(i.kind);
      const reasonKey = issueReasonKey(i.code);
      return {
        id: `${start + n}`,
        _kind: this.translate.instant(kind.key),
        _chip: kind.chip,
        _icon: kind.icon,
        row: i.row > 0 ? String(i.row) : this.translate.instant('RECOUVREMENT.IMPORT.FILE_LEVEL'),
        column: i.column ?? '—',
        _reason: reasonKey ? this.translate.instant(reasonKey) : (i.message ?? i.code ?? '—'),
        _detail: reasonKey && i.message ? i.message : '',
      };
    });
  });

  readonly issueConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: false,
      emptyMessage: this.translate.instant('RECOUVREMENT.IMPORT.NO_ISSUES'),
      rowId: (row: TableRow) => row['id'] as string,
    };
  });

  onIssuePage(page: number): void {
    if (page >= 0 && page < this.issuePages()) this.issuePage.set(page);
  }

  onIssueSize(size: number): void {
    this.issueSize.set(size);
    this.issuePage.set(0);
  }

  // ── Lots ──────────────────────────────────────────────────────────────────

  readonly batches        = signal<ImportBatchDto[]>([]);
  readonly batchesLoading = signal(false);
  readonly batchesError   = signal<string | null>(null);

  loadBatches(): void {
    const paysId = this.paysId();
    if (paysId == null) return;
    this.batchesLoading.set(true);
    this.batchesError.set(null);
    this.svc.batches(paysId).subscribe({
      next: list => {
        if (paysId !== this.paysId()) return;
        this.batches.set(list ?? []);
        this.batchesLoading.set(false);
      },
      error: err => {
        if (paysId !== this.paysId()) return;
        this.batches.set([]);
        this.batchesLoading.set(false);
        this.batchesError.set(serverMessage(err, this.translate.instant('RECOUVREMENT.IMPORT.BATCHES_ERROR')));
      },
    });
  }

  readonly batchColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'batch',   label: t('RECOUVREMENT.IMPORT.COL.BATCH'),   type: 'text' },
      { key: 'at',      label: t('RECOUVREMENT.IMPORT.COL.AT'),      type: 'text' },
      { key: 'type',    label: t('RECOUVREMENT.IMPORT.COL.TYPE'),    type: 'text' },
      { key: 'file',    label: t('RECOUVREMENT.IMPORT.COL.FILE'),    type: 'text' },
      { key: 'status',  label: t('RECOUVREMENT.IMPORT.COL.STATUS'),  type: 'custom' },
      { key: 'rows',    label: t('RECOUVREMENT.IMPORT.COL.ROWS'),    type: 'text', align: 'right' },
      { key: 'rejects', label: t('RECOUVREMENT.IMPORT.COL.REJECTS'), type: 'text', align: 'right' },
      { key: 'applied', label: t('RECOUVREMENT.IMPORT.COL.APPLIED'), type: 'text', align: 'right' },
    ];
  });

  readonly batchRows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();
    return this.batches().map(b => {
      const st = importStatusView(b.status);
      return {
        id: b.id,
        batch: `#${b.id}`,
        at: formatDate(b.committedAt ?? b.dryRunAt, lang),
        type: this.translate.instant(`RECOUVREMENT.IMPORT.TYPE.${b.type === 'HISTORY' ? 'HISTORY' : 'RECEIVABLES'}`),
        file: b.fileName ?? '—',
        _status: st.key ? this.translate.instant(st.key) : b.status,
        _chip: st.chip,
        _icon: st.icon,
        rows: `${b.validRows} / ${b.totalRows}`,
        rejects: String(b.rejectCount ?? 0),
        applied: b.status === 'COMMITTED' ? `${b.appliedCount} (+${b.skippedCount})` : '—',
      };
    });
  });

  readonly batchConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: true,
      loading: this.batchesLoading(),
      emptyMessage: this.translate.instant('RECOUVREMENT.IMPORT.NO_BATCHES'),
      rowId: (row: TableRow) => row['id'] as number,
    };
  });

  /** Consultation d'un lot (anomalies) : jamais validable d'ici — la validation suit un dry run. */
  openBatch(row: TableRow): void {
    const id = Number(row['id']);
    if (!Number.isInteger(id) || id <= 0) return;
    this.svc.batch(id).subscribe({
      next: b => {
        this.result.set(b);
        this.resultMode.set(this.state().dryRun?.batchId === b.id ? 'dry-run' : 'consult');
        this.issuePage.set(0);
      },
      error: err => this.toast.error(serverMessage(err, this.translate.instant('RECOUVREMENT.IMPORT.BATCHES_ERROR'))),
    });
  }
}
