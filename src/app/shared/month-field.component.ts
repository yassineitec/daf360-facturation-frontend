import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';

/** Mois au format `AAAA-MM`. */
type Ym = string;

const ym = (y: number, m: number): Ym => `${y}-${String(m + 1).padStart(2, '0')}`;

/**
 * Champ « mois » : même déclencheur et même panneau que le calendrier de la lib
 * (`daf-multi-date-picker`, qui ne sait choisir que des jours), mais on choisit un mois
 * dans une grille de 12, l'année se change avec les flèches.
 *
 * `value` / `valueChange` au format `AAAA-MM` ; `min` / `max` (inclus) limitent les mois cliquables.
 */
@Component({
  selector: 'app-month-field',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (label()) {
      <label class="block daf-text-wrap text-label-md font-medium text-on-surface mb-1.5">
        {{ label() }}
        @if (required()) { <span class="text-danger ml-0.5">*</span> }
      </label>
    }
    <button #trigger type="button" data-trigger [class]="triggerClass()" [disabled]="disabled()"
            [attr.aria-expanded]="open()" (click)="toggle()">
      <span class="flex-1 truncate" [class.text-outline]="!value()">{{ display() || placeholder() }}</span>
      <span class="material-symbols-outlined shrink-0 text-outline" style="font-size:18px">calendar_month</span>
    </button>

    @if (open()) {
      <div #panel data-daf-portal
           class="fixed z-[10050] w-72 rounded-lg border border-outline-variant bg-surface-container-lowest shadow-xl"
           [style.top.px]="pos().top" [style.left.px]="pos().left">
        <div class="flex items-center justify-between border-b border-outline-variant px-1.5 py-1">
          <button type="button" class="mf-nav" [disabled]="!canPrev()" (click)="viewYear.set(viewYear() - 1)"
                  [attr.aria-label]="en() ? 'Previous year' : 'Année précédente'">
            <span class="material-symbols-outlined" style="font-size:20px">chevron_left</span>
          </button>
          <span class="select-none px-3 text-label-md font-semibold text-on-surface">{{ viewYear() }}</span>
          <button type="button" class="mf-nav" [disabled]="!canNext()" (click)="viewYear.set(viewYear() + 1)"
                  [attr.aria-label]="en() ? 'Next year' : 'Année suivante'">
            <span class="material-symbols-outlined" style="font-size:20px">chevron_right</span>
          </button>
        </div>
        <div class="grid grid-cols-3 gap-1 p-2">
          @for (c of cells(); track c.ym) {
            <button type="button" [class]="c.cls" [disabled]="c.disabled" [attr.title]="c.title"
                    [attr.aria-pressed]="c.ym === value()" (click)="pick(c.ym)">{{ c.label }}</button>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    .mf-nav {
      width: 2rem; height: 2rem; display: flex; align-items: center; justify-content: center; border-radius: .25rem;
      color: var(--color-on-surface-variant); transition: background-color .15s, color .15s;
    }
    .mf-nav:hover:not(:disabled) { background: var(--color-surface-container); color: var(--color-on-surface); }
    .mf-nav:disabled { opacity: .3; cursor: default; }
  `],
})
export class MonthFieldComponent {
  readonly value       = input<Ym | null>(null);
  readonly min         = input<Ym | null>(null);
  readonly max         = input<Ym | null>(null);
  readonly label       = input<string>('');
  readonly placeholder = input<string>('');
  readonly required    = input(false);
  readonly disabled    = input(false);
  readonly locale      = input('fr-FR');

  readonly valueChange = output<Ym>();

  protected readonly open = signal(false);
  protected readonly viewYear = signal(new Date().getFullYear());
  protected readonly pos = signal({ top: 0, left: 0 });

  private readonly triggerRef = viewChild<ElementRef<HTMLElement>>('trigger');
  private readonly panelRef = viewChild<ElementRef<HTMLElement>>('panel');

  protected readonly en = computed(() => this.locale().startsWith('en'));

  protected readonly display = computed(() => {
    const v = this.value();
    if (!v) return '';
    const [y, m] = v.split('-').map(Number);
    return new Intl.DateTimeFormat(this.locale(), { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 15));
  });

  protected readonly triggerClass = computed(() => {
    // Mêmes classes que le déclencheur de daf-multi-date-picker (h-11, comme daf-select / daf-form-field).
    const base = 'w-full flex items-center justify-between gap-3 h-11 px-3.5 rounded-lg border text-body-md text-left transition-colors bg-surface-container-lowest focus:outline-none focus-visible:border-tertiary focus-visible:ring-2 focus-visible:ring-tertiary/20';
    if (this.disabled()) return `${base} border-outline-variant opacity-60 cursor-not-allowed`;
    if (this.open()) return `${base} border-tertiary ring-2 ring-tertiary/20 cursor-pointer`;
    return `${base} border-outline-variant cursor-pointer hover:border-outline`;
  });

  protected readonly canPrev = computed(() => { const lo = this.min(); return !lo || this.viewYear() > Number(lo.slice(0, 4)); });
  protected readonly canNext = computed(() => { const hi = this.max(); return !hi || this.viewYear() < Number(hi.slice(0, 4)); });

  protected readonly cells = computed(() => {
    const short = new Intl.DateTimeFormat(this.locale(), { month: 'short' });
    const long = new Intl.DateTimeFormat(this.locale(), { month: 'long', year: 'numeric' });
    const y = this.viewYear(), lo = this.min(), hi = this.max(), sel = this.value();
    const now = new Date(), today = ym(now.getFullYear(), now.getMonth());
    // Classes des cellules de mois de la lib (monthCellClass).
    const base = 'h-10 flex items-center justify-center rounded-md text-body-md transition-colors select-none disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent';
    return Array.from({ length: 12 }, (_, m) => {
      const v = ym(y, m);
      const s = short.format(new Date(y, m, 1)).replace(/\.$/, '');
      const t = long.format(new Date(y, m, 1));
      const cls = v === sel ? `${base} bg-tertiary text-white font-semibold cursor-pointer`
        : v === today ? `${base} text-tertiary font-semibold cursor-pointer hover:bg-surface-container`
        : `${base} text-on-surface cursor-pointer hover:bg-surface-container hover:text-tertiary`;
      return {
        ym: v, cls, label: s.charAt(0).toUpperCase() + s.slice(1), title: t.charAt(0).toUpperCase() + t.slice(1),
        disabled: (!!lo && v < lo) || (!!hi && v > hi),
      };
    });
  });

  protected toggle(): void {
    if (this.open()) { this.open.set(false); return; }
    const v = this.value() ?? this.max() ?? null;
    this.viewYear.set(v ? Number(v.slice(0, 4)) : new Date().getFullYear());
    this.place();
    this.open.set(true);
  }

  protected pick(v: Ym): void {
    this.open.set(false);
    if (v !== this.value()) this.valueChange.emit(v);
  }

  /** Panneau sous le déclencheur (au-dessus s'il manque de place), en position fixe pour ne pas être coupé. */
  private place(): void {
    const r = this.triggerRef()?.nativeElement.getBoundingClientRect();
    if (!r) return;
    const h = 260, w = 288;
    const top = r.bottom + 4 + h > window.innerHeight && r.top - 4 - h > 0 ? r.top - 4 - h : r.bottom + 4;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    this.pos.set({ top, left });
  }

  @HostListener('document:mousedown', ['$event'])
  protected onDocDown(e: MouseEvent): void {
    if (!this.open()) return;
    const t = e.target as Node;
    if (this.triggerRef()?.nativeElement.contains(t) || this.panelRef()?.nativeElement.contains(t)) return;
    this.open.set(false);
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void { this.open.set(false); }

  @HostListener('window:resize')
  protected onViewportChange(): void { if (this.open()) this.place(); }

  constructor() {
    // Panneau déplacé sous <body> (comme le calendrier de la lib) : dans une pop-up de la lib, le
    // transform de son panneau fausserait la position fixe. Angular le retire ensuite lui-même (node.remove()).
    effect(() => {
      const el = this.panelRef()?.nativeElement;
      if (el && el.parentElement !== document.body) document.body.appendChild(el);
    });
    // Défilement de n'importe quel conteneur (phase de capture) : le panneau fixe suit le déclencheur.
    const onScroll = () => this.onViewportChange();
    document.addEventListener('scroll', onScroll, true);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('scroll', onScroll, true));
  }
}
