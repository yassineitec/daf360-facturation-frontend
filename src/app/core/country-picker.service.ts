import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Observable, catchError, finalize, of } from 'rxjs';
import {
  CountryActions,
  type CountryOption,
  selectSelectedCountryId,
  selectSelectedCountryIds,
} from '@khalilrebhiitec/daf360';
import { environment } from '../../environments/environment';

/** GET /api/hr/ref/pays/header — une ligne par pays du sélecteur (périmètre du rôle). */
interface HeaderPaysResponse {
  id: number;
  labelFr: string | null;
  labelEn: string | null;
  isoCode: string | null;
}

/**
 * Le sélecteur de pays du bas de la barre latérale Finance (`daf-country-picker`, lib 5.19.0).
 *
 * Même source et même store que le shell et le RH : les ids sont ceux de la table `pays` du
 * RH (c'est ce que porte le store), la traduction vers l'id finance reste faite par
 * `HeaderPaysService`. Le shell mémorise le choix et écarte les pays qui ne sont plus permis ;
 * ce service ne fait que fournir la liste et relayer les coches.
 */
@Injectable({ providedIn: 'root' })
export class CountryPickerService {
  private readonly http = inject(HttpClient);
  private readonly store = inject(Store);
  private readonly translate = inject(TranslateService);

  private readonly raw = signal<HeaderPaysResponse[]>([]);
  private requested = false;

  /**
   * Liste en cours de chargement : le `daf-country-picker` (lib 5.23.0) garde alors sa place
   * avec une ligne grise, au lieu d'apparaître d'un coup et de faire sauter le bas de la barre.
   */
  private readonly _loading = signal(false);
  readonly loading = this._loading.asReadonly();

  /** Le choix tel que le store le garde (partagé avec le shell, gardé d'une page à l'autre). */
  private readonly storedCountry = this.store.selectSignal(selectSelectedCountryId);
  private readonly storedCountries = this.store.selectSignal(selectSelectedCountryIds);

  /**
   * Pays « utilisés » par la page ouverte (codes ISO) — `null` = pas de restriction, le
   * sélecteur propose tout le périmètre du rôle. Une page liste (Affaires…) la pose à
   * l'ouverture avec `restrictTo` et la retire en partant avec `clearRestriction`.
   */
  private readonly usedSource = signal<UsedPays | null>(null);
  /** Jeton de la page qui a posé la restriction : une page qui part ne retire pas celle de la suivante. */
  private restrictionOwner: object | null = null;

  /**
   * Les pays utilisés en codes ISO. Les ids RH (missions, avances…) et finance (dépenses…)
   * sont traduits par les catalogues : tant qu'ils ne sont pas arrivés, un id reste non
   * résolu (le sélecteur garde alors sa liste complète, voir `restricted`).
   */
  private readonly usedIsos = computed<ReadonlySet<string> | null>(() => {
    const src = this.usedSource();
    if (!src) return null;
    const out = new Set<string>();
    const add = (iso: string | null | undefined) => { const n = normalizeIso(iso); if (n) out.add(n); };
    (src.isos ?? []).forEach(add);
    if (src.rhIds?.length) {
      const isoById = new Map(this.rhCatalog().map(p => [String(p.id), p.isoCode] as const));
      src.rhIds.forEach(id => add(isoById.get(String(id))));
    }
    if (src.financeIds?.length) {
      const isoById = new Map(this.financeCatalog().map(p => [String(p.id), p.isoCode] as const));
      src.financeIds.forEach(id => add(isoById.get(String(id))));
    }
    return out;
  });

  restrictTo(owner: object, used: readonly string[] | UsedPays): void {
    this.restrictionOwner = owner;
    this.usedSource.set(Array.isArray(used) ? { isos: used as string[] } : used as UsedPays);
    this.loadCatalog();
  }

