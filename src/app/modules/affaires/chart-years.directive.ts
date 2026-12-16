import { AfterViewInit, Directive, ElementRef, OnDestroy, effect, inject, input } from '@angular/core';

/**
 * Année centrée sous ses mois, sur l'axe de `daf-bar-chart` (demande du 2026-12-16).
 *
 * La lib n'écrit qu'un libellé par barre ; on ne peut pas y faire courir « 2026 » sous douze
 * mois. La directive, posée sur le conteneur du graphique, mesure les libellés de l'axe à
 * l'écran et pose, pour chaque suite de mois de la même année, l'année au milieu de cette
 * suite, sur la seconde ligne des libellés (laissée vide : voir bucketShortLabel). Elle se
 * redessine quand le graphique change ou que sa largeur change.
 *
 * `appChartYears` : l'année de chaque barre, dans l'ordre des barres (null = pas d'année à
 * écrire, ex. trimestres qui la portent déjà). Rien n'est dessiné si le nombre ne correspond pas.
 */
@Directive({ selector: '[appChartYears]', standalone: true })
export class ChartYearsDirective implements AfterViewInit, OnDestroy {
  readonly years = input<(string | null)[]>([], { alias: 'appChartYears' });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private layer: HTMLElement | null = null;
  private resize?: ResizeObserver;
  private mutation?: MutationObserver;
  private frame = 0;

  constructor() {
    effect(() => { this.years(); this.schedule(); });
  }

  ngAfterViewInit(): void {
    if (getComputedStyle(this.host).position === 'static') this.host.style.position = 'relative';
    this.layer = document.createElement('div');
    this.layer.setAttribute('aria-hidden', 'true');
    Object.assign(this.layer.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    this.host.appendChild(this.layer);

    this.resize = new ResizeObserver(() => this.schedule());
    this.resize.observe(this.host);
    // Le graphique seul (pas la couche des années, sinon chaque dessin en relancerait un).
    const chart = this.host.firstElementChild;
    if (chart && chart !== this.layer) {
      this.mutation = new MutationObserver(() => this.schedule());
      this.mutation.observe(chart, { childList: true, subtree: true, characterData: true });
    }
    this.schedule();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
    this.resize?.disconnect();
    this.mutation?.disconnect();
    this.layer?.remove();
  }

  private schedule(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    const layer = this.layer;
    if (!layer) return;
    layer.replaceChildren();
    const years = this.years();
    const labels = Array.from(this.host.querySelectorAll<HTMLElement>('div[role="img"] + div[aria-hidden="true"] > span'));
    if (!labels.length || labels.length !== years.length) return;

    const box = this.host.getBoundingClientRect();
    let start = 0;
    for (let i = 1; i <= years.length; i++) {
      if (i < years.length && years[i] === years[start]) continue;
      const year = years[start];
      if (year) {
        const first = labels[start].getBoundingClientRect();
        const last = labels[i - 1].getBoundingClientRect();
        const style = getComputedStyle(labels[start]);
        const line = parseFloat(style.lineHeight) || first.height / 2;
        const tag = document.createElement('span');
        tag.textContent = year;
        tag.className = labels[start].className;
        Object.assign(tag.style, {
          position: 'absolute', whiteSpace: 'nowrap', transform: 'translateX(-50%)', flex: 'none', maxWidth: 'none',
          left: `${(first.left + last.right) / 2 - box.left}px`,
          top: `${first.bottom - box.top - line}px`,
          lineHeight: `${line}px`,
        });
        layer.appendChild(tag);
      }
      start = i;
    }
  }
}
