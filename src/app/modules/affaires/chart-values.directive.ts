import { AfterViewInit, Directive, ElementRef, OnDestroy, effect, inject, input } from '@angular/core';

/** Un montant à écrire au-dessus d'une barre d'un groupe : son texte et sa couleur. */
export interface ChartValueLabel { text: string; color: string; value: number; }

/**
 * Montants du graphique combiné (barres groupées de `daf-bar-chart`), demande du 2026-12-16 :
 * - chaque montant prend la couleur de sa barre ;
 * - il s'écrit au-dessus de sa barre ;
 * - quand les montants d'un même mois se chevauchent, ils s'empilent au-dessus du groupe, du
 *   plus grand en haut au plus petit en bas (demande du 2026-12-16).
 *
 * La lib n'a pas ces réglages : la page coupe ses montants (`showValues: false`) et cette
 * directive, posée sur le conteneur du graphique, mesure les barres à l'écran et dessine les
 * montants dans une couche par-dessus. Redessinée quand le graphique change (après ses
 * transitions de hauteur) ou que sa largeur change.
 *
 * `appChartValues` : par barre, ses montants dans l'ordre des séries (texte vide = rien à écrire) ;
 * null = rien à dessiner (graphiques non combinés, qui gardent les montants de la lib).
 */
@Directive({ selector: '[appChartValues]', standalone: true })
export class ChartValuesDirective implements AfterViewInit, OnDestroy {
  readonly values = input<ChartValueLabel[][] | null>(null, { alias: 'appChartValues' });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private layer: HTMLElement | null = null;
  private resize?: ResizeObserver;
  /** Les barres elles-mêmes : leur largeur ou leur hauteur peut changer sans que le conteneur
   *  change de taille (axe qui s'élargit, mise en page qui se recale) — les montants suivent. */
  private inner?: ResizeObserver;
  private watched: Element[] = [];
  private frame = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private canvas: CanvasRenderingContext2D | null = null;
  /** Fenêtre redimensionnée, panneau latéral ouvert / fermé : la mise en page se recale par
   *  étapes (animations) — on redessine tout de suite puis une fois qu'elle est posée. */
  private readonly onWindowResize = () => this.schedule(true);
  private settle: ReturnType<typeof setTimeout> | undefined;
  /** Contrôle périodique : redessine seulement si une barre a vraiment bougé dans la mise en page. */
  private poll: ReturnType<typeof setInterval> | undefined;
  private drawnSig = '';

  /** Texte des montants : celui des libellés de la lib (text-label-sm, semi-gras). */
  private static readonly FONT_PX = 8;
  private static readonly LINE_PX = 10;
  private static readonly GAP_PX = 4;

  constructor() {
    // Nouvelles données : dessin tout de suite, puis après la transition de hauteur des barres.
    effect(() => { this.values(); this.schedule(true); });
  }

  ngAfterViewInit(): void {
    if (getComputedStyle(this.host).position === 'static') this.host.style.position = 'relative';
    this.layer = document.createElement('div');
    this.layer.setAttribute('aria-hidden', 'true');
    Object.assign(this.layer.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '15' });
    this.host.appendChild(this.layer);

    this.resize = new ResizeObserver(() => this.schedule(true));
    this.resize.observe(this.host);
    // Pas d'observation des changements de classe / style ni des fins de transition du graphique :
    // le survol d'une barre en déclenche (surbrillance, infobulle, léger déplacement de la barre)
    // et un dessin pris à ce moment-là décalait les montants (demande du 2026-12-16). Les données
    // passent par l'entrée appChartValues, la mise en page par les ResizeObserver et la fenêtre.
    window.addEventListener('resize', this.onWindowResize);
    this.poll = setInterval(() => {
      const fills = Array.from(this.host.querySelectorAll<HTMLElement>('div[role="img"] [style*="height"]'));
      if (this.signature(fills) !== this.drawnSig) this.draw();
    }, 400);
    this.schedule();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.resize?.disconnect();
    this.inner?.disconnect();

