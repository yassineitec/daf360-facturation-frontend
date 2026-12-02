import {
  ChangeDetectionStrategy, Component, OnInit, inject, input, signal,
} from '@angular/core';
import { forkJoin } from 'rxjs';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { EmployeeCostService } from './employee-cost.service';
import { formatAmount } from './employee-cost-display';
import { AffaireService } from '../../affaires/affaire.service';
import type { EntityAuditLogDto } from '../../affaires/billing/billing.service';
import { ExportService } from '../../../core/export.service';
import {
  HistoryEntry, HistoryExportRow, HistoryTableComponent,
} from '../../../shared/history/history-table.component';

const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  CREATION: 'primary', MODIFICATION: 'warning', SUPPRESSION: 'danger', STATUT: 'info',
};
const CATEGORY_ORDER = ['CREATION', 'MODIFICATION', 'STATUT', 'SUPPRESSION'];

/** Champs suivis du coût employé ; les montants sont mis en forme ici, les dates par le fil. */
const AMOUNT_FIELDS = new Set(['basicCost', 'internalSellingCost', 'externalSellingCost']);
const TRACKED = ['employeeEmail', 'basicCost', 'internalSellingCost', 'externalSellingCost',
                 'currency', 'dateDebut', 'dateFin', 'sourceStatus'];

/**
 * Fil « Activité » d'un coût employé (panneau latéral de la liste) : création,
 * modifications (avant / après), statut recalculé, suppression — le même journal que la
 * page « Historique » (`GET /employee-costs/{id}/audit`), en fil.
 */
@Component({
  selector: 'app-employee-cost-activity',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table mode="feed"
      [i18n]="'COST.EMPLOYEE_COST.ACTIVITY_LOG'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" [exportFileName]="'Activite_cout_' + recordId() + '.xlsx'" />
  `,
})
export class EmployeeCostActivityComponent implements OnInit {
  readonly recordId = input.required<number>();
  /** Nom du collaborateur, pour l'export. */
  readonly who = input<string | null>(null);

  private readonly svc        = inject(EmployeeCostService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly exportSvc  = inject(ExportService);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  /** L'export existant relit le journal par ids (« B-12 » → 12). */
  readonly exporter = (rows: HistoryExportRow[]) =>
    this.exportSvc.employeeCostHistory(this.recordId(),
      rows.map(r => Number(r.id.slice(2))).filter(n => Number.isFinite(n)), this.who());

  ngOnInit(): void {
    this.loading.set(true);
    this.error.set(false);
    forkJoin({ log: this.svc.getAuditLog(this.recordId()), users: this.affaireSvc.getUsers() }).subscribe({
      next: ({ log, users }) => {
        const names = new Map(users.map(u => [u.id, u.fullName] as const));
        this.entries.set(log.map(e => this.toEntry(e, names)));
        this.loading.set(false);
      },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }

  private toEntry(e: EntityAuditLogDto, names: Map<number, string>): HistoryEntry {
    const changes = this.changes(e.metadata);
    if (!changes.length && (e.statutAvant || e.statutApres) && e.statutAvant !== e.statutApres) {
      changes.push({ field: 'sourceStatus', before: e.statutAvant, after: e.statutApres });
    }
    const category = e.action === 'CREATE' ? 'CREATION'
      : e.action === 'DELETE' ? 'SUPPRESSION'
      : e.action === 'STATUS_NORMALIZED' ? 'STATUT' : 'MODIFICATION';
    return {
      id: 'B-' + e.id, category, eventType: e.action, performedAt: e.timestampUtc,
      userId: e.actorId, userName: names.get(e.actorId) ?? e.actorRole ?? null,
      reference: null, comment: e.commentaire, changes,
    };
  }

  /** `{"before":{…},"after":{…}}` → champs suivis réellement changés (création : après seul). */
  private changes(metadata: string | null): HistoryEntry['changes'] {
    if (!metadata) return [];
    try {
      const { before, after } = JSON.parse(metadata) as { before?: Record<string, unknown>; after?: Record<string, unknown> };
      const show = (k: string, v: unknown): string | null => {
        if (v === null || v === undefined || v === '') return null;
        return AMOUNT_FIELDS.has(k) ? formatAmount(Number(v)) : String(v);
      };
      if (before && after) {
        return TRACKED.filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
          .map(k => ({ field: k, before: show(k, before[k]), after: show(k, after[k]) }));
      }
      const only = after ?? before;
      if (!only) return [];
      return TRACKED.filter(k => only[k] !== undefined).map(k => after
        ? { field: k, before: null, after: show(k, only[k]) }
        : { field: k, before: show(k, only[k]), after: '—' });
    } catch {
      return [];
    }
  }
}
