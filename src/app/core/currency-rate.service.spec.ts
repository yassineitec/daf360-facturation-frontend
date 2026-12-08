import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { CurrencyRateService } from './currency-rate.service';

/** Taux d'affichage tirés des taux mensuels (GET /api/fact/fx/display-rates) : plus d'API publique
 *  ni de taux de secours écrits en dur depuis le 2026-12-07. */
describe('CurrencyRateService', () => {
  let httpMock: HttpTestingController;

  const month = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  })();

  /** Les requêtes partent dans une micro-tâche (hors du cycle de rendu). */
  const flushMicrotasks = () => new Promise<void>(resolve => queueMicrotask(resolve));

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  async function serviceWithCurrentMonth() {
    const service = TestBed.inject(CurrencyRateService);
    await flushMicrotasks();
    const req = httpMock.expectOne(r => r.url.endsWith('/api/fact/fx/display-rates') && r.params.get('month') === month);
    req.flush({
      month,
      rates: { EUR: 1, TND: 3.4, USD: 1.1 },
      approximate: ['USD'],
      monthEndRates: { EUR: 1, TND: 3.5, USD: 1.1 },
      monthEndApproximate: ['USD'],
    });
    return service;
  }

  it('loads the current month from the monthly rates, never from a public API', async () => {
    const service = await serviceWithCurrentMonth();
    expect(service.rates()['TND']).toBe(3.4);
    httpMock.expectNone('https://open.exchangerate-api.com/v6/latest/EUR');
  });

  it('converts a flow at the average rate and a balance (stock) at the month-end rate', async () => {
    const service = await serviceWithCurrentMonth();
    expect(service.convert(340, 'TND', 'EUR')).toBeCloseTo(100, 6);
    expect(service.convert(350, 'TND', 'EUR', 'stock')).toBeCloseTo(100, 6);
  });

  it('flags provisional and unknown currencies as approximate', async () => {
    const service = await serviceWithCurrentMonth();
    expect(service.needsFallbackRate('TND')).toBe(false);
    expect(service.needsFallbackRate('USD')).toBe(true);   // taux non confirmé
    expect(service.needsFallbackRate('XYZ')).toBe(true);   // aucun taux : jamais inventé
    expect(service.needsFallbackRate('EUR')).toBe(false);
  });
});
