import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { FinancePaths } from '../../../core/finance-paths';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, PageComponent,
  PageHeaderComponent, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { TableActionComponent } from '../../../shared/table-action.component';
import { tableTools } from '../../../shared/table-tools';
import { StWorkflowService } from '../st-workflow.service';
import { fmtAmt, StPendingApprovalDto } from '../subcontracting.model';
import { stCircuitLabel } from '../subcontracting-display';

@Component({
  selector: 'app-st-approvals',
  imports: [TranslatePipe, ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent,
            PageComponent, PageHeaderComponent, TableActionComponent],
  providers: [DatePipe],
  templateUrl: './st-approvals.component.html',
})
export class StApprovalsComponent {
  private readonly wf = inject(StWorkflowService);
  private readonly router = inject(Router);
  private readonly paths = inject(FinancePaths);
  private readonly translate = inject(TranslateService);

  readonly rows = signal<StPendingApprovalDto[]>([]);
  readonly loading = signal(true);
  readonly rejecting = signal<number | null>(null);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  readonly fmtAmt = fmtAmt;
  reason = '';
  /** Refus d'une proposition du sous-traitant (phase NEGOCIATION) : contre-proposition d'ARX. */
  newAmount = 0;
  private readonly date = inject(DatePipe);

  /** Ligne dont le refus attend son motif (panneau au-dessus du tableau). */
  readonly rejectingRow = computed(() => this.rows().find(r => r.stepId === this.rejecting()) ?? null);

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { key: 'affaire',   label: t('SUBCONTRACTING.APPROVALS.COL.AFFAIRE'), type: 'text', sortable: true },
      { key: 'st',        label: t('SUBCONTRACTING.APPROVALS.COL.ST'),      type: 'text', sortable: true },
      { key: 'ost',       label: t('SUBCONTRACTING.APPROVALS.COL.OST'),     type: 'text', sortable: true },
      { key: 'phase',     label: t('SUBCONTRACTING.APPROVALS.COL.PHASE'),   type: 'custom', sortable: true,
        sortAccessor: row => row['phase'] as string },
      { key: 'montant',   label: t('SUBCONTRACTING.APPROVALS.COL.MONTANT'), type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as StPendingApprovalDto).montant },
      { key: 'eur',       label: t('SUBCONTRACTING.APPROVALS.COL.EUR'),     type: 'text', align: 'right', sortable: true,
        sortAccessor: row => (row['_raw'] as StPendingApprovalDto).montantEur },
      { key: 'step',      label: t('SUBCONTRACTING.APPROVALS.COL.STEP'),    type: 'text' },
      { key: 'submitted', label: t('SUBCONTRACTING.APPROVALS.COL.SUBMITTED'), type: 'text', sortable: true,
        sortAccessor: row => (row['_raw'] as StPendingApprovalDto).submittedAt ?? '' },
      { key: '_actions',  label: '', align: 'right', width: '9rem' },
    ];
  });

  protected readonly tableRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    return this.rows().map(r => ({
      id:        r.stepId,
      affaire:   r.affaireReference,
      st:        r.sousTraitantName,
      ost:       `${r.referenceOst} — ${r.titre}`,
      phase:     this.phaseLabel(r),
      montant:   fmtAmt(r.montant, r.devise),
      eur:       fmtAmt(r.montantEur),
      step:      `${r.roleCode} (${r.stepOrder}/${r.stepCount})`,
      submitted: this.date.transform(r.submittedAt, 'dd/MM/yyyy') ?? '',
      _raw:      r,
    }));
  });

  protected readonly config = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    loading:      this.loading(),
    skeletonRows: 5,
    emptyMessage: this.translate.instant('SUBCONTRACTING.APPROVALS.EMPTY'),
    ...tableTools(this.translate),
  }));

  constructor() { this.load(); }

  protected raw(row: TableRow): StPendingApprovalDto { return row['_raw'] as StPendingApprovalDto; }

  startReject(r: StPendingApprovalDto): void { this.rejecting.set(r.stepId); this.reason = ''; this.newAmount = 0; this.error.set(null); }

  asNum(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  load(): void {
    this.loading.set(true);
    this.wf.pending().subscribe({ next: r => { this.rows.set(r); this.loading.set(false); }, error: e => { this.loading.set(false); this.fail(e); } });
  }

  approve(r: StPendingApprovalDto): void {
    this.error.set(null);
    this.busy.set(true);
    this.wf.approve(r.ordreId, r.stepId).subscribe({ next: () => { this.busy.set(false); this.load(); }, error: e => this.fail(e) });
  }

  confirmReject(r: StPendingApprovalDto): void {
    const nego = r.phase === 'NEGOCIATION';
    if (nego && !(Number(this.newAmount) > 0)) {
      this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_NOUVEAU_MONTANT')); return;
    }
    if (!nego && !this.reason.trim()) { this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_REFUS_MOTIF')); return; }
    this.error.set(null);
    this.busy.set(true);
    const call = nego ? this.wf.reject(r.ordreId, r.stepId, this.reason.trim() || null, Number(this.newAmount))
                      : this.wf.reject(r.ordreId, r.stepId, this.reason.trim());
    call.subscribe({
      next: () => { this.busy.set(false); this.rejecting.set(null); this.reason = ''; this.load(); },
      error: e => this.fail(e),
    });
  }

  open(r: StPendingApprovalDto): void {
    this.router.navigate(this.paths.affaire(r.affaireId) as string[], { queryParams: { tab: 'sous-traitance' } });
  }

  /** « Validation finale », « Avenant n°2 », « Validation de la proposition — tour 3 »… */
  phaseLabel(r: StPendingApprovalDto): string { return stCircuitLabel(this.translate, r); }

  /** 422 → libellé de la règle s'il existe, sinon `detail` ; 403 → accès refusé. */
  private fail(e: unknown): void {
    this.busy.set(false);
    const { key, detail } = StWorkflowService.errorKey(e);
    const translated = key ? this.translate.instant(key) : null;
    if (translated && translated !== key) { this.error.set(translated); return; }
    const status = (e as { status?: number })?.status;
    this.error.set(status === 403 ? this.translate.instant('ERRORS.FORBIDDEN')
      : detail || this.translate.instant('ERRORS.SERVER'));
  }
}
