import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { McrService } from './mcr.service';

/** URLs, verbes et paramètres du MCR — données fictives uniquement. */
describe('McrService', () => {
  let service: McrService;
  let http: HttpTestingController;
  const base = '/api/fact/recouvrement';

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(McrService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('overview GETs /mcr with paysId, without it when absent', () => {
    service.overview(178).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/mcr`));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('178');
    req.flush({ paysId: 178, driftThreshold: 3, current: null, previousWeek: null, previousMonth: null });
    service.overview(null).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${base}/mcr`));
    expect(req2.request.params.has('paysId')).toBe(false);
    req2.flush({});
  });

  it('trend GETs /mcr/trend with from, to and granularity', () => {
    service.trend(53, '2026-10-01', '2026-12-30', 'WEEKLY').subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/mcr/trend`));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('53');
    expect(req.request.params.get('from')).toBe('2026-10-01');
    expect(req.request.params.get('to')).toBe('2026-12-30');
    expect(req.request.params.get('granularity')).toBe('WEEKLY');
    req.flush([]);
  });

  it('run POSTs /mcr/run for the entity', () => {
    service.run(53).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/mcr/run`));
    expect(req.request.method).toBe('POST');
    expect(req.request.params.get('paysId')).toBe('53');
    req.flush({});
  });

  it('settings GET / PUT /settings/{paysId}/mcr with the full body', () => {
    service.settings(53).subscribe();
    const get = http.expectOne(r => r.url.endsWith(`${base}/settings/53/mcr`));
    expect(get.request.method).toBe('GET');
    get.flush({});
    const body = { driftThreshold: null, gr1WindowMonths: 3, wipFactor: 1, wipLookbackMonths: 12 };
    service.updateSettings(53, body).subscribe();
    const put = http.expectOne(r => r.url.endsWith(`${base}/settings/53/mcr`));
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual(body);
    put.flush({});
  });

  it('PUT carries the WIP source when chosen (phase 3)', () => {
    const body = { driftThreshold: 3, gr1WindowMonths: 3, wipFactor: 1, wipLookbackMonths: null, wipSource: 'PM_TOOL' as const };
    service.updateSettings(53, body).subscribe();
    const put = http.expectOne(r => r.url.endsWith(`${base}/settings/53/mcr`));
    expect(put.request.body).toEqual(body);
    put.flush({});
  });

  it('wipComparison GETs /mcr/wip-comparison with paysId (none when absent)', () => {
    service.wipComparison(53).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/mcr/wip-comparison`));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('53');
    req.flush({});
    service.wipComparison(null).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${base}/mcr/wip-comparison`));
    expect(req2.request.params.has('paysId')).toBe(false);
    req2.flush({});
  });
});
