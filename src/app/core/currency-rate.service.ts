import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

/** Quand convertir un montant : sa date (« 2026-03-15 », « 2026-03 », Date) pour un flux, au taux
 *  moyen de ce mois ; 'stock' pour un solde, au taux de fin du mois en cours ; 'stock:2026-03'
 *  (voir {@link stockAt}) pour un solde arrêté à la fin d'un mois donné ; absent = taux moyen du
 *  mois en cours. */
export type FxAt = string | Date | null | undefined;

/** Solde arrêté à la fin du mois de {@code date} (« 2026-03 », « 2026-03-31 ») : taux de fin de ce
 *  mois, comme le P&L pour les créances, dettes et WIP d'une période. */
export function stockAt(date: string): FxAt {
  return `stock:${date.slice(0, 7)}`;
}

/** Réponse de GET /api/fact/fx/display-rates : unités de devise pour 1 EUR. */
interface DisplayRatesResponse {
  month: string;
  rates: Record<string, number>;
  approximate: string[];
  monthEndRates: Record<string, number>;
  monthEndApproximate: string[];
}

/** Taux d'un mois, par type : moyen (flux) et fin de mois (solde). */
interface MonthRates {
  avg: Record<string, number>;
  avgApprox: ReadonlySet<string>;
  end: Record<string, number>;
  endApprox: ReadonlySet<string>;
}

type Kind = 'avg' | 'end';

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function cleanRates(raw: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = { EUR: 1 };
  for (const [code, value] of Object.entries(raw ?? {})) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) out[code.toUpperCase()] = n;
  }
  return out;
}

/**
 * Taux d'affichage de toute l'application, tirés des taux mensuels (Administration → Taux de
 * change), avec les mêmes règles que le P&L et que les conversions faites côté serveur :
 * - un flux (facture, paiement, coût, colonne d'un graphique mensuel) au taux **moyen de son mois** ;
 * - un solde (`'stock'` : budget, backlog, RAF, WIP) au taux **de fin du mois en cours** ;
 * - pour chaque mois : taux gelé si le mois est clôturé dans le P&L, sinon taux du mois, sinon
 *   dernier taux confirmé, sinon taux mensuel le plus proche (signalé « ≈ »).
 *
 * Depuis le 2026-12-07 il n'y a plus de taux de secours : ni l'API publique du navigateur, ni
 * la table de taux écrite en dur, ni les RATE_EUR_* de l'Administration.
 *
 * Un mois pas encore chargé utilise le mois en cours en attendant, signalé « ≈ » ; une devise sans
 * aucun taux est laissée à 1 et signalée « ≈ » : jamais de taux inventé.
 */
@Injectable({ providedIn: 'root' })
export class CurrencyRateService {
  private readonly httpClient = inject(HttpClient);
  private readonly current = currentMonth();

  /** Taux moyens du mois en cours (unités pour 1 EUR). */
  readonly rates = signal<Record<string, number>>({ EUR: 1 });

  /** Taux déjà chargés, par mois « YYYY-MM ». Un signal : la vue se met à jour à l'arrivée. */
  private readonly months = signal<Record<string, MonthRates>>({});
  private readonly requested = new Set<string>();

  constructor() {
    this.ensure(this.current);
  }

  convert(amount: number, from: string, to: string, at?: FxAt): number {
    if (from === to) return amount;
    const { rates } = this.lookup(at);
    const fromRate = rates[from.toUpperCase()] ?? 1;
    const toRate = rates[to.toUpperCase()] ?? 1;
    return (amount / fromRate) * toRate;
  }

  needsFallbackRate(code: string, at?: FxAt): boolean {
    const key = code.toUpperCase();
    if (key === 'EUR') return false;
    const { rates, approx, loaded } = this.lookup(at);
    return !loaded || !(key in rates) || approx.has(key);
  }

  /** Taux à utiliser pour {@code at} ; un mois pas encore reçu retombe sur le mois en cours. */
  private lookup(at: FxAt): { rates: Record<string, number>; approx: ReadonlySet<string>; loaded: boolean } {
    const { month, kind } = this.resolve(at);
    const all = this.months();
    let entry = all[month];
    let loaded = !!entry;
    if (!entry) {
      this.ensure(month);
      entry = all[this.current];
    }
    if (!entry) return { rates: { EUR: 1 }, approx: new Set(), loaded: false };
    return kind === 'end'
      ? { rates: entry.end, approx: entry.endApprox, loaded }
      : { rates: entry.avg, approx: entry.avgApprox, loaded };
  }

  private resolve(at: FxAt): { month: string; kind: Kind } {
    if (at === 'stock') return { month: this.current, kind: 'end' };
    if (typeof at === 'string' && at.startsWith('stock:')) {
      const m = /^stock:(\d{4})-(\d{2})/.exec(at);
      return { month: m ? `${m[1]}-${m[2]}` : this.current, kind: 'end' };
    }
    if (at instanceof Date && !isNaN(at.getTime())) {
      return { month: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`, kind: 'avg' };
    }
    if (typeof at === 'string') {
      const m = /^(\d{4})-(\d{2})/.exec(at);
      if (m) return { month: `${m[1]}-${m[2]}`, kind: 'avg' };
    }
    return { month: this.current, kind: 'avg' };
  }

  /** Charge une seule fois les taux d'un mois. Appelé pendant le rendu : la requête part hors du
   *  cycle en cours, et le signal met la vue à jour à l'arrivée. */
  private ensure(month: string): void {
    if (this.requested.has(month)) return;
    this.requested.add(month);
    queueMicrotask(() => this.httpClient
      .get<DisplayRatesResponse>(`${environment.factApiUrl}/api/fact/fx/display-rates`, { params: { month } })
      .subscribe({
        next: resp => {
          const entry: MonthRates = {
            avg: cleanRates(resp.rates),
            avgApprox: new Set((resp.approximate ?? []).map(c => c.toUpperCase())),
            end: cleanRates(resp.monthEndRates ?? resp.rates),
            endApprox: new Set((resp.monthEndApproximate ?? resp.approximate ?? []).map(c => c.toUpperCase())),
          };
          this.months.update(all => ({ ...all, [month]: entry }));
          if (month === this.current) this.rates.set(entry.avg);
        },
        // Pas de nouvel essai automatique : la vue redemande les taux à chaque rendu, un échec
        // relancé ici bouclerait. Le mois reste sur le mois en cours, signalé « ≈ ».
        error: () => {
          console.warn(`[CurrencyRateService] Taux de ${month} indisponibles — montants signalés « ≈ ».`);
        },
      }));
  }
}
