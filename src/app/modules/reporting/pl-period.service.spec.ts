import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { PlPeriodService } from './pl-period.service';
import { PlPeriodDto } from './pl-reporting.model';

/** Manual per-period Template inputs: row 5 "Order Intake", row 22 "Normalization" and rows
 *  44/45 "Extraordinary Costs/Revenue". */
describe('PlPeriodService manual Template inputs', () => {
  let service: PlPeriodService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(PlPeriodService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('setOrderIntake PUTs the raw value to /pl-periods/{id}/order-intake', () => {
    let result: PlPeriodDto | undefined;
    service.setOrderIntake(7, 125000.5).subscribe(p => (result = p));
    const req = httpMock.expectOne(r => r.url.endsWith('/api/fact/pl-periods/7/order-intake'));
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toBe(125000.5);
    req.flush({ id: 7, orderIntake: 125000.5 } as PlPeriodDto);
    expect(result?.orderIntake).toBe(125000.5);
  });

  it('setNormalization PUTs a signed value to /pl-periods/{id}/normalization', () => {
    let result: PlPeriodDto | undefined;
    service.setNormalization(7, -1500.25).subscribe(p => (result = p));
    const req = httpMock.expectOne(r => r.url.endsWith('/api/fact/pl-periods/7/normalization'));
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toBe(-1500.25);
    req.flush({ id: 7, normalization: -1500.25, grossRevenue2Local: 800 } as PlPeriodDto);
    expect(result?.normalization).toBe(-1500.25);
  });

  it('setNormalization(null) clears the month', () => {
    service.setNormalization(7, null).subscribe();
    const req = httpMock.expectOne(r => r.url.endsWith('/api/fact/pl-periods/7/normalization'));
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toBeNull();
    req.flush({ id: 7, normalization: null } as PlPeriodDto);
  });

  it('setExtraordinaryCosts PUTs the positive cost to /pl-periods/{id}/extraordinary-costs', () => {
    let result: PlPeriodDto | undefined;
    service.setExtraordinaryCosts(7, 1500.25).subscribe(p => (result = p));
    const req = httpMock.expectOne(r => r.url.endsWith('/api/fact/pl-periods/7/extraordinary-costs'));
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toBe(1500.25);
    req.flush({ id: 7, extraordinaryCosts: 1500.25 } as PlPeriodDto);
    expect(result?.extraordinaryCosts).toBe(1500.25);
  });

  it('setExtraordinaryRevenue PUTs the value to /pl-periods/{id}/extraordinary-revenue', () => {
    let result: PlPeriodDto | undefined;
    service.setExtraordinaryRevenue(7, 300).subscribe(p => (result = p));
    const req = httpMock.expectOne(r => r.url.endsWith('/api/fact/pl-periods/7/extraordinary-revenue'));
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toBe(300);
    req.flush({ id: 7, extraordinaryRevenue: 300 } as PlPeriodDto);
    expect(result?.extraordinaryRevenue).toBe(300);
  });

  it('setExtraordinaryCosts(null) / setExtraordinaryRevenue(null) clear the month', () => {
    service.setExtraordinaryCosts(7, null).subscribe();
    const c = httpMock.expectOne(r => r.url.endsWith('/api/fact/pl-periods/7/extraordinary-costs'));
    expect(c.request.body).toBeNull();
    c.flush({ id: 7, extraordinaryCosts: null } as PlPeriodDto);
    service.setExtraordinaryRevenue(7, null).subscribe();
    const r = httpMock.expectOne(q => q.url.endsWith('/api/fact/pl-periods/7/extraordinary-revenue'));
    expect(r.request.body).toBeNull();
    r.flush({ id: 7, extraordinaryRevenue: null } as PlPeriodDto);
  });
});