  /**
   * Raccourci pour une page liste : restreint le sélecteur aux pays renvoyés par `used$`
   * (codes ISO, ou ids RH / finance) tant que la page vit (`destroyRef`), puis rend la liste
   * complète. Une réponse arrivée après la sortie de la page est ignorée ; une erreur laisse
   * la liste complète.
   */
  restrictWhileAlive(owner: object, used$: Observable<string[] | UsedPays>, destroyRef: DestroyRef): void {
    destroyRef.onDestroy(() => this.clearRestriction(owner));
    used$.pipe(takeUntilDestroyed(destroyRef)).subscribe({
      next: used => this.restrictTo(owner, used ?? []),
      error: () => this.clearRestriction(owner),
    });
  }

  /** Pays utilisés d'une page servie par `/api/fact/ref/pays-utilises/{source}` : codes ISO, ou `{ isos, rhIds }`. */
  usedPays(source: UsedPaysSource): Observable<string[] | UsedPays> {
    return this.http.get<string[] | UsedPays>(`${environment.factApiUrl}/api/fact/ref/pays-utilises/${source}`);
  }

  /**
   * Catalogue complet des pays, pour une page restreinte : la liste de la barre (`/header`)
   * ne contient, pour un rôle « Tous les pays », que les pays qui ont des collaborateurs RH —
   * une entité qui n'a que des affaires (France…) n'y figure pas. Les ids du store sont des
   * ids RH : `/api/hr/ref/pays` les donne (avec l'ISO) ; les libellés anglais viennent de
   * `pays_ref` finance. Le périmètre du rôle est déjà appliqué par l'endpoint « pays-utilises ».
   */
  private readonly rhCatalog = signal<RhPays[]>([]);
  private readonly financeCatalog = signal<FinancePays[]>([]);
  private catalogRequested = false;

  private loadCatalog(): void {
    if (this.catalogRequested) return;
    this.catalogRequested = true;
    this.http.get<RhPays[]>(`${environment.hrApiUrl}/api/hr/ref/pays`)
      .pipe(catchError(() => of<RhPays[]>([])))
      .subscribe(list => this.rhCatalog.set(list ?? []));
    this.http.get<FinancePays[]>(`${environment.factApiUrl}/api/fact/ref/pays`)
      .pipe(catchError(() => of<FinancePays[]>([])))
      .subscribe(list => this.financeCatalog.set(list ?? []));
  }

  clearRestriction(owner: object): void {
    if (this.restrictionOwner !== owner) return;
    this.restrictionOwner = null;
    this.usedSource.set(null);
  }

  /**
   * Le choix EFFECTIF : celui du store, réduit aux pays que la page propose. Un pays coché
   * ailleurs mais sans donnée ici est ignoré (et s'il n'en reste aucun : « Tous les pays »),
   * sans toucher au store — en revenant sur une page qui l'a, il est de nouveau coché.
   */
  /** Restriction active ET pays résolus (sinon on garde le comportement normal). */
  private readonly restricted = computed(() => !!this.usedIsos() && this.countries().length > 0);

  readonly activeCountries = computed<readonly (number | string)[]>(() => {
    const stored = this.storedCountries();
    if (!this.restricted()) return stored;
    const visible = new Set(this.countries().map(c => String(c.id)));
    return stored.filter(id => visible.has(String(id)));
  });

  readonly activeCountry = computed<number | string | null>(() => {
    if (!this.restricted()) return this.storedCountry();
    const ids = this.activeCountries();
    return ids.length === 1 ? ids[0] : null;
  });

  /** Pays proposés, libellés dans la langue courante. Vide = sélecteur masqué. */
  readonly countries = computed<CountryOption[]>(() => {
    const en = this.translate.currentLang() === 'en';
    const used = this.usedIsos();
    if (used) return this.usedCountries(used, en);
    return this.raw()
      .filter(p => Number.isInteger(p.id) && p.id > 0)
      .map(p => option(p.id, normalizeIso(p.isoCode), (en && p.labelEn) || p.labelFr || `#${p.id}`));
  });

