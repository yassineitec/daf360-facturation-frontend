import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { StExecutionService } from './st-execution.service';
import { environment } from '../../../environments/environment';

describe('StExecutionService', () => {
  let svc: StExecutionService;
  let http: HttpTestingController;
  const base = `${environment.factApiUrl}/api/fact`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(StExecutionService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('crée une situation au forfait', () => {
    svc.createSituation(7, { dateDebut: '2026-11-01', dateFin: '2026-11-30', pctAvancement: 12.5 }).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/situations`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ dateDebut: '2026-11-01', dateFin: '2026-11-30', pctAvancement: 12.5 });
    req.flush({});
  });

  it('valide une situation par pourcentage', () => {
    svc.validateSituation(70, { mode: 'POURCENTAGE', pourcentage: 10 }).subscribe();
    const req = http.expectOne(`${base}/situations-st/70/valider`);
    expect(req.request.body).toEqual({ mode: 'POURCENTAGE', pourcentage: 10 });
    req.flush({});
  });

  it('joint la facture en multipart, sans montant s\'il est vide', () => {
    const f = new File([new Uint8Array([1])], 'f.pdf', { type: 'application/pdf' });
    svc.attachInvoice(70, 'F-1', '2026-12-02', null, f).subscribe();
    const req = http.expectOne(`${base}/situations-st/70/facture`);
    const body = req.request.body as FormData;
    expect(body.get('numero')).toBe('F-1');
    expect(body.get('date')).toBe('2026-12-02');
    expect(body.has('montant')).toBe(false);
    expect((body.get('file') as File).name).toBe('f.pdf');
    req.flush({});
  });

  it('supprime (ou désactive) une ligne de paramétrage', () => {
    svc.deleteTarif(7, 10).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/tarifs/10`);
    expect(req.request.method).toBe('DELETE');
    req.flush({});
  });

  it('soumet un avenant', () => {
    svc.submitAvenant(5).subscribe();
    const req = http.expectOne(`${base}/avenants-st/5/soumettre`);
    expect(req.request.method).toBe('POST');
    req.flush({});
  });

  it('synthèse : drapeaux et devise d\'affichage', () => {
    svc.synthese('178,63', 'TND').subscribe();
    http.expectOne(`${base}/sous-traitants/synthese?currency=TND&paysId=178,63`).flush({});
    svc.syntheseDetail(3, 'EUR').subscribe();
    http.expectOne(`${base}/sous-traitants/3/synthese?currency=EUR`).flush({});
  });
});
