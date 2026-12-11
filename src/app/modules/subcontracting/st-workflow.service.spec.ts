import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { StWorkflowService } from './st-workflow.service';
import { environment } from '../../../environments/environment';

describe('StWorkflowService', () => {
  let svc: StWorkflowService;
  let http: HttpTestingController;
  const base = `${environment.factApiUrl}/api/fact`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(StWorkflowService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('soumet une sous-traitance', () => {
    svc.submit(7).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/soumettre`);
    expect(req.request.method).toBe('POST');
    req.flush({});
  });

  it('refuse une étape avec le motif', () => {
    svc.reject(7, 1000, 'trop cher').subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/etapes/1000/refuser`);
    expect(req.request.body).toEqual({ commentaire: 'trop cher' });
    req.flush({});
  });

  it('envoie le contrat en multipart', () => {
    const f = new File([new Uint8Array([1])], 'c.pdf', { type: 'application/pdf' });
    svc.attachContract(7, 'Signé', f).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/contrat`);
    const body = req.request.body as FormData;
    expect(body.get('description')).toBe('Signé');
    expect((body.get('file') as File).name).toBe('c.pdf');
    req.flush({});
  });

  it('liste la matrice d un pays', () => {
    svc.listTiers(179).subscribe();
    http.expectOne(`${base}/st-approval-tiers?paysId=179`).flush([]);
  });
});
