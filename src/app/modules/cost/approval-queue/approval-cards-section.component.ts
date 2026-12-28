import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  EntityCardAction, EntityCardComponent, EntityCardOptions, SkeletonComponent,
} from '@khalilrebhiitec/daf360';
import { ApprovalItem, kindKey } from './approval-item';
import { initials, urgencyKey } from '../cost-display';

/** One decision the queue can emit, for any kind of request. */
export type ApprovalDecision = 'approve' | 'return' | 'reject' | 'candidate' | 'view' | 'simulation';

/**
 * Card view of `/finance/cost/approval` — one `daf-entity-card` per pending request,
 * cost invoices (V93), hiring requests and salary advances in the same grid.
 *
 * Stateless: items in, `(decide)` out.
 */
@Component({
  selector: 'app-approval-cards-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EntityCardComponent, SkeletonComponent],
  host: { class: 'block' },
  template: `
    <!-- Same flat 3-column grid as the other finance card sections. NB: never write a
         backtick inside this template literal (UI-PLAYBOOK §10f). -->
    <div class="grid grid-cols-3 gap-5">

      @if (loading()) {
        @for (i of skeletonSlots(); track i) {
          <daf-skeleton variant="block" radius="xl" width="100%" height="268px" />
        }
      } @else {
        @for (card of cards(); track card.key) {
          <daf-entity-card
            [options]="card.options"
            (actionClick)="decide.emit({ item: card.item, decision: $any($event.id) })"
            (viewClick)="decide.emit({ item: card.item, decision: 'simulation' })" />
        } @empty {
          <div class="col-span-full flex flex-col items-center gap-2 rounded-xl
                      border border-dashed border-outline-variant/50 px-6 py-14
                      text-center text-on-surface-variant">
            <span class="material-symbols-outlined text-[40px] text-outline-variant">pending_actions</span>
            <p class="text-body-md">{{ emptyMessage() }}</p>
          </div>
        }
      }

    </div>
  `,
})
export class ApprovalCardsSectionComponent {
  private readonly translate = inject(TranslateService);

  items         = input.required<ApprovalItem[]>();
  loading       = input(false);
  emptyMessage  = input('');
  canApproveCost = input(false);
  skeletonCount = input(6);

  readonly decide = output<{ item: ApprovalItem; decision: ApprovalDecision }>();

  protected readonly skeletonSlots = computed(() =>
    Array.from({ length: Math.max(1, this.skeletonCount()) }, (_, i) => i),
  );

  protected readonly cards = computed<{ key: string; item: ApprovalItem; options: EntityCardOptions }[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);

    return this.items().map(item => ({
      key:  item.key,
      item,
      options: {
        variant: 'glass',
        // Not clickable: every affordance here is a decision, so a whole-card click
        // would be ambiguous.
        clickable: false,
        image: {
          initials: initials(item.title),
          // Complete literal class (§3) — an L3/L4 cost line is the urgent one.
          badgeBg: item.urgency === 'urgent' ? 'bg-danger' : undefined,
        },
        metadata: {
          title:    item.title,
          // The kind is what tells the two queues apart at a glance, so it leads.
          // La date (colonne Date du tableau) : dans le sous-titre pour recrutement, avance et
          // révision de salaire ; une facture de coût l'a déjà dans ses indicateurs.
          subtitle: [t(kindKey(item.kind)), item.reference,
                     item.kind !== 'cost' && item.dateLabel && item.dateLabel !== '—' ? item.dateLabel : null]
                    .filter(Boolean).join(' · '),
          status:      item.urgency === 'urgent' ? 'pending' : 'active',
          statusLabel: item.kind === 'cost'
            ? t(urgencyKey(item.level))
            : item.kind === 'advance'
              ? t(`FACTURATION.ADVANCES.STATUS.${item.advance!.status}`)
              : item.kind === 'salary'
                ? t('COST.APPROVAL_QUEUE.SALARY_PENDING')
                : t('COST.APPROVAL_QUEUE.KIND_HIRING'),
        },
        metricsColumns: 2,
        metrics: item.metrics,
        actions: this.actionsFor(item, t),
        // Recrutement : lien en bas à droite vers la simulation du candidat dans Payroll
        // (/payroll/candidate-simulation/:candidateId).
        viewLabel: item.kind === 'hiring' ? t('COST.APPROVAL_QUEUE.VIEW_SIMULATION') : undefined,
      } satisfies EntityCardOptions,
    }));
  });

  private actionsFor(item: ApprovalItem, t: (key: string) => string): EntityCardAction[] {
    const actions: EntityCardAction[] = [];

    // "View details" needs only FACT_VIEW_COST, which everyone reaching this queue
    // already has (GET /cost/approvals/pending is gated on exactly that permission) --
    // unlike the decision buttons below, gated by the stricter FACT_APPROVE_COST_L1.
    // Additive: the existing modal-based decision flow is untouched.
    if (item.kind === 'cost') {
      actions.push({ id: 'view', icon: 'visibility', tooltip: t('COST.APPROVAL_QUEUE.VIEW_DETAILS') });
    }

    // Finance only decides; the payout and the deductions are payroll's. A salary revision
    // likewise: approving applies it in payroll.
    if (item.kind === 'advance' || item.kind === 'salary') {
      actions.push({ id: 'approve', icon: 'check_circle', tooltip: t('COST.APPROVAL_QUEUE.APPROVE_REQUEST') });
      actions.push({ id: 'reject', icon: 'block', tooltip: t('COST.APPROVAL_QUEUE.REJECT'), variant: 'danger' });
      return actions;
    }

    // Cost approval is permission-gated; the hiring queue has no equivalent code today.
    if (item.kind === 'cost' && !this.canApproveCost()) return actions;

    actions.push({ id: 'approve', icon: 'check_circle', tooltip: t('COST.APPROVAL_QUEUE.APPROVE_REQUEST') });

    if (item.kind === 'cost') {
      // "Complément" = send it back for more information. It used to call the *approve*
      // handler, so pressing it approved the line outright.
      actions.push({ id: 'return', icon: 'undo', tooltip: t('COST.APPROVAL_QUEUE.COMPLEMENT') });
    } else {
      actions.push({ id: 'candidate', icon: 'open_in_new', tooltip: t('COST.APPROVAL_QUEUE.VIEW_CANDIDATE') });
    }

    actions.push({ id: 'reject', icon: 'block', tooltip: t('COST.APPROVAL_QUEUE.REJECT'), variant: 'danger' });
    return actions;
  }
}