    window.removeEventListener('resize', this.onWindowResize);
    clearTimeout(this.settle);
    clearInterval(this.poll);
    this.layer?.remove();
  }

  /** Dessin à la prochaine image ; après un changement du graphique, encore une fois une fois
   *  ses transitions (300 ms dans la lib) terminées, au cas où transitionend ne viendrait pas. */
  private schedule(afterTransition = false): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
    if (afterTransition) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.draw(), 380);
      clearTimeout(this.settle);
      this.settle = setTimeout(() => this.draw(), 900);
    }
  }

  /**
   * Position d'un élément dans le conteneur d'après la mise en page (offsetLeft / offsetTop),
   * pas d'après l'écran : les animations — entrée en glissement du graphique, survol d'une
   * barre — n'y changent rien, donc les montants ne se décalent plus (demande du 2026-12-16).
   */
  private layout(el: HTMLElement): { left: number; right: number; top: number; bottom: number } {
    let left = 0, top = 0;
    let cur: HTMLElement | null = el;
    while (cur && cur !== this.host) {
      left += cur.offsetLeft; top += cur.offsetTop;
      const parent = cur.offsetParent as HTMLElement | null;
      if (parent && parent !== this.host && !this.host.contains(parent)) {
        // Parent positionné hors du conteneur : repli sur l'écran.
        const r = el.getBoundingClientRect(), h = this.host.getBoundingClientRect();
        return { left: r.left - h.left, right: r.right - h.left, top: r.top - h.top, bottom: r.bottom - h.top };
      }
      cur = parent;
    }
    return { left, right: left + el.offsetWidth, top, bottom: top + el.offsetHeight };
  }

  private signature(els: HTMLElement[]): string {
    return this.host.clientWidth + '|' + els.map(e => {
      const r = this.layout(e);
      return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right - r.left)}`;
    }).join(';');
  }

  private textWidth(text: string): number {
    if (!this.canvas) this.canvas = document.createElement('canvas').getContext('2d');
    if (!this.canvas) return text.length * 6.5;
    this.canvas.font = `400 ${ChartValuesDirective.FONT_PX}px ${getComputedStyle(this.host).fontFamily}`;
    return this.canvas.measureText(text).width;
  }

  private draw(): void {
    const layer = this.layer;
    if (!layer) return;
    layer.replaceChildren();
    const values = this.values();
    if (!values?.length) return;
    const bars = Array.from(this.host.querySelectorAll<HTMLElement>('div[role="img"] [class*="group/bar"]'));
    if (bars.length !== values.length) return;

    const box = { width: this.host.clientWidth };
    const { LINE_PX, GAP_PX } = ChartValuesDirective;

    type Rect = { left: number; right: number; top: number; bottom: number };
    const rel = (el: Element): Rect => this.layout(el as HTMLElement);
    const hits = (x: Rect, y: Rect) => x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom;

    // Toutes les barres du graphique (tous les mois) et les montants déjà posés : un montant ne
    // doit couvrir ni une barre — même d'un autre mois — ni un autre montant (demande du 2026-12-16).
    // Barre groupée : une colonne par série (span.relative.flex-1, remplissage = 1er enfant).
    // Barre simple ou empilée (vues WIP / Facturation / Paiements) : la barre elle-même, et ses
    // segments sont les éléments à hauteur en style inline.
    const groups = bars.map(bar => {
      const cols = Array.from(bar.querySelectorAll<HTMLElement>('span.relative.flex-1'));
      return cols.length ? cols : [bar];
    });
    const fillOf = (col: HTMLElement): HTMLElement[] => {
      if (col.matches('span.relative.flex-1')) return [(col.firstElementChild as HTMLElement | null) ?? col];
      const segs = Array.from(col.querySelectorAll<HTMLElement>('[style*="height"]'))
        .filter(el => el.offsetHeight > 0);
      return segs.length ? segs : [col];
    };
    const fillEls = groups.flat().flatMap(fillOf);
    this.watch([...bars, ...fillEls]);
    this.drawnSig = this.signature(fillEls);
    const fills: Rect[] = fillEls.map(rel);
    const texts: Rect[] = [];
    const free = (r: Rect) => !fills.some(fl => hits(r, fl)) && !texts.some(t => hits(r, t));
    // Jamais coupé par le bord du graphique (premier / dernier mois) : recentré vers l'intérieur.
    const clampX = (cx: number, text: string) => {
      const half = this.textWidth(text) / 2 + 2;
      return Math.min(Math.max(cx, half), box.width - half);
    };
    const textRect = (cx: number, w: number, bottom: number): Rect =>
      ({ left: cx - w / 2 - 1, right: cx + w / 2 + 1, top: bottom - LINE_PX, bottom });

    groups.forEach((cols, b) => {
      const all = values[b] ?? [];
      const items = all.filter(l => !!l?.text);
      if (!items.length) return;

      type Placed = { label: ChartValueLabel; cx: number; top: number; w: number };
      const placed: Placed[] = [];
      if (cols.length === all.length) {
        // Une colonne par montant (graphique combiné) : chacun sur SA barre, même si les
        // autres séries du mois sont vides (sinon il glissait au centre du groupe).
        cols.forEach((col, i) => {
          const label = all[i];
          if (!label?.text) return;
          const c = rel(col);
          const top = Math.min(...fillOf(col).map(el => rel(el).top));
          placed.push({ label, cx: clampX((c.left + c.right) / 2, label.text), top, w: this.textWidth(label.text) });
        });
      } else {
        // Plusieurs montants pour une seule barre empilée : tous au-dessus de la barre.
        const c = rel(bars[b]);
        const top = Math.min(...cols.flatMap(fillOf).map(el => rel(el).top));
        items.forEach(label => placed.push({ label, cx: clampX((c.left + c.right) / 2, label.text), top, w: this.textWidth(label.text) }));
      }
      if (!placed.length) return;

      // 1) Chaque montant juste au-dessus de sa barre, si aucun ne touche une barre ou un montant.
      const own = placed.map(p => textRect(p.cx, p.w, p.top - GAP_PX));
      const ownOk = own.every((r, i) => free(r) && own.every((q, j) => j === i || !hits(r, q)));
      if (ownOk) {
        placed.forEach((p, i) => { this.write(layer, p.label, p.cx, p.top - GAP_PX); texts.push(own[i]); });
        return;
      }

      // 2) Sinon empilés au-dessus du groupe, le plus grand en haut, remontés jusqu'à un espace
      //    blanc : au-dessus de toute barre (même d'un mois voisin) et de tout montant qu'ils couvriraient.
      const first = rel(cols[0]), last = rel(cols[cols.length - 1]);
      const w = Math.max(...placed.map(p => p.w));
      const cx = Math.min(Math.max((first.left + last.right) / 2, w / 2 + 2), box.width - w / 2 - 2);
      const height = placed.length * LINE_PX;
      let bottom = Math.min(...placed.map(p => p.top)) - GAP_PX;
      for (let guard = 0; guard < 50; guard++) {
        const stack: Rect = { left: cx - w / 2 - 1, right: cx + w / 2 + 1, top: bottom - height, bottom };
        const blockers = [...fills, ...texts].filter(r => hits(stack, r));
        if (!blockers.length) break;
        bottom = Math.min(...blockers.map(r => r.top)) - GAP_PX;
      }
      for (const p of [...placed].sort((x, y) => x.label.value - y.label.value)) {
        this.write(layer, p.label, cx, bottom);
        texts.push(textRect(cx, p.w, bottom));
        bottom -= LINE_PX;
      }
    });
  }

  /** Observe ces éléments s'ils ont changé (une observation neuve se déclenche une fois : ne
   *  la refaire que pour d'autres éléments, sinon chaque dessin en relancerait un). */
  private watch(els: Element[]): void {
    if (els.length === this.watched.length && els.every((e, i) => e === this.watched[i])) return;
    this.inner?.disconnect();
    this.inner ??= new ResizeObserver(() => this.schedule());
    els.forEach(e => this.inner!.observe(e));
    this.watched = els;
  }

  /** Un montant centré sur `cx`, posé sur la ligne `bottom` (coordonnées du conteneur). */
  private write(layer: HTMLElement, label: ChartValueLabel, cx: number, bottom: number): void {
    const tag = document.createElement('span');
    tag.textContent = label.text;
    Object.assign(tag.style, {
      position: 'absolute', left: `${cx}px`, top: `${bottom - ChartValuesDirective.LINE_PX}px`,
      transform: 'translateX(-50%)', whiteSpace: 'nowrap',
      fontSize: `${ChartValuesDirective.FONT_PX}px`, lineHeight: `${ChartValuesDirective.LINE_PX}px`,
      fontWeight: '400', fontFamily: 'inherit', letterSpacing: 'normal', color: label.color,
    });
    layer.appendChild(tag);
  }
}
