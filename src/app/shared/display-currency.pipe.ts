import { Pipe, PipeTransform, inject } from '@angular/core';
import { CurrencyRateService, FxAt } from '../core/currency-rate.service';
import { CurrencyDisplayService } from '../core/currency-display.service';
import { CurrencyContextService } from '../core/currency-context.service';
import { currencyFractionDigits } from './currency-decimals.util';

@Pipe({ name: 'displayCurrency', standalone: true, pure: false })
export class DisplayCurrencyPipe implements PipeTransform {
  private ratesSvc   = inject(CurrencyRateService);
  private displaySvc = inject(CurrencyDisplayService);
  private currencyContext = inject(CurrencyContextService);

  /**
   * @param sourceCurrency  devise du montant. Unreachable default in practice -- every call site
   *                        passes its own resolved sourceCurrency -- but kept country-neutral.
   * @param at              quand convertir : date du montant (flux, taux moyen de son mois),
   *                        'stock' (solde, taux de fin du mois en cours), absent = mois en cours.
   *                        Seule la source mensuelle (fiche/liste des affaires) s'en sert.
   * @param serverApproximate le serveur a déjà converti ce montant avec un taux provisoire :
   *                        « ≈ » même sans conversion à l'écran.
   */
  transform(amount: number | null | undefined, sourceCurrency?: string, at?: FxAt,
            serverApproximate = false): string {
    if (amount == null) return '—';
    sourceCurrency ??= this.currencyContext.defaultCurrency() ?? 'EUR';
    const target      = this.displaySvc.selectedCurrency();
    const converted   = this.ratesSvc.convert(amount, sourceCurrency, target, at);
    // Pas de conversion à l'écran (même devise) : seul le drapeau du serveur peut rendre le
    // montant provisoire.
    const approximate = serverApproximate || (sourceCurrency.toUpperCase() !== target.toUpperCase()
      && (this.ratesSvc.needsFallbackRate(sourceCurrency, at) || this.ratesSvc.needsFallbackRate(target, at)));
    const prefix       = approximate ? '≈ ' : '';
    try {
      return prefix + new Intl.NumberFormat('fr-FR', {
        style: 'currency', currency: target,
      }).format(converted);
    } catch {
      const digits = currencyFractionDigits(target);
      return `${prefix}${converted.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${target}`;
    }
  }
}
