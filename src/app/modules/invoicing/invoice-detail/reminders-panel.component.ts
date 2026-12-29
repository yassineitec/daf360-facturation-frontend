import { newestFirst } from '../../../shared/table-tools';
import { Component, OnInit, inject, input, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { FormFieldComponent } from '@khalilrebhiitec/daf360';
import { InvoiceService } from '../invoice.service';
import { ReminderDto } from '../invoice.model';
import { formatDate } from '../../payments/payments-display';
import { ActivatedRoute, Router } from '@angular/router';
import { reminderRowState } from '../../payments/reminder-state.logic';

@Component({
  selector: 'app-reminders-panel',
  imports: [TranslatePipe, FormFieldComponent],
  template: `
<div class="reminders-panel">
  <div class="panel-header">
    <span class="panel-title">{{ 'INVOICING.REMINDERS.TITLE' | translate }}</span>
    <span class="panel-badge" [class.badge-active]="remindersActive()" [class.badge-suspended]="!remindersActive()">
      {{ remindersActive() ? ('INVOICING.REMINDERS.ACTIVE' | translate) : ('INVOICING.REMINDERS.SUSPENDED' | translate) }}
    </span>

    @if (remindersActive()) {
      <button class="action-link action-link--warn" (click)="openSuspend()">
        {{ 'INVOICING.REMINDERS.SUSPEND' | translate }}
      </button>
    } @else {
      <button class="action-link action-link--ok" (click)="reactivate()">
        {{ 'INVOICING.REMINDERS.REACTIVATE' | translate }}
      </button>
    }
  </div>

  @if (loading()) {
    <div class="loading-text">{{ 'INVOICING.REMINDERS.LOADING' | translate }}</div>
  } @else {
    <div class="reminders-list">
      @for (r of reminders(); track r.id) {
        @let state = rowState(r);
        <div class="reminder-row" [class.sent]="state !== 'pending' && state !== 'suspended'" [class.suspended]="state === 'suspended'">
          <span class="reminder-type">{{ reminderLabel(r) }}</span>
          <span class="reminder-date">{{ formatDate(r.scheduledDate) }}</span>
          <span class="reminder-status">
            <!-- F.06 : une ligne traitée par le recouvrement n'est pas un courriel envoyé. -->
            @switch (state) {
              @case ('proposal') {
                <span class="badge-proposal">{{ 'RECOUVREMENT.REMINDER_STATE.PROPOSAL' | translate }}</span>
                <a href="" class="timeline-link" (click)="$event.preventDefault(); openTimeline()">
                  {{ 'RECOUVREMENT.REMINDER_STATE.SEE_TIMELINE' | translate }}
                </a>
              }
              @case ('stepPassed') {
                <span class="badge-passed">{{ 'RECOUVREMENT.REMINDER_STATE.STEP_PASSED' | translate }}</span>
              }
              @case ('sent') {
                <span class="badge-sent">{{ 'INVOICING.REMINDERS.STATUS.SENT' | translate }}</span>
              }
              @case ('suspended') {
                <span class="badge-susp">{{ 'INVOICING.REMINDERS.STATUS.SUSPENDED' | translate }}</span>
              }
              @default {
                <span class="badge-pending">{{ 'INVOICING.REMINDERS.STATUS.PENDING' | translate }}</span>
              }
            }
          </span>
        </div>
      }
      @empty {
        <div class="empty-reminders">{{ 'INVOICING.REMINDERS.EMPTY' | translate }}</div>
      }
    </div>
  }

  @if (showSuspendForm()) {
    <div class="suspend-form">
      <daf-form-field
        [options]="{ label: ('INVOICING.REMINDERS.SUSPEND_FORM.LABEL' | translate), placeholder: ('INVOICING.REMINDERS.SUSPEND_FORM.PLACEHOLDER' | translate), maxLength: 200 }"
        [value]="suspendReason"
        (valueChange)="suspendReason = $any($event) ?? ''" />
      <div class="suspend-actions">
        <button class="btn-cancel" (click)="showSuspendForm.set(false)">
          {{ 'INVOICING.REMINDERS.SUSPEND_FORM.CANCEL' | translate }}
        </button>
        <button class="btn-warn" (click)="confirmSuspend()">
          {{ 'INVOICING.REMINDERS.SUSPEND_FORM.CONFIRM' | translate }}
        </button>
      </div>
    </div>
  }

  @if (error()) {
    <div class="error-msg">{{ error() }}</div>
  }
</div>
  `,
  styleUrl: './reminders-panel.component.scss',
})
export class RemindersPanelComponent implements OnInit {
  private readonly svc       = inject(InvoiceService);
  private readonly translate = inject(TranslateService);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);

  readonly rowState = reminderRowState;

  invoiceId       = input.required<number>();
  remindersActive = input.required<boolean>();

  reminders       = signal<ReminderDto[]>([]);
  loading         = signal(false);
  error           = signal<string | null>(null);
  showSuspendForm = signal(false);
  suspendReason   = '';

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.svc.getReminders(this.invoiceId()).subscribe({
      next:  r => { this.reminders.set(newestFirst(r, x => x.scheduledDate, x => x.id));   // dernier palier en tête
      this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  openSuspend(): void { this.showSuspendForm.set(true); this.suspendReason = ''; }

  confirmSuspend(): void {
    this.svc.suspendReminders(this.invoiceId(), this.suspendReason.trim() || null).subscribe({
      next:  () => { this.showSuspendForm.set(false); this.load(); },
      error: err => this.error.set(err?.error?.message ?? 'Erreur.'),
    });
  }

  reactivate(): void {
    this.svc.reactivateReminders(this.invoiceId()).subscribe({
      next:  () => this.load(),
      error: err => this.error.set(err?.error?.message ?? 'Erreur.'),
    });
  }

  /**
   * Le libellé du palier vient de sa règle, transporté par la ligne.
   *
   * Il venait d'une table de clés i18n indexée par code, qui supposait une liste de
   * paliers connue à la compilation. L'échéancier étant configurable depuis
   * l'administration finance, cette liste n'existe plus — repli sur le code brut quand
   * aucune règle ne le porte (relance d'un ancien échéancier).
   */
  reminderLabel(r: ReminderDto): string {
    const label = this.translate.currentLang() === 'en' ? r.labelEn : r.labelFr;
    return label ?? r.reminderType;
  }

  /**
   * « Action proposée » : la relance est devenue une proposition de la file de relance — sa suite
   * (envoi, action consignée, acteur) se lit dans la chronologie de la fiche recouvrement.
   * Fiche facture = `invoicing/:id`, fiche recouvrement = `recouvrement/:id` (onglet `dunning`).
   */
  openTimeline(): void {
    this.router.navigate(['../../recouvrement', this.invoiceId()],
      { relativeTo: this.route, queryParams: { tab: 'dunning' } });
  }

  /** Même formateur que la fiche de recouvrement — le format était figé en `fr-FR`. */
  formatDate(d: string | null): string {
    return formatDate(d, this.translate.currentLang());
  }
}
