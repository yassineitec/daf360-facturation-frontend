import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { FinancePaths } from '../../../core/finance-paths';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { StWorkflowService } from '../st-workflow.service';
import { fmtAmt, StPendingApprovalDto } from '../subcontracting.model';

@Component({
  selector: 'app-st-approvals',
  imports: [FormsModule, DatePipe, TranslatePipe],
  templateUrl: './st-approvals.component.html',
  styleUrls: ['../st-buttons.scss'],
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

  constructor() { this.load(); }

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
    if (!this.reason.trim()) { this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_REFUS_MOTIF')); return; }
    this.error.set(null);
    this.busy.set(true);
    this.wf.reject(r.ordreId, r.stepId, this.reason.trim()).subscribe({
      next: () => { this.busy.set(false); this.rejecting.set(null); this.reason = ''; this.load(); },
      error: e => this.fail(e),
    });
  }

  open(r: StPendingApprovalDto): void {
    this.router.navigate(this.paths.affaire(r.affaireId) as string[], { queryParams: { tab: 'sous-traitance' } });
  }

  /** « Validation finale », « Avenant n°2 »… */
  phaseLabel(r: StPendingApprovalDto): string {
    const phase = this.translate.instant('SUBCONTRACTING.WF.PHASE.' + r.phase);
    return r.avenantNumero
      ? `${phase} ${this.translate.instant('SUBCONTRACTING.AV.NUMERO_SHORT', { n: r.avenantNumero })}`
      : phase;
  }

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
