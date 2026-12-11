import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe, DecimalPipe } from '@angular/common';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { StWorkflowService } from '../st-workflow.service';
import { StPendingApprovalDto } from '../subcontracting.model';

@Component({
  selector: 'app-st-approvals',
  imports: [FormsModule, DatePipe, DecimalPipe, TranslatePipe],
  templateUrl: './st-approvals.component.html',
  styleUrls: ['../st-buttons.scss'],
})
export class StApprovalsComponent {
  private readonly wf = inject(StWorkflowService);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);

  readonly rows = signal<StPendingApprovalDto[]>([]);
  readonly loading = signal(true);
  readonly rejecting = signal<number | null>(null);
  readonly error = signal<string | null>(null);
  reason = '';

  constructor() { this.load(); }

  load(): void {
    this.loading.set(true);
    this.wf.pending().subscribe({ next: r => { this.rows.set(r); this.loading.set(false); }, error: e => { this.loading.set(false); this.fail(e); } });
  }

  approve(r: StPendingApprovalDto): void {
    this.error.set(null);
    this.wf.approve(r.ordreId, r.stepId).subscribe({ next: () => this.load(), error: e => this.fail(e) });
  }

  confirmReject(r: StPendingApprovalDto): void {
    if (!this.reason.trim()) { this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_REFUS_MOTIF')); return; }
    this.error.set(null);
    this.wf.reject(r.ordreId, r.stepId, this.reason.trim()).subscribe({
      next: () => { this.rejecting.set(null); this.reason = ''; this.load(); },
      error: e => this.fail(e),
    });
  }

  open(r: StPendingApprovalDto): void {
    this.router.navigate(['/finance/affaires', r.affaireId], { queryParams: { tab: 'sous-traitance' } });
  }

  /** 422 → libellé de la règle s'il existe, sinon `detail` ; 403 → accès refusé. */
  private fail(e: unknown): void {
    const { key, detail } = StWorkflowService.errorKey(e);
    const translated = key ? this.translate.instant(key) : null;
    if (translated && translated !== key) { this.error.set(translated); return; }
    const status = (e as { status?: number })?.status;
    this.error.set(status === 403 ? this.translate.instant('ERRORS.FORBIDDEN')
      : detail || this.translate.instant('ERRORS.SERVER'));
  }
}
