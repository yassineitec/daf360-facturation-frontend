import { Component, Injector, computed, inject, signal } from '@angular/core';
import { Router, NavigationEnd, RouterOutlet, ActivatedRoute } from '@angular/router';
import { filter, map } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, CountryPickerComponent, RadialMenuComponent, SideNavComponent } from '@khalilrebhiitec/daf360';
import { CountryPickerService } from '../core/country-picker.service';
import type { NavItem, RadialMenuConfig, RadialMenuItem, SideNavConfig } from '@khalilrebhiitec/daf360';
import { UserStore } from '../core/user.store';
import { SideNavActionService } from '../core/side-nav-action.service';
import {
  FINANCE_MODULES, activeNavRoute, isNavigableRoute, routePermissions,
} from '../modules/finance-modules';
import type { FinanceModuleDef } from '../modules/finance-modules';
import { CustomIconsDirective } from '../shared/custom-icons.directive';
import { CurrencyDisplayService, SUPPORTED_CURRENCIES } from '../core/currency-display.service';
import { HelpCenterComponent } from '../shared/guide/help-center.component';
import { HelpChatComponent } from '../shared/guide/help-chat.component';
// 1–3 characters drawn in the circle — the radial menu shows `glyph` when there is no
// `icon`. Shared with the sidebar's currency row.
import { CURRENCY_GLYPHS, CurrencySwitchComponent } from './currency-switch.component';
import { RecouvrementBellComponent } from '../modules/payments/recouvrement-notifications/recouvrement-bell.component';

@Component({
  selector: 'app-fact-shell',
  standalone: true,
  imports: [RouterOutlet, SideNavComponent, CountryPickerComponent, RadialMenuComponent, HelpCenterComponent, HelpChatComponent, CurrencySwitchComponent, TranslatePipe, ButtonComponent, CustomIconsDirective, RecouvrementBellComponent],
  templateUrl: './fact-shell.component.html',
  styleUrl: './fact-shell.component.scss',
})
export class FactShellComponent {
  private readonly userStore      = inject(UserStore);
  private readonly router         = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly injector       = inject(Injector);
  private readonly translate      = inject(TranslateService);
  private readonly currencySvc    = inject(CurrencyDisplayService);
  /** Sélecteur de pays du bas de la barre latérale (lib 5.19.0) — chargé dès l'ouverture. */
  readonly countryPicker = (() => { const s = inject(CountryPickerService); s.load(); return s; })();

  /**
   * Libellés du sélecteur de pays, traduits ICI avec le TranslateService ENFANT de la finance
   * (il a les clés `AFFAIRES.*`) — CountryPickerService est `providedIn: 'root'` et reçoit celui
   * du shell, qui ne les a pas : « Tous les pays » et « 2 pays » restaient en français en anglais.
   */
  readonly allCountriesLabel = computed<string | undefined>(() => {
    this.translate.currentLang();
    return this.countryPicker.multiCountry() ? this.translate.instant('AFFAIRES.LIST.FILTER_ALL_PAYS') : undefined;
  });
  /** « 2 pays » / « 2 countries » — la lib a un défaut français (`n => `${n} pays``), sans i18n. */
  readonly severalLabel = computed<(n: number) => string>(() => {
    this.translate.currentLang();
    return (n: number) => this.translate.instant('AFFAIRES.LIST.COUNTRIES_SELECTED', { n });
  });

  // styles.css is injected + awaited by the shell (ensureRemoteStyles) before
  // this route activates — no runtime injection here.

