import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TranslateService } from '@ngx-translate/core';
import { ExportService } from './export.service';
import { ToastService } from './toast.service';

/** Export Excel de la balance âgée : les filtres de la liste partent dans le corps, statut de créance compris. */
describe('ExportService.aging', () => {
  let httpMock: HttpTestingController;
  let service: ExportService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: TranslateService, useValue: { currentLang: () => 'fr', instant: (k: string) => k } },
        { provide: ToastService, useValue: {} },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ExportService);
  });

  afterEach(() => httpMock.verify());

  it('sends receivableStatus in the body like the list filter, paysId in the URL', () => {
    service.aging({
      paysId: '178,63', statsPaysId: 178, affaireId: null, clientId: null, from: null, to: null,
      overdueOnly: false, search: null, sort: null,
      statut: null, clientType: null, tranche: null, reminder: null, receivableStatus: 'DISPUTED',
    }).subscribe();

    const req = httpMock.expectOne(r => r.url.endsWith('/payments/aging/export.xlsx'));
    expect(req.request.method).toBe('POST');
    expect(req.request.params.get('paysId')).toBe('178,63');
    expect(req.request.params.get('statsPaysId')).toBe('178');
    expect(req.request.body.receivableStatus).toBe('DISPUTED');
    expect(req.request.body.paysId).toBeUndefined();
    req.flush(new Blob());
  });
});
