import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { strategyView } from './bank-account.logic';

/**
 * Pastille de la stratégie de rapprochement d'un compte bancaire (F.06 phase 3, WP3.5) :
 * SWIFT_AUTO_MATCH / DOMESTIC_PROBABILISTIC / MANUAL_ONLY, libellé FR/EN et aide courte au survol
 * (ou sous la pastille avec `showHint`). Code inconnu : pastille neutre avec le code ; sans code : rien.
 * Réutilisable telle quelle sur les transactions (lot P3-F1b).
 */
@Component({
  selector: 'app-bank-strategy-badge',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex flex-col items-start gap-1' },
  template: `
    @if (view(); as v) {
      <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap"
            [class]="v.chip"
            [title]="v.hintKey | translate: { code: v.code }">
        <span class="material-symbols-outlined text-[14px]" aria-hidden="true">{{ v.icon }}</span>
        {{ v.key | translate: { code: v.code } }}
      </span>
      @if (showHint()) {
        <span class="text-[12px] leading-snug text-on-surface-variant">{{ v.hintKey | translate: { code: v.code } }}</span>
      }
    }
  `,
})
export class BankStrategyBadgeComponent {
  /** Code de la stratégie, tel que l'API le rend. */
  readonly strategy = input<string | null | undefined>(null);
  /** Affiche l'aide courte sous la pastille (sinon au survol seulement). */
  readonly showHint = input(false);

  readonly view = computed(() => strategyView(this.strategy()));
}
