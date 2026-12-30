import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { McrService } from './mcr.service';
import type { McrWipComparisonDto } from './mcr.model';
import { wipComparisonView } from './mcr-wip.logic';
import { MCR_READ_PERMISSION } from './mcr.logic';
import { serverMessage } from '../recouvrement-format';
import { UserStore } from '../../../core/user.store';

/**
 * Comparaison des sources du WIP du MCR (F.06 phase 3, WP3.5) — `GET /recouvrement/mcr/wip-comparison`
 * (FACT_VIEW_RECOUVREMENT_KPI, lecture seule) : source paramétrée et source réellement utilisée (repli),
 * WIP du P&L (intérimaire) brut et après facteur avec son mois de référence, statut de l'outil PM et la liste
 * des données qui lui manquent (FR / EN).
 *
 * Partagée par la carte « Missing Cash Ratio » (détail repliable) et par Admin › Recouvrement › MCR. Elle suit
 * les paramètres ENREGISTRÉS : `refreshKey` (date de mise à jour des paramètres) la recharge après un
 * enregistrement. Sans le droit de lecture des indicateurs (403), une note le dit.
 */
@Component({
  selector: 'app-mcr-wip-comparison',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  host: { class: 'block' },
  template: `
    @if (loading() && !dto()) {
      <p class="flex items-center gap-2 text-body-sm text-on-surface-variant">
        <span class="material-symbols-outlined animate-spin text-[16px]" aria-hidden="true">progress_activity</span>
        {{ 'RECOUVREMENT.MCR.WIP.LOADING' | translate }}
      </p>
    } @else if (forbidden()) {
      <p class="rounded-xl bg-surface-container/60 px-3 py-2 text-body-sm text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.FORBIDDEN' | translate }}</p>
    } @else if (error()) {
      <p class="rounded-xl bg-danger/10 px-3 py-2 text-body-sm text-danger" role="alert">{{ error() }}</p>
    } @else if (view(); as v) {
      <div class="flex flex-col gap-3 text-body-sm">
        <p class="text-[12px] text-on-surface-variant">
          {{ 'RECOUVREMENT.MCR.WIP.COMPARISON_AS_OF' | translate: { date: v.asOf || '—', currency: v.currency || '—' } }}
        </p>

        <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1">
          <dt class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.SELECTED' | translate }}</dt>
          <dd class="text-end text-[12px] font-semibold text-on-surface">{{ v.selected.key | translate }}</dd>
          <dt class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.EFFECTIVE' | translate }}</dt>
          <dd class="text-end text-[12px] font-semibold text-on-surface">{{ v.effective.key | translate }}</dd>
        </dl>
        @if (v.fallback) {
          <p class="flex items-start gap-1 rounded-xl bg-warning/10 px-3 py-2 text-[12px] text-on-surface" role="note">
            <span class="material-symbols-outlined text-[14px] leading-[18px] text-warning" aria-hidden="true">history_toggle_off</span>
            <span>{{ 'RECOUVREMENT.MCR.WIP.FALLBACK' | translate }}</span>
          </p>
        }

        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <!-- WIP du P&L (intérimaire) -->
          <section class="flex flex-col gap-2 rounded-xl border border-outline-variant/40 px-3 py-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[12px] font-bold text-on-surface">{{ 'RECOUVREMENT.MCR.WIP.SOURCE.PL_INTERIM' | translate }}</span>
              <span class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                    [class]="v.plInterim.available ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'">{{ v.plInterim.statusKey | translate }}</span>
            </div>
            <p class="text-[11px] text-on-surface-variant">
              @if (v.referenceMonth) {
                {{ 'RECOUVREMENT.MCR.WIP.PL_REFERENCE' | translate: { month: v.referenceMonth } }}
              } @else {
                {{ 'RECOUVREMENT.MCR.WIP.PL_NO_REFERENCE' | translate }}
              }
              · {{ 'RECOUVREMENT.MCR.WIP.FACTOR' | translate: { factor: v.factor } }}
            </p>
            @if (v.plInterim.available) {
              <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1">
                <dt class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.WIP_AFTER' | translate }}</dt>
                <dd class="text-end text-[12px] font-bold tabular-nums text-on-surface">{{ v.plInterim.wipAfter ?? '—' }}</dd>
                <dt class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.IC_WIP_AFTER' | translate }}</dt>
                <dd class="text-end text-[12px] tabular-nums text-on-surface">{{ v.plInterim.intercompanyAfter ?? '—' }}</dd>
                <dt class="text-[11px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.WIP_RAW' | translate }}</dt>
                <dd class="text-end text-[11px] tabular-nums text-on-surface-variant">{{ v.plInterim.wip ?? '—' }}</dd>
                <dt class="text-[11px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.IC_WIP_RAW' | translate }}</dt>
                <dd class="text-end text-[11px] tabular-nums text-on-surface-variant">{{ v.plInterim.intercompany ?? '—' }}</dd>
              </dl>
            } @else {
              <p class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.NO_VALUE' | translate }}</p>
            }
          </section>

          <!-- WIP de l'outil PM : statut et données manquantes -->
          <section class="flex flex-col gap-2 rounded-xl border border-outline-variant/40 px-3 py-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[12px] font-bold text-on-surface">{{ 'RECOUVREMENT.MCR.WIP.SOURCE.PM_TOOL' | translate }}</span>
              <span class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                    [class]="v.pmTool.available ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'">{{ v.pmTool.statusKey | translate }}</span>
            </div>
            @if (v.pmTool.available) {
              <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1">
                <dt class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.WIP_AFTER' | translate }}</dt>
                <dd class="text-end text-[12px] font-bold tabular-nums text-on-surface">{{ v.pmTool.wipAfter ?? '—' }}</dd>
                <dt class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.IC_WIP_AFTER' | translate }}</dt>
                <dd class="text-end text-[12px] tabular-nums text-on-surface">{{ v.pmTool.intercompanyAfter ?? '—' }}</dd>
              </dl>
            } @else {
              <p class="text-[12px] text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.NO_VALUE' | translate }}</p>
            }
            @if (v.pmTool.missing.length) {
              <p class="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.MISSING_DATA' | translate }}</p>
              <ul class="flex list-disc flex-col gap-1 ps-4 text-[12px] text-on-surface">
                @for (m of v.pmTool.missing; track m.code) {
                  <li [attr.title]="m.code">{{ m.label }}</li>
                }
              </ul>
            }
          </section>
        </div>

        <p class="text-[11px] italic text-on-surface-variant">{{ 'RECOUVREMENT.MCR.WIP.HISTORY_NOTE' | translate }}</p>
      </div>
    }
  `,
})
export class McrWipComparisonComponent {
  private readonly svc       = inject(McrService);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);

  /** Entité (id FINANCE) ; null = celle de l'utilisateur (serveur). */
  readonly paysId     = input<number | null>(null);
  /** Change après un enregistrement des paramètres (date de mise à jour) : la comparaison se recharge. */
  readonly refreshKey = input<unknown>(null);
  /** La comparaison chargée (`null` : refusée ou en erreur) — l'hôte en tire l'avertissement de repli. */
  readonly loaded     = output<McrWipComparisonDto | null>();

  readonly dto       = signal<McrWipComparisonDto | null>(null);
  readonly loading   = signal(false);
  readonly forbidden = signal(false);
  readonly error     = signal<string | null>(null);

  readonly view = computed(() => {
    const d = this.dto();
    return d ? wipComparisonView(d, this.translate.currentLang()) : null;
  });

  private seq = 0;

  private readonly reload = effect(() => {
    const paysId = this.paysId();
    this.refreshKey();
    this.userStore.permissions();
    untracked(() => this.load(paysId));
  });

  private load(paysId: number | null): void {
    const key = ++this.seq;
    this.forbidden.set(false);
    this.error.set(null);
    // Sans le droit de lecture des indicateurs, pas d'appel voué au 403 : la note suffit (le serveur reste juge).
    if (!this.userStore.hasPermission(MCR_READ_PERMISSION)) {
      this.dto.set(null);
      this.loading.set(false);
      this.forbidden.set(true);
      this.loaded.emit(null);
      return;
    }
    this.loading.set(true);
    this.svc.wipComparison(paysId).subscribe({
      next: d => {
        if (key !== this.seq) return;
        this.dto.set(d ?? null);
        this.loading.set(false);
        this.loaded.emit(d ?? null);
      },
      error: err => {
        if (key !== this.seq) return;
        this.dto.set(null);
        this.loading.set(false);
        if (err instanceof HttpErrorResponse && err.status === 403) this.forbidden.set(true);
        else this.error.set(serverMessage(err, this.translate.instant('RECOUVREMENT.MCR.WIP.ERROR')));
        this.loaded.emit(null);
      },
    });
  }
}
