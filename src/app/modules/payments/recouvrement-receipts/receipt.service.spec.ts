import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { ReceiptService, filenameFromDisposition } from './receipt.service';

/** URLs et corps de la file de validation — données fictives uniquement. */
describe('ReceiptService', () => {
  let service: ReceiptService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(ReceiptService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('pending GETs /recouvrement/receipts/pending with an optional paysId', () => {
    service.pending(178).subscribe();
    let req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/receipts/pending'));
    expect(req.request.params.get('paysId')).toBe('178');
    req.flush([]);
    service.pending(null).subscribe();
    req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/receipts/pending'));
    expect(req.request.params.has('paysId')).toBe(false);
    req.flush([]);
  });

  it('validate / reject POST the note', () => {
    service.validate(9, null).subscribe();
    let req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/receipts/9/validate'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ note: null });
    req.flush({});
    service.reject(9, 'Motif fictif').subscribe();
    req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/receipts/9/reject'));
    expect(req.request.body).toEqual({ note: 'Motif fictif' });
    req.flush({});
  });

  it('uploadDocument POSTs a multipart file', () => {
    const file = new File(['x'], 'avis.pdf', { type: 'application/pdf' });
    service.uploadDocument(9, file).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/receipts/9/document'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body instanceof FormData).toBe(true);
    expect((req.request.body as FormData).get('file')).toBeTruthy();
    req.flush({});
  });

  it('downloadDocument reads the file name from Content-Disposition', () => {
    let name = '';
    service.downloadDocument(9).subscribe(r => (name = r.filename));
    const req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/receipts/9/document'));
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['x']), { headers: { 'Content-Disposition': "attachment; filename*=UTF-8''re%C3%A7u.pdf" } });
    expect(name).toBe('reçu.pdf');
  });

  it('threshold reads manualReceiptThresholdEur, null on 403', () => {
    let v: number | null | undefined;
    service.threshold(178).subscribe(x => (v = x));
    http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/settings')).flush({ manualReceiptThresholdEur: 5000 });
    expect(v).toBe(5000);
    service.threshold(178).subscribe(x => (v = x));
    http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/settings')).flush({}, { status: 403, statusText: 'Forbidden' });
    expect(v).toBeNull();
    service.threshold(null).subscribe(x => (v = x));
    expect(v).toBeNull();
  });

  it('parses plain filenames', () => {
    expect(filenameFromDisposition('attachment; filename="recu.pdf"')).toBe('recu.pdf');
    expect(filenameFromDisposition(null)).toBeNull();
  });
});
