import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { confidenceView } from './match.logic';

/**
 * Pastille du score de confiance d'une proposition de rapprochement (0-100), en trois bandes de couleur :
 * élevée ≥ 90, moyenne 70-89, faible < 70 (`confidenceView`). Sans score : rien.
 * F.06 phase 3, WP3.5 (lot P3-F1b).
 */
@Component({
  selector: 'app-match-confidence',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as v) {
      <span [class]="'conf-chip ' + v.cls"
            [title]="'PAYMENTS.RECON.MATCH.CONFIDENCE_TITLE' | translate: { value: v.value, band: (v.labelKey | translate) }">
        <span class="conf-dot" aria-hidden="true"></span>
        @if (label()) {
          <span class="conf-label">{{ label() }}</span>
        }
        <strong>{{ v.value }}</strong><span class="conf-max">/100</span>
        @if (showBand()) {
          <span class="conf-band">· {{ v.labelKey | translate }}</span>
        }
      </span>
    }
  `,
  styles: [`
    :host { display: inline-flex; }
    .conf-chip {
      display: inline-flex; align-items: center; gap: 0.25rem; white-space: nowrap;
      padding: 0.0625rem 0.5rem; border-radius: 999px; border: 1px solid; font-size: 0.75rem; line-height: 1.4;
    }
    .conf-dot { width: 0.4rem; height: 0.4rem; border-radius: 50%; background: currentColor; }
    .conf-label { font-weight: 500; }
    .conf-max { font-size: 0.65rem; opacity: 0.75; }
    .conf-band { font-weight: 500; }
    .conf-high   { background: #d1fae5; color: #065f46; border-color: #6ee7b7; }
    .conf-medium { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
    .conf-low    { background: #fee2e2; color: #991b1b; border-color: #fca5a5; }
  `],
})
export class MatchConfidenceComponent {
  /** Score 0-100 tel que l'API le rend (confiance de la ligne, ou score d'une candidate). */
  readonly score = input<number | null | undefined>(null);
  /** Libellé devant la valeur (« Confiance », « Score »), facultatif. */
  readonly label = input('');
  /** Ajoute le nom de la bande (« · élevée »). */
  readonly showBand = input(false);

  readonly view = computed(() => confidenceView(this.score()));
}
