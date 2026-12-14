import { Component, computed, inject, input } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { WipHoursDiagnostics } from './wip.model';

/**
 * Sous « WIP calculé » des cartes Régie (affaire et TS) : ce que le timesheet a renvoyé et
 * pourquoi des heures sont écartées. Sans ça, « 0 h » bloquait le rail d'étapes sans dire si
 * c'était le timesheet, la référence de l'affaire, les collaborateurs ou un TS.
 * Rien ne s'affiche quand toutes les heures trouvées sont dans le calcul.
 */
@Component({
  selector: 'app-wip-hours-diagnostics',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    @if (lines().length) {
      <div class="flex items-start gap-2 rounded-lg border border-outline-variant bg-surface-container-low p-3 text-[12px] text-on-surface">
        <span class="material-symbols-outlined text-[18px] text-outline" aria-hidden="true">help</span>
        <div class="flex flex-col gap-1">
          <p class="font-semibold">{{ 'AFFAIRES.WIP.DIAG.TITLE' | translate }}</p>
          @for (l of lines(); track $index) {
            <p class="text-on-surface-variant">{{ l }}</p>
          }
        </div>
      </div>
    }
  `,
})
export class WipHoursDiagnosticsComponent {
  readonly diagnostics = input<WipHoursDiagnostics | null | undefined>(null);

  private readonly translate = inject(TranslateService);

  readonly lines = computed<string[]>(() => {
    const d = this.diagnostics();
    if (!d) return [];
    this.translate.currentLang();
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant('AFFAIRES.WIP.DIAG.' + k, p);
    const h = (v: number) => (v ?? 0).toLocaleString(this.translate.currentLang() || 'fr', { maximumFractionDigits: 2 }) + ' h';
    const out: string[] = [];

    if (d.timesheetProblem === 'NOT_CONFIGURED') out.push(t('NOT_CONFIGURED'));
    else if (d.timesheetProblem === 'UNREACHABLE') out.push(t('UNREACHABLE'));
    else if (!d.hoursFound) {
      out.push(t('NONE_FOUND', { ref: d.reference ?? '—' }));
      if (!d.referenceFormatOk) out.push(t('REFERENCE_FORMAT', { ref: d.reference ?? '—' }));
    }
    if (d.hoursFound > 0) {
      const dropped = d.hoursNoUser + d.hoursNotCollaborator + d.hoursAlreadyBilled + d.hoursReservedForTs;
      if (dropped <= 0) return out; // tout est dans le calcul
      out.push(t('FOUND', { hours: h(d.hoursFound) }));
      if (d.hoursReservedForTs > 0) out.push(t('RESERVED', { hours: h(d.hoursReservedForTs), ts: d.reservingTs.join(', ') }));
      if (d.hoursAlreadyBilled > 0) out.push(t('ALREADY_BILLED', { hours: h(d.hoursAlreadyBilled) }));
      if (d.hoursNotCollaborator > 0) out.push(t('NOT_COLLABORATOR', { hours: h(d.hoursNotCollaborator) }));
      if (d.hoursNoUser > 0) out.push(t('NO_USER', { hours: h(d.hoursNoUser) }));
    }
    return out;
  });
}
