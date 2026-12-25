import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../../environments/environment';
import type { DrilldownItem, ManualEntry, TreasuryForecast } from './forecast.model';

/** API du prévisionnel de trésorerie — `/api/fact/treasury/forecast`. */
@Injectable({ providedIn: 'root' })
export class TreasuryForecastService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.factApiUrl}/api/fact/treasury/forecast`;

  get(startYear: number, startMonth: number, horizon: number, currency?: string, paysId?: number | null) {
    let p = new HttpParams().set('startYear', startYear).set('startMonth', startMonth).set('horizonMonths', horizon);
    if (currency) p = p.set('currency', currency);
    if (paysId) p = p.set('paysId', paysId);
    return this.http.get<TreasuryForecast>(this.base, { params: p });
  }

  drilldown(line: string, year: number, month: number, currency?: string, paysId?: number | null) {
    let p = new HttpParams().set('line', line).set('year', year).set('month', month);
    if (currency) p = p.set('currency', currency);
    if (paysId) p = p.set('paysId', paysId);
    return this.http.get<DrilldownItem[]>(`${this.base}/drilldown`, { params: p });
  }

  saveManual(entries: ManualEntry[], paysId?: number | null) {
    return this.http.put<void>(`${this.base}/manual-entries`, { paysId: paysId ?? null, entries });
  }
}
