import { Directive, ElementRef, NgZone, OnDestroy, OnInit, inject } from '@angular/core';

/**
 * Icônes propres au front facturation, absentes de Material Symbols.
 *
 * Les composants de la lib (`daf-side-nav`, `daf-card`…) n'affichent une icône que par son
 * nom, dans un `<span class="material-symbols-outlined">`. Pour une icône que la police n'a
 * pas, on donne à l'entrée un nom réservé (clé de {@link CUSTOM_ICONS}) et cette directive,
 * posée sur un conteneur, dessine le SVG à la place du texte.
 *
 * Le SVG est appliqué en masque sur un fond `currentColor` : il prend la couleur que la
 * lib donne au span (actif, survol, ton de la carte) et sa taille (`1em`), comme une icône
 * de la police. Le texte reste dans le DOM mais invisible (`-webkit-text-fill-color`), ce
 * qui ne touche pas à `color`.
 *
 * Tout passe par des styles en ligne : rien ne dépend de la feuille de style chargée
 * (le front tourne dans le shell, en remote).
 */
const svg = (body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" `
    + `stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
  )}")`;

export const CUSTOM_ICONS: Record<string, string> = {
  // Trésorerie : une maison surmontée d'une pièce $.
  fact_treasury_house: svg(
    // Pièce
    '<circle cx="12" cy="6" r="4.2" stroke-width="1.6"/>'
    + '<path d="M12 3.6v4.8" stroke-width="1.2"/>'
    + '<path d="M13.5 4.75c-.35-.4-.85-.6-1.5-.6-.85 0-1.45.42-1.45 1.02 0 1.4 2.95.55 2.95 1.95 0 .62-.62 1.03-1.5 1.03-.65 0-1.2-.25-1.5-.65" stroke-width="1.2"/>'
    // Toit, interrompu par la pièce
    + '<path d="M2.5 13.2 7.6 9.4M16.4 9.4l5.1 3.8" stroke-width="1.6"/>'
    // Murs
    + '<path d="M5 11.8V21h14v-9.2" stroke-width="1.6"/>'
    // Porte
    + '<path d="M8.5 21v-4.8h3V21" stroke-width="1.6"/>'
    // Fenêtre
    + '<rect x="14" y="15" width="3" height="2.6" stroke-width="1.4"/>',
  ),
};

const ICON_SELECTOR = '.material-symbols-outlined';
const MARK = 'factCustomIcon';

@Directive({ selector: '[factCustomIcons]', standalone: true })
export class CustomIconsDirective implements OnInit, OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly zone = inject(NgZone);
  private observer?: MutationObserver;

  ngOnInit(): void {
    // Hors zone : le scan ne change rien qu'Angular doive détecter.
    this.zone.runOutsideAngular(() => {
      this.scan();
      this.observer = new MutationObserver(() => this.scan());
      this.observer.observe(this.host.nativeElement, { childList: true, subtree: true, characterData: true });
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  private scan(): void {
    const root = this.host.nativeElement as HTMLElement;
    root.querySelectorAll<HTMLElement>(ICON_SELECTOR).forEach(el => {
      const name = (el.textContent ?? '').trim();
      const mask = CUSTOM_ICONS[name];
      if (mask) {
        if (el.dataset[MARK] !== name) this.apply(el, name, mask);
      } else if (el.dataset[MARK]) {
        this.clear(el);   // span réutilisé pour une icône ordinaire
      }
    });
  }

  private apply(el: HTMLElement, name: string, mask: string): void {
    el.dataset[MARK] = name;
    const s = el.style;
    s.setProperty('display', 'inline-block');
    s.setProperty('width', '1em');
    s.setProperty('height', '1em');
    s.setProperty('overflow', 'hidden');
    s.setProperty('flex-shrink', '0');
    s.setProperty('-webkit-text-fill-color', 'transparent');
    s.setProperty('background-color', 'currentColor');
    for (const p of ['mask', '-webkit-mask']) {
      s.setProperty(`${p}-image`, mask);
      s.setProperty(`${p}-repeat`, 'no-repeat');
      s.setProperty(`${p}-position`, 'center');
      s.setProperty(`${p}-size`, '100% 100%');
    }
  }

  private clear(el: HTMLElement): void {
    delete el.dataset[MARK];
    const s = el.style;
    for (const p of ['display', 'width', 'height', 'overflow', 'flex-shrink', '-webkit-text-fill-color', 'background-color']) {
      s.removeProperty(p);
    }
    for (const p of ['mask', '-webkit-mask']) {
      for (const k of ['image', 'repeat', 'position', 'size']) s.removeProperty(`${p}-${k}`);
    }
  }
}