  /**
   * Page restreinte : exactement les pays qui ont des données, avec l'id RH du store.
   * Ligne de la barre si elle existe (mêmes ids et libellés), sinon le catalogue complet.
   */
  private usedCountries(used: ReadonlySet<string>, en: boolean): CountryOption[] {
    const headerByIso = new Map(this.raw().map(p => [normalizeIso(p.isoCode), p] as const));
    const rhByIso = new Map(this.rhCatalog().map(p => [normalizeIso(p.isoCode), p] as const));
    const finByIso = new Map(this.financeCatalog().map(p => [normalizeIso(p.isoCode), p] as const));
    const out: CountryOption[] = [];
    for (const iso of used) {
      const header = headerByIso.get(iso);
      const rh = rhByIso.get(iso);
      const id = header?.id ?? rh?.id;
      if (!id || !Number.isInteger(id) || id <= 0) continue;   // pas d'id RH : ne peut pas aller dans le store
      const fin = finByIso.get(iso);
      const label = (en && (header?.labelEn || fin?.englishLabel))
        || header?.labelFr || fin?.frenchLabel || rh?.frenchLabel || iso;
      out.push(option(id, iso, label));
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }

  /**
   * Plusieurs pays cochables dès qu'il y a un choix à faire, comme dans le shell. Sur une
   * page restreinte, toujours : « Tous les pays » doit rester proposé même avec un seul pays
   * (sinon un drapeau unique s'affiche alors que la liste montre tous les pays).
   */
  readonly multiCountry = computed(() =>
    this.restricted() ? true : this.countries().length > 1);

  readonly allCountriesLabel = computed<string | undefined>(() => {
    this.translate.currentLang();
    if (!this.multiCountry()) return undefined;
    const key = 'AFFAIRES.LIST.FILTER_ALL_PAYS';
    const label = this.translate.instant(key);
    return label && label !== key ? label : 'Tous les pays';
  });

  load(): void {
    if (this.requested) return;
    this.requested = true;
    this._loading.set(true);
    this.http
      .get<HeaderPaysResponse[]>(`${environment.hrApiUrl}/api/hr/ref/pays/header`, { withCredentials: true })
      .pipe(
        catchError(() => of<HeaderPaysResponse[]>([])),
        finalize(() => this._loading.set(false)),
      )
      .subscribe(list => this.raw.set(list ?? []));
  }

  onCountryChange(country: CountryOption | null): void {
    this.select(country ? [country.id] : []);
  }

  onCountriesChange(countries: CountryOption[]): void {
    this.select(countries.map(c => c.id));
  }

  private select(ids: readonly (number | string)[]): void {
    this.store.dispatch(CountryActions.selectCountries({ countryIds: ids }));
  }
}

/** GET /api/hr/ref/pays — catalogue complet RH (id RH + ISO). */
interface RhPays { id: number; isoCode: string | null; frenchLabel: string | null; }
/** GET /api/fact/ref/pays — libellés FR/EN de `pays_ref`. */
interface FinancePays { id: number; isoCode: string | null; frenchLabel: string | null; englishLabel?: string | null; }

function option(id: number, iso: string | null, label: string): CountryOption {
  return {
    id,
    label,
    code: iso ?? undefined,
    flagClass: iso ? `fi fi-${iso.toLowerCase()}` : undefined,
  };
}

/** 'TN' → 'TN' ; tout ce qui n'est pas 2 lettres est écarté (pas de classe fi-xxx cassée). */
function normalizeIso(code: string | null | undefined): string | null {
  const c = (code ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : null;
}

/** Pages servies par `/api/fact/ref/pays-utilises/{source}`. */
export type UsedPaysSource =
  | 'home' | 'invoices' | 'billing-approval' | 'recouvrement' | 'reconciliation'
  | 'costs' | 'employee-costs' | 'rate-computations' | 'suppliers' | 'subcontracting';

/**
 * Pays utilisés par une page, sous la forme qu'elle a sous la main : codes ISO (endpoints
 * « pays-utilises »), ids RH (missions, avances, coûts de recrutement) ou ids finance
 * (`pays_ref`, factures fournisseurs…).
 */
export interface UsedPays {
  isos?: readonly string[];
  rhIds?: readonly (number | null | undefined)[];
  financeIds?: readonly (number | null | undefined)[];
}
