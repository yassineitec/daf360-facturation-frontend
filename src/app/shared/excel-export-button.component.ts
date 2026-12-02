import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

/**
 * Bouton d'export Excel sans texte : flèche de téléchargement + logo Excel, le libellé
 * passant en info-bulle (`title`) et en nom accessible (`aria-label`).
 *
 * Bouton natif plutôt que `daf-button` : ce dernier n'affiche que des glyphes Material
 * Symbols, qui n'ont pas de logo Excel. Les classes reprennent celles de `daf-button`
 * (variants `ghost` / `secondary`, tailles `sm` / `md`) pour rester visuellement aligné
 * avec les boutons voisins ; seul le padding horizontal est réduit, faute de texte.
 *
 * Usage :
 *   <app-excel-export-button [title]="'X.EXPORT_EXCEL' | translate"
 *     [disabled]="!rows().length" [loading]="exporting()" (pressed)="exportExcel()" />
 */
@Component({
  selector: 'app-excel-export-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.inline-flex]': '!fullWidth()',
    '[class.flex]': 'fullWidth()',
    '[class.w-full]': 'fullWidth()',
  },
  template: `
    <button type="button" [class]="classes()"
      [disabled]="disabled() || loading()"
      [attr.aria-disabled]="disabled() || loading()"
      [attr.title]="title()"
      [attr.aria-label]="title()"
      (click)="pressed.emit($event)">
      <span class="material-symbols-outlined" [class]="iconSize()" aria-hidden="true"
            [class.animate-spin]="loading()">{{ loading() ? 'progress_activity' : 'download' }}</span>
      @if (appearance() === 'office') {
        <!-- Logo Excel « Microsoft 365 ». -->
        <svg viewBox="0 0 24 24" [attr.width]="officeLogoSize()" [attr.height]="officeLogoSize()" aria-hidden="true">
        <path d="M8.5 3H14.5V7.5H7V4.5A1.5 1.5 0 0 1 8.5 3Z" fill="#21A366" />
        <path d="M14.5 3H20.5A1.5 1.5 0 0 1 22 4.5V7.5H14.5Z" fill="#33C481" />
        <rect x="7" y="7.5" width="7.5" height="4.5" fill="#107C41" />
        <rect x="14.5" y="7.5" width="7.5" height="4.5" fill="#21A366" />
        <rect x="7" y="12" width="7.5" height="4.5" fill="#185C37" />
        <rect x="14.5" y="12" width="7.5" height="4.5" fill="#107C41" />
        <path d="M7 16.5H22V19.5A1.5 1.5 0 0 1 20.5 21H8.5A1.5 1.5 0 0 1 7 19.5Z" fill="#185C37" />
        <rect x="2" y="6.5" width="11" height="11" rx="1.5" fill="#107C41" />
        <path d="M4 8.5h2.1l1.4 2.3 1.4-2.3H11l-2.4 3.5 2.4 3.5H8.9l-1.4-2.3-1.4 2.3H4l2.4-3.5z" fill="#fff" />
        </svg>
      } @else {
        <svg viewBox="0 0 24 24" [attr.width]="logoSize()" [attr.height]="logoSize()" aria-hidden="true">
          <rect x="2" y="3" width="20" height="18" rx="3" fill="#107C41" />
          <path d="M7.6 7.5h2.5l1.9 3 1.9-3h2.5l-3.1 4.5 3.1 4.5h-2.5L12 13.5l-1.9 3H7.6l3.1-4.5z" fill="#fff" />
        </svg>
      }
    </button>
  `,
})
export class ExcelExportButtonComponent {
  /** Libellé de l'action (info-bulle + lecteur d'écran) — obligatoire, rien d'autre ne nomme le bouton. */
  readonly title = input.required<string>();
  readonly disabled = input(false);
  readonly loading = input(false);
  readonly size = input<'sm' | 'md'>('md');
  readonly variant = input<'ghost' | 'secondary'>('ghost');
  readonly fullWidth = input(false);
  /** `office` : flèche + logo Excel Microsoft 365 (défaut) ; `classic` : flèche + petit logo carré
   *  (gardé sur la fiche client). */
  readonly appearance = input<'classic' | 'office'>('office');

  readonly pressed = output<MouseEvent>();

  protected readonly iconSize = computed(() => this.size() === 'sm' ? 'text-[18px] leading-none' : 'text-body-lg');
  protected readonly logoSize = computed(() => this.size() === 'sm' ? 18 : 20);
  protected readonly officeLogoSize = computed(() => this.size() === 'sm' ? 20 : 24);

  protected readonly classes = computed(() => {
    const variants = {
      ghost:     'bg-transparent border border-outline-variant text-on-surface hover:bg-surface-container focus:ring-primary/20',
      secondary: 'bg-primary-container text-on-primary-container hover:brightness-95 focus:ring-primary/20',
    };
    const sizes = {
      sm: 'gap-1 px-2.5 py-1.5 rounded-md',
      md: 'gap-1.5 px-3 py-2.5 rounded-lg',
    };
    return [
      'inline-flex items-center justify-center tracking-wide select-none cursor-pointer',
      'transition-all duration-200 ease-smooth active:scale-95',
      'focus:outline-none focus:ring-2 focus:ring-offset-2',
      variants[this.variant()],
      sizes[this.size()],
      this.fullWidth() ? 'w-full' : '',
      (this.disabled() || this.loading()) ? 'opacity-40 cursor-not-allowed pointer-events-none' : '',
    ].filter(Boolean).join(' ');
  });
}
