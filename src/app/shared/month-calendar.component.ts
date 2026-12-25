import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';

/** Mois au format `AAAA-MM`. */
type Ym = string;

/** Mois déjà pris (ex. période existante) : non cliquable, point de couleur + infobulle. */
export interface MonthCalendarTaken {
  /** Infobulle de la cellule. */
  title: string;
  /** Classe de couleur du point, écrite en toutes lettres par l'appelant (ex. `bg-primary`). */
  dot: string;
}

interface MonthCell {
  ym: Ym;
  label: string;
  title: string;
  disabled: boolean;
  /** Point de couleur d'un mois pris (`taken`), sinon null. */
  dot: string | null;
  selected: boolean;
  /** Mode plage : extrémités (pleines) et intérieur (teinté). */
  edge: boolean;
  inner: boolean;
  current: boolean;
}

interface YearBlock {
  year: number;
  cells: MonthCell[];
  /** Mode multiple : mois sélectionnables de l'année, pour le clic sur l'année. */
  selectable: Ym[];
  allSelected: boolean;
}

const ym = (y: number, m: number): Ym => `${y}-${String(m).padStart(2, '0')}`;

/**
 * Calendrier de mois : une grille de 12 mois par année, plusieurs années côte à côte,
 * flèches pour changer d'années. La lib (`daf-multi-date-picker`) ne sait choisir que des jours.
 *
 * - `mode="single"` : un clic choisit un mois. `selected` = `[mois]` (ou `[]`) ; la vue
 *   s'ouvre sur l'année de ce mois.
 * - `mode="multiple"` : chaque clic coche / décoche un mois ; un clic sur l'année coche ou
 *   décoche tous ses mois disponibles. `selected` = liste des mois cochés.
 * - `mode="range"` : 1er clic = début, 2e clic = fin (dans n'importe quel ordre), aperçu au
 *   survol entre les deux. `selected` = `[début, fin]`.
 *
 * `available` (liste blanche) et `min` / `max` limitent les mois cliquables. `taken` marque des
 * mois déjà pris : non cliquables, mais lisibles (point + infobulle, pas grisés comme hors bornes).
 */
