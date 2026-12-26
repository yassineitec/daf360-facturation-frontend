import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { GaugeComponent, SectionCardComponent } from '@khalilrebhiitec/daf360';
import type { GaugeOptions } from '@khalilrebhiitec/daf360';
import { fmtAmount } from './forecast-format';

export interface DonutPart {
  labelKey: string;
  value: number;
  /** Conservé pour compatibilité : la couleur vient maintenant de `variant` (anneau de la lib). */
  color?: string;
}

type GaugeVariant = NonNullable<GaugeOptions['variant']>;

/** Couleurs des barres du prévisionnel : tiers (arc) / intercompany (reste de l'anneau). Les
 *  encaissements (`teal`) en vert, les décaissements (`warning`, `danger`) en rouge. */
const PALETTE: Record<GaugeVariant, { main: string; alt: string }> = {
  teal:      { main: '#20A887', alt: '#157A62' },
  warning:   { main: '#E76F73', alt: '#B8474B' },
  danger:    { main: '#E76F73', alt: '#B8474B' },
  primary:   { main: '#315B70', alt: '#8492A6' },
  secondary: { main: '#315B70', alt: '#8492A6' },
  tertiary:  { main: '#20A887', alt: '#157A62' },
};

/**
 * Répartition Third Parties / Intercompany d'un flux, avec l'anneau de la lib (`daf-gauge`) :
 * l'arc est la part des tiers (couleur claire), le reste de l'anneau la part intercompany
 * (nuance foncée) — mêmes couleurs que les barres (vert encaissements, rouge décaissements).
 * Légende à droite : pourcentage et montant de chaque part. Total nul -> anneau vide et « — ».
 */
@Component({
  selector: 'app-fc-split-donut',
  standalone: true,
  imports: [TranslatePipe, SectionCardComponent, GaugeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0', '[style.--fc-arc]': 'colors().main', '[style.--fc-arc-alt]': 'colors().alt' },
  // L'anneau de la lib colore son arc par classe (stroke-*) : on impose les couleurs de la charte.
  styles: [`
    /* Carte fixe au survol (pas de soulèvement ni de zoom de 2 %). */
    :host ::ng-deep daf-section-card daf-card > div { transform: none !important; translate: none !important; scale: none !important; }
    :host ::ng-deep daf-gauge svg circle:first-of-type { color: var(--fc-arc-alt) !important; }
    :host ::ng-deep daf-gauge svg circle:last-of-type { stroke: var(--fc-arc) !important; }
  `],
  template: `
    <daf-section-card class="block h-full" [options]="{ hoverable: false }">
      <div class="flex flex-col gap-4 p-6 h-full">
        <div class="flex items-baseline justify-between gap-3">
          <p class="text-body-md font-bold uppercase tracking-wider text-on-surface">{{ titleKey() | translate }}</p>
          <span class="text-body-md font-extrabold" [style.color]="colors().alt">{{ totalText() }}</span>
        </div>
        <div class="flex items-center gap-6">
          <daf-gauge class="shrink-0" [value]="mainPct()" [options]="gaugeOptions()" />
          <div class="flex flex-col gap-3 w-full min-w-0">
            @for (s of legend(); track s.labelKey) {
              <div>
                <div class="flex justify-between gap-2 text-body-sm">
                  <span class="flex items-center gap-2 font-semibold text-on-surface min-w-0">
                    <span class="w-2.5 h-2.5 rounded-full shrink-0" [style.background]="s.color"></span>
                    <span class="truncate">{{ s.labelKey | translate }}</span>
                  </span>
                  <span class="font-bold text-on-surface">{{ s.pctText }}</span>
                </div>
                <div class="text-body-sm text-on-surface-variant">{{ s.amountText }}</div>
              </div>
            }
          </div>
        </div>
      </div>
    </daf-section-card>
  `,
})
export class FcSplitDonutComponent {
  private readonly translate = inject(TranslateService);

  readonly titleKey = input.required<string>();
  readonly parts    = input<DonutPart[]>([]);
  readonly currency = input<string>('');
  readonly locale   = input<string>('fr-FR');
  readonly approx   = input(false);
  /** Couleur de l'arc (part des tiers) et du total. */
  readonly variant  = input<GaugeVariant>('teal');
  /** Ancienne entrée (classe du total), ignorée : le total suit `variant`. */
  readonly totalCls = input('');

  readonly total = computed(() => this.parts().reduce((a, p) => a + Math.max(0, p.value), 0));
  readonly colors = computed(() => PALETTE[this.variant()] ?? PALETTE.teal);

  readonly totalText = computed(() =>
    fmtAmount(this.total(), this.currency(), { locale: this.locale(), approx: this.approx() }));

  private pct(v: number): number {
    const t = this.total();
    return t > 0 ? (Math.max(0, v) / t) * 100 : 0;
  }

  readonly mainPct = computed(() => this.pct(this.parts()[0]?.value ?? 0));

  readonly gaugeOptions = computed<GaugeOptions>(() => {
    this.translate.currentLang();
    const first = this.parts()[0];
    return {
      size: '120px', thickness: 14, variant: this.variant(),
      label: this.total() > 0 ? `${this.mainPct().toFixed(1)}%` : '—',
      sublabel: first ? this.translate.instant(first.labelKey) : undefined,
      ariaLabel: this.translate.instant(this.titleKey()),
    };
  });

  readonly legend = computed(() => this.parts().map((p, i) => ({
    labelKey: p.labelKey,
    color: i === 0 ? this.colors().main : this.colors().alt,
    pctText: this.total() > 0 ? `${this.pct(p.value).toFixed(1)}%` : '—',
    amountText: fmtAmount(p.value, this.currency(), { locale: this.locale(), approx: this.approx() }),
  })));
}
