import { Injectable } from '@angular/core';
import { CurrencyRateService } from './currency-rate.service';

/**
 * Ancien service de taux mensuels, fourni dans les `providers` de certaines pages finance à la
 * place de {@link CurrencyRateService}. Depuis le 2026-12-07, CurrencyRateService lit lui-même les
 * taux mensuels partout : cette classe n'en est plus qu'un alias (une instance par page qui la
 * fournit), gardée pour ne pas toucher ces pages.
 */
@Injectable()
export class MonthlyCurrencyRateService extends CurrencyRateService {}