@Component({
  selector: 'app-month-calendar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <button type="button" class="mc-nav" [disabled]="!canPrev()" (click)="shift(-1)"
                [attr.aria-label]="locale().startsWith('en') ? 'Previous year' : 'Année précédente'">
          <span class="material-symbols-outlined text-[20px]">chevron_left</span>
        </button>
        <div class="flex-1 grid gap-4" [style.grid-template-columns]="'repeat(' + blocks().length + ', minmax(0, 1fr))'">
          @for (b of blocks(); track b.year) {
            <div class="flex justify-center">
              @if (mode() === 'multiple' && b.selectable.length) {
                <button type="button" class="mc-year mc-year--click" (click)="toggleYear(b)"
                        [attr.aria-pressed]="b.allSelected">{{ b.year }}</button>
              } @else {
                <span class="mc-year">{{ b.year }}</span>
              }
            </div>
          }
        </div>
        <button type="button" class="mc-nav" [disabled]="!canNext()" (click)="shift(1)"
                [attr.aria-label]="locale().startsWith('en') ? 'Next year' : 'Année suivante'">
          <span class="material-symbols-outlined text-[20px]">chevron_right</span>
        </button>
      </div>

      <div class="grid gap-4 px-10" [style.grid-template-columns]="'repeat(' + blocks().length + ', minmax(0, 1fr))'"
           (mouseleave)="hover.set(null)">
        @for (b of blocks(); track b.year) {
          <div class="grid grid-cols-4 gap-1.5">
            @for (c of b.cells; track c.ym) {
              <!-- Un mois pris reste survolable (aria-disabled, pas disabled) pour que son infobulle s'affiche. -->
              <button type="button" class="mc-cell"
                      [class.mc-cell--lg]="mode() === 'single'"
                      [class.mc-cell--sel]="c.selected && !c.edge"
                      [class.mc-cell--inner]="c.inner"
                      [class.mc-cell--edge]="c.edge"
                      [class.mc-cell--current]="c.current"
                      [class.mc-cell--taken]="!!c.dot"
                      [disabled]="c.disabled && !c.dot"
                      [attr.aria-disabled]="c.disabled || null"
                      [attr.title]="c.title"
                      [attr.aria-pressed]="c.selected"
                      (mouseenter)="hover.set(c.ym)"
                      (click)="!c.disabled && pick(c.ym)">
                {{ c.label }}
                @if (c.dot) { <span class="mc-dot" [class]="c.dot"></span> }
              </button>
            }
          </div>
        }
      </div>
    </div>
  `,
  styles: [`
    .mc-nav {
      width: 2rem; height: 2rem; border-radius: 9999px; display: inline-flex; align-items: center; justify-content: center;
      color: var(--color-on-surface-variant); transition: background-color .15s;
    }
    .mc-nav:hover:not(:disabled) { background: var(--color-surface-container-high); }
    .mc-nav:disabled { opacity: .3; cursor: default; }
    .mc-year { font-weight: 700; font-size: .875rem; color: var(--color-on-surface); padding: .125rem .625rem; border-radius: 9999px; }
    .mc-year--click { transition: background-color .15s; }
    .mc-year--click:hover { background: var(--color-surface-container-high); }
    .mc-cell {
      height: 2.25rem; border-radius: .625rem; font-size: .8125rem; font-weight: 500;
      color: var(--color-on-surface); border: 1px solid transparent;
      transition: background-color .15s, border-color .15s, color .15s;
    }
    .mc-cell { position: relative; }
    .mc-cell--lg { height: 2.75rem; font-size: .875rem; }
    .mc-cell:hover:not(:disabled):not([aria-disabled]) { background: var(--color-surface-container-high); }
    .mc-cell:disabled { color: var(--color-outline); opacity: .45; cursor: default; }
    .mc-cell--taken {
      background: var(--color-surface-container); color: var(--color-on-surface-variant); cursor: not-allowed;
    }
    .mc-dot { position: absolute; top: .3125rem; right: .3125rem; width: .375rem; height: .375rem; border-radius: 9999px; }
    .mc-cell--current { text-decoration: underline; text-underline-offset: 3px; }
    .mc-cell--sel, .mc-cell--sel:hover:not(:disabled) {
      background: color-mix(in srgb, var(--color-tertiary) 15%, transparent);
      border-color: var(--color-tertiary); color: var(--color-tertiary); font-weight: 700;
    }
    .mc-cell--inner, .mc-cell--inner:hover:not(:disabled) {
      background: color-mix(in srgb, var(--color-tertiary) 15%, transparent); color: var(--color-tertiary); border-radius: .375rem;
    }
    .mc-cell--edge, .mc-cell--edge:hover:not(:disabled) {
      background: var(--color-tertiary); border-color: var(--color-tertiary); color: #fff; font-weight: 700;
    }
  `],
})
export class MonthCalendarComponent {
  readonly mode      = input<'single' | 'multiple' | 'range'>('multiple');
  readonly selected  = input<Ym[]>([]);
  /** Mois déjà pris, non cliquables (voir `MonthCalendarTaken`). */
  readonly taken     = input<Record<Ym, MonthCalendarTaken> | null>(null);
  /** Liste blanche des mois cliquables (ex. mois présents dans un fichier). */
  readonly available = input<Ym[] | null>(null);
  readonly min       = input<Ym | null>(null);
  readonly max       = input<Ym | null>(null);
  /** Nombre d'années affichées côte à côte (réduit à l'étendue disponible si elle est plus courte). */
  readonly years     = input(2);
  readonly locale    = input('fr-FR');

  readonly selectedChange = output<Ym[]>();

  /** Mode plage : début choisi, en attente de la fin. */
  protected readonly anchor = signal<Ym | null>(null);
  protected readonly hover  = signal<Ym | null>(null);
  /** Première année affichée. */
  private readonly startYear = signal(new Date().getFullYear());

  private readonly bounds = computed(() => {
    const av = this.available();
    let lo = this.min(), hi = this.max();
    if (av?.length) {
      const sorted = [...av].sort();
      lo = lo && lo > sorted[0] ? lo : sorted[0];
      hi = hi && hi < sorted[sorted.length - 1] ? hi : sorted[sorted.length - 1];
    }
    return { lo, hi };
  });

  private readonly shownCount = computed(() => {
    const { lo, hi } = this.bounds();
    const n = Math.max(1, this.years());
    if (!lo || !hi) return n;
    return Math.min(n, Number(hi.slice(0, 4)) - Number(lo.slice(0, 4)) + 1);
  });

  protected readonly canPrev = computed(() => {
    const lo = this.bounds().lo;
    return !lo || this.startYear() > Number(lo.slice(0, 4));
  });
  protected readonly canNext = computed(() => {
    const hi = this.bounds().hi;
    return !hi || this.startYear() + this.shownCount() - 1 < Number(hi.slice(0, 4));
  });

  constructor() {
    // Cale la vue sur la dernière année disponible (le cas courant : mois récents).
    // Mode simple : sur l'année du mois choisi, sinon l'année en cours (dans les bornes).
    effect(() => {
      const { lo, hi } = this.bounds();
      const n = this.shownCount();
      if (this.mode() === 'single') {
        const sel = untracked(this.selected)[0];
        let y = sel ? Number(sel.slice(0, 4)) : new Date().getFullYear();
        if (hi) y = Math.min(y, Number(hi.slice(0, 4)) - n + 1);
        if (lo) y = Math.max(y, Number(lo.slice(0, 4)));
        this.startYear.set(y);
        return;
      }
      const end = hi ? Number(hi.slice(0, 4)) : new Date().getFullYear();
      const start = end - n + 1;
      this.startYear.set(lo ? Math.max(start, Number(lo.slice(0, 4))) : start);
      this.anchor.set(null);
    });
  }

  private readonly shortNames = computed(() => {
    const fmt = new Intl.DateTimeFormat(this.locale(), { month: 'short' });
    return Array.from({ length: 12 }, (_, i) => {
      const s = fmt.format(new Date(2000, i, 1)).replace(/\.$/, '');
      return s.charAt(0).toUpperCase() + s.slice(1);
    });
  });
  private readonly longFmt = computed(() => new Intl.DateTimeFormat(this.locale(), { month: 'long', year: 'numeric' }));

  /** Plage effective à colorer : la sélection, ou l'aperçu début → survol pendant le choix. */
  private readonly range = computed<[Ym, Ym] | null>(() => {
    if (this.mode() !== 'range') return null;
    const a = this.anchor();
    if (a) {
      const h = this.hover() ?? a;
      return a <= h ? [a, h] : [h, a];
    }
    const [f, t] = this.selected();
    if (!f || !t) return null;
    return f <= t ? [f, t] : [t, f];
  });

  protected readonly blocks = computed<YearBlock[]>(() => {
    const names = this.shortNames(), long = this.longFmt();
    const av = this.available() ? new Set(this.available()) : null;
    const { lo, hi } = this.bounds();
    const sel = new Set(this.selected());
    const taken = this.taken() ?? {};
    const single = this.mode() === 'single';
    const r = this.range();
    const now = new Date();
    const today = ym(now.getFullYear(), now.getMonth() + 1);

    return Array.from({ length: this.shownCount() }, (_, k) => {
      const year = this.startYear() + k;
      const cells = names.map((label, i) => {
        const v = ym(year, i + 1);
        const tk = taken[v];
        const disabled = !!tk || (av !== null && !av.has(v)) || (!!lo && v < lo) || (!!hi && v > hi);
        const t = long.format(new Date(year, i, 1));
        // Mode simple : le mois choisi est rempli, comme une extrémité de plage.
        const edge = single ? sel.has(v) : !!r && (v === r[0] || v === r[1]);
        const inner = !!r && !edge && v > r[0] && v < r[1];
        const name = t.charAt(0).toUpperCase() + t.slice(1);
        return {
          ym: v, label, title: tk ? `${name} — ${tk.title}` : name, disabled, dot: tk?.dot ?? null,
          selected: r ? edge || inner : sel.has(v), edge, inner, current: v === today,
        };
      });
      const selectable = cells.filter(c => !c.disabled).map(c => c.ym);
      return { year, cells, selectable, allSelected: selectable.length > 0 && selectable.every(v => sel.has(v)) };
    });
  });

  protected shift(delta: number): void {
    this.startYear.update(y => y + delta);
  }

  protected pick(v: Ym): void {
    if (this.mode() === 'single') {
      if (this.selected()[0] !== v) this.selectedChange.emit([v]);
      return;
    }
    if (this.mode() === 'multiple') {
      const cur = this.selected();
      this.selectedChange.emit(cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v].sort());
      return;
    }
    const a = this.anchor();
    if (!a) {
      this.anchor.set(v);
      this.selectedChange.emit([v, v]);
    } else {
      this.anchor.set(null);
      this.selectedChange.emit(a <= v ? [a, v] : [v, a]);
    }
  }

  protected toggleYear(b: YearBlock): void {
    const cur = new Set(this.selected());
    b.selectable.forEach(v => b.allSelected ? cur.delete(v) : cur.add(v));
    this.selectedChange.emit([...cur].sort());
  }
}