  private readonly rawUrl = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url, injector: this.injector },
  );

  /**
   * `daf-side-nav` allume sur une **égalité stricte** `activeRoute === item.route`, or les
   * routes de nav sont des segments (`affaires`) et l'URL est absolue
   * (`/finance/affaires/3`) : en lui passant l'URL brute, aucune entrée ne s'allumait
   * jamais. C'est le même correctif que `hr-shell`.
   */
  readonly activeRoute = computed(() => activeNavRoute(this.rawUrl() ?? '', FINANCE_MODULES));

  /**
   * TEST — « Nouvelle affaire » dans le bas de la barre latérale, au-dessus de « Tous les
   * pays », seulement sur la liste /finance/affaires (pas sur une fiche ni l'assistant).
   */
  readonly showNewAffaire = computed(() =>
    /\/affaires\/?$/.test((this.rawUrl() ?? '').split(/[?#]/)[0]));

  openNewAffaire(): void {
    this.router.navigate(['affaires', 'new'], { relativeTo: this.activatedRoute });
  }

  /**
   * Les enfants de la route de layout — donc la config réelle des écrans finance. C'est
   * `routeConfig` du composant lui-même : pas d'import de `app.routes`, qui référence ce
   * composant et créerait un cycle.
   */
  private readonly routeChildren = this.activatedRoute.routeConfig?.children ?? [];

  readonly sidebarOpen = signal(false);

  toggleSidebar(): void { this.sidebarOpen.update(v => !v); }
  closeSidebar():  void { this.sidebarOpen.set(false); }

  /** Le libellé de section passe par i18n comme les entrées — il était en dur. */
  readonly sideNavConfig = computed<SideNavConfig>(() => {
    this.translate.currentLang();
    return {
      sectionLabel: this.translate.instant('FACTURATION.layout.SECTION'),
    };
  });

  /**
   * La barre latérale, construite depuis `FINANCE_MODULES` — la même liste que la page
   * d'accueil, donc même ordre et mêmes libellés.
   *
   * Deux filtres, tous deux **dérivés de la config de route**, jamais redéclarés ici :
   *  - `isNavigableRoute` écarte ce qui n'est qu'un `redirectTo`. C'est ce qui garde
   *    « Recouvrement » et « Trésorerie » hors de la barre — elles renverraient sur
   *    l'accueil — tout en les laissant en cartes sur l'accueil. Le jour où leur écran
   *    existera, elles apparaîtront d'elles-mêmes.
   *  - `routePermissions` reprend le `data.permissions` que `permissionGuard` applique
   *    déjà, en « au moins une ». Afficher une entrée qui renvoie ensuite sur
   *    `/forbidden` n'a pas de sens ; et comme la source est la route, la barre ne peut
   *    pas diverger du garde.
   *
   * `translate.currentLang()` est lu pour que les libellés se retraduisent au changement
   * de langue : `instant` n'est pas réactif, et `daf-side-nav` prend des objets `NavItem`,
   * donc le pipe `translate` n'est pas une option.
   */
  readonly navItems = computed<NavItem[]>(() => {
    this.translate.currentLang();

    /**
     * `def.permissions` d'abord : il n'existe que là où {@link routePermissions} ne peut
     * pas répondre — un petit-enfant sous un `loadChildren`, dont la config de route
     * n'est pas encore chargée et pour qui le garde retomberait sur les permissions du
     * parent (voir le champ `permissions` dans `finance-modules`).
     */
    const allowed = (def: FinanceModuleDef) => {
      const perms = def.permissions ?? routePermissions(this.routeChildren, def.route);
      return perms.length === 0 || perms.some(p => this.userStore.hasPermission(p));
    };

    const toNavItem = (def: FinanceModuleDef): NavItem => {
      const children = (def.children ?? [])
        .filter(c => def.sidebar !== false && allowed(c))
        .map(toNavItem);
      return {
        id:    def.id,
        label: this.translate.instant(def.labelKey),
        icon:  def.icon,
        // PAS de route sur un groupe : un parent à enfants ne fait qu'ouvrir sa liste,
        // seuls les enfants changent l'URL. La `route` reste sur le `FinanceModuleDef`
        // parce que la carte d'accueil s'en sert — elle est simplement retirée de
        // l'entrée de barre, où l'écran correspondant est devenu le premier enfant.
        ...(children.length ? {} : { route: def.route }),
        // Omis quand vide : `children: []` ferait quand même de l'entrée un groupe
        // dépliable, avec un chevron qui n'ouvre rien.
        ...(children.length ? { children } : {}),
      };
    };

    return FINANCE_MODULES
      .filter(def => def.sidebar !== false)
      .filter(def => isNavigableRoute(this.routeChildren, def.route))
      .filter(def => allowed(def))
      .map(toNavItem);
  });

  // ── Display-currency picker (daf-radial-menu) ──────────────────────────────
  //
  // The FAB stands in for the current choice, so `active` is the currency in force and
  // the menu only ever reports a click — the service stays the single writer, because
  // it is what persists the choice and what `DisplayCurrencyPipe` reads.

  readonly currentCurrency = this.currencySvc.selectedCurrency;

  /** `currentLang()` is read so the labels re-translate on a language switch. */
  readonly currencyItems = computed<RadialMenuItem[]>(() => {
    this.translate.currentLang();
    return SUPPORTED_CURRENCIES.map(code => ({
      id:    code,
      glyph: CURRENCY_GLYPHS[code],
      label: this.translate.instant(`COMMON.CURRENCY.NAMES.${code}`),
    }));
  });

  readonly currencyMenuConfig = computed<RadialMenuConfig>(() => {
    this.translate.currentLang();
    return {
      label:      this.translate.instant('COMMON.CURRENCY.TITLE'),
      // Every supported currency fits on the arc — no carousel controls.
      maxVisible: SUPPORTED_CURRENCIES.length,
    };
  });

  onCurrencyPick(item: RadialMenuItem): void {
    this.currencySvc.setCurrency(item.id);
  }

  /** The page's create button (« Nouvelle période »…), set by the page itself — see SideNavActionService. */
  readonly navAction = inject(SideNavActionService);

  onNavAction(): void {
    this.closeSidebar();
    this.navAction.click();
  }

  onNavClick(item: NavItem): void {
    // `closeSidebar` sans condition : depuis la lib 4.27.0, un item à enfants n'émet plus
    // `itemClick`, donc un clic sur un groupe ne passe plus par ici et ne referme plus la
    // barre — la liste qu'il vient d'ouvrir reste lisible, sans garde à maintenir.
    this.closeSidebar();
    if (item.route) {
      this.router.navigate([item.route], { relativeTo: this.activatedRoute });
    }
  }
}
