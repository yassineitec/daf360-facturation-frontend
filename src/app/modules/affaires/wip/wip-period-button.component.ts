import {
  Component, ElementRef, EventEmitter, HostListener, Input, OnDestroy, Output, Renderer2,
  inject, signal, viewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { ButtonComponent, MultiDatePickerComponent } from '@khalilrebhiitec/daf360';

/** Période choisie, en ISO (yyyy-MM-dd). */
export interface WipPeriod {
  from: string;
  to: string;
}

/**
 * Bouton « Période » d'un WIP régie — même comportement que le calendrier de la carte Régie
 * de l'affaire (affaire-wip-tab) : icône calendrier dans la pastille d'actions, panneau
 * daf-multi-date-picker en plage, déplacé sous body et toujours ancré AU-DESSUS du bouton
 * (une carte ne le coupe jamais), refermé par « Appliquer » ou Échap seulement. La période
 * est émise dès que les deux bornes sont posées.
 */
@Component({
  selector: 'app-wip-period-button',
  standalone: true,
  imports: [TranslatePipe, ButtonComponent, MultiDatePickerComponent],
  template: `
    <span #trigger class="inline-flex">
      <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'calendar_month',
                               title: ('AFFAIRES.WIP.PERIOD' | translate) }"
        (onClick)="toggle()" />
    </span>

    <!-- Toujours dans le DOM (déplacé sous body à la première ouverture), caché par display. -->
    <div #panel class="wip-period-panel shadow-xl rounded-lg"
      [style.display]="open() ? 'block' : 'none'"
      [style.visibility]="positioned() ? 'visible' : 'hidden'">
      <daf-multi-date-picker
        [value]="range()"
        (valueChange)="onRangeChange($event)"
        [config]="{ selectionMode: 'range', inline: true, fullWidth: false,
                    minDate: minDate ?? undefined, maxDate: maxDate ?? undefined }" />
      <button type="button" class="wip-period-apply" (click)="close()">
        {{ 'AFFAIRES.WIP.APPLY' | translate }}
      </button>
    </div>
  `,
  styles: [`
    :host { display: inline-flex; }
    ::ng-deep .wip-period-panel .bg-surface-container-lowest { min-width: 280px; }
    ::ng-deep .wip-period-panel .justify-end { justify-content: flex-start; }
    /* Même bouton texte que celui du calendrier de l'affaire, sur la ligne de « Effacer ». */
    ::ng-deep .wip-period-apply {
      position: absolute; right: 10px; bottom: 8px;
      background: transparent; border: none; padding: 0;
      font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.02em;
      color: var(--color-tertiary, #1a6b7c); cursor: pointer; transition: color 0.2s;
    }
    ::ng-deep .wip-period-apply:hover { color: var(--color-teal, #006b58); }
  `],
})
export class WipPeriodButtonComponent implements OnDestroy {
  @Input({ required: true }) dateFrom!: string | null;
  @Input({ required: true }) dateTo!: string | null;
  @Input() minDate: Date | null = null;
  @Input() maxDate: Date | null = null;
  @Output() readonly periodChange = new EventEmitter<WipPeriod>();

  private readonly renderer = inject(Renderer2);
  private readonly document = inject(DOCUMENT);
  private readonly trigger = viewChild.required<ElementRef<HTMLElement>>('trigger');
  private readonly panel   = viewChild.required<ElementRef<HTMLElement>>('panel');

  open       = signal(false);
  positioned = signal(false);
  private rangeCache: { key: string; range: Date[] } | null = null;

  /** Même référence tant que la période ne change pas (sinon la lib réimpose la plage). */
  range(): Date[] | null {
    if (!this.dateFrom || !this.dateTo) return null;
    const key = this.dateFrom + '|' + this.dateTo;
    if (this.rangeCache?.key !== key) {
      this.rangeCache = { key, range: [this.toDate(this.dateFrom), this.toDate(this.dateTo)] };
    }
    return this.rangeCache.range;
  }

  onRangeChange(value: Date | Date[] | null): void {
    if (!Array.isArray(value) || value.length !== 2) return;
    this.periodChange.emit({ from: this.toIso(value[0]), to: this.toIso(value[1]) });
  }

  toggle(): void {
    if (this.open()) { this.close(); return; }
    this.open.set(true);
    this.positioned.set(false);
    // Après le rendu (display:block), pour pouvoir mesurer le panneau.
    requestAnimationFrame(() => this.place());
  }

  close(): void {
    this.open.set(false);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.open()) this.close();
  }

  ngOnDestroy(): void {
    // Déplacé sous body : Angular ne le retirera pas tout seul.
    this.panel().nativeElement.remove();
  }

  /** Sous body, en fixed, calé sur le bord droit du bouton et toujours au-dessus de lui. */
  private place(): void {
    const panel = this.panel().nativeElement;
    if (panel.parentElement !== this.document.body) this.renderer.appendChild(this.document.body, panel);
    this.renderer.setStyle(panel, 'position', 'fixed');
    this.renderer.setStyle(panel, 'top', '-9999px');
    this.renderer.setStyle(panel, 'left', '-9999px');
    this.renderer.setStyle(panel, 'z-index', '9999');
    const t = this.trigger().nativeElement.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    const left = Math.max(8, Math.min(t.right - p.width, window.innerWidth - p.width - 8));
    const top = Math.max(8, t.top - 8 - p.height);
    this.renderer.setStyle(panel, 'top', `${top}px`);
    this.renderer.setStyle(panel, 'left', `${left}px`);
    this.positioned.set(true);
  }

  private toDate(iso: string): Date {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  private toIso(d: Date): string {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
}
